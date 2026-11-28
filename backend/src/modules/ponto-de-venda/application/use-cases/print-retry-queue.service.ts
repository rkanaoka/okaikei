import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { uuidv7 } from 'uuidv7';
import { RedisService } from '@/shared/infrastructure/cache/redis.service';
import { PRINTER_REPOSITORY_PORT, PrinterRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/printer-repository.port';
import { ESC_POS_CLIENT_PORT, EscPosClientPort }          from '@/modules/ponto-de-venda/application/contracts/esc-pos-client.port';
import {
  PRINT_FAILURE_NOTIFIER_PORT, PrintFailureNotifierPort,
} from '@/modules/ponto-de-venda/application/contracts/print-failure-notifier.port';

const QUEUE_KEY  = 'print:retry:queue';   // sorted set: jobId → timestamp da próxima tentativa
const JOB_PREFIX = 'print:retry:job:';    // JSON do job
const FAILED_KEY = 'print:retry:failed';  // histórico das que esgotaram as tentativas
const JOB_TTL_S  = 60 * 60 * 24;          // job órfão some em 24h
const FAILED_MAX = 100;
const TICK_MS    = 5_000;                 // frequência com que a fila é varrida

/** Contexto legível da impressão — vai na notificação de falha. */
export interface PrintJobContext {
  kind:           string;          // "Pedido", "Recibo", "Cupom fiscal"...
  comandaNumber?: number | null;
  tableLabel?:    string | null;
  customerName?:  string | null;
  items?:         string[];
}

interface PrintJob extends PrintJobContext {
  id:         string;
  category:   string;
  ip:         string;
  port:       number;
  label:      string;
  ticketB64:  string;
  attempts:   number;   // tentativas já feitas (inclui o envio original)
  lastError:  string;
  createdAt:  string;
}

/**
 * Contingência de impressão: quando um envio ESC/POS automático falha, o ticket
 * (já montado) entra numa fila persistida no Redis (AOF ligado em produção — sobrevive
 * a restart do backend) e é reenviado até PRINT_RETRY_MAX vezes, com
 * PRINT_RETRY_INTERVAL_SECONDS entre cada disparo. Esgotadas as tentativas, avisa via
 * PrintFailureNotifierPort (WhatsApp pelo bodogami-bot).
 *
 * A cada reenvio a impressora é relida pela categoria — se alguém corrigir o IP no
 * Admin enquanto o job espera, o próximo reenvio já vai para o endereço novo.
 */
@Injectable()
export class PrintRetryQueueService {
  private readonly logger = new Logger(PrintRetryQueueService.name);
  private running = false;

  constructor(
    private readonly redis: RedisService,
    @Inject(PRINTER_REPOSITORY_PORT)     private readonly printerRepo: PrinterRepositoryPort,
    @Inject(ESC_POS_CLIENT_PORT)         private readonly escPos:      EscPosClientPort,
    @Inject(PRINT_FAILURE_NOTIFIER_PORT) private readonly notifier:    PrintFailureNotifierPort,
  ) {}

  /** Reenvios após a falha do envio original (padrão 3). */
  get maxRetries(): number {
    const n = Number(process.env.PRINT_RETRY_MAX);
    return Number.isInteger(n) && n >= 0 ? n : 3;
  }

  /** Intervalo entre os disparos, em ms (padrão 30s). */
  get intervalMs(): number {
    const s = Number(process.env.PRINT_RETRY_INTERVAL_SECONDS);
    return (Number.isFinite(s) && s > 0 ? s : 30) * 1000;
  }

  /**
   * Registra um envio que acabou de falhar (o envio original conta como tentativa 1).
   * Nunca lança — a fila é a rede de segurança, não pode derrubar quem imprime.
   */
  async enqueueFailed(
    printer: { category: string; ip: string; port: number; label?: string | null },
    ticket: Buffer,
    error: unknown,
    context: PrintJobContext,
  ): Promise<void> {
    const job: PrintJob = {
      id:        uuidv7(),
      category:  printer.category,
      ip:        printer.ip,
      port:      printer.port,
      label:     printer.label || printer.category,
      ticketB64: ticket.toString('base64'),
      attempts:  1,
      lastError: errMsg(error),
      createdAt: new Date().toISOString(),
      ...context,
    };

    try {
      if (this.maxRetries === 0) {
        await this.giveUp(job);
        return;
      }
      await this.schedule(job);
      this.logger.warn(
        `${job.kind} não impresso em ${job.label} (${job.ip}:${job.port}): ${job.lastError} — ` +
        `reenvio 1/${this.maxRetries} em ${this.intervalMs / 1000}s (job ${job.id})`,
      );
    } catch (err) {
      // Redis fora: sem fila, mas ao menos tenta avisar alguém.
      this.logger.error(`Não foi possível enfileirar reimpressão (${errMsg(err)}) — notificando direto`);
      await this.safeNotify(job);
    }
  }

  @Interval(TICK_MS)
  async processDue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const ids = await this.redis.zrangeDue(QUEUE_KEY, Date.now());
      for (const id of ids) {
        // zrem como claim: só quem removeu processa (evita reenvio duplicado).
        if ((await this.redis.zrem(QUEUE_KEY, id)) !== 1) continue;
        const job = await this.redis.get<PrintJob>(JOB_PREFIX + id);
        if (!job) continue;
        await this.retry(job);
      }
    } catch (err) {
      this.logger.error(`Erro ao processar fila de reimpressão: ${errMsg(err)}`);
    } finally {
      this.running = false;
    }
  }

  /** Jobs aguardando reenvio e histórico das falhas definitivas (diagnóstico). */
  async status() {
    return {
      pending:    await this.redis.zcard(QUEUE_KEY),
      maxRetries: this.maxRetries,
      intervalSeconds: this.intervalMs / 1000,
      recentFailures: await this.redis.lrange(FAILED_KEY, 0, 19),
    };
  }

  // ── Internos ──────────────────────────────────────────────────────────────

  private async retry(job: PrintJob) {
    const retryNo = job.attempts; // 1º reenvio acontece com attempts = 1
    const current = await this.printerRepo.findByCategory(job.category).catch(() => null);
    if (current?.enabled) {
      job.ip    = current.ip;
      job.port  = current.port;
      job.label = current.label || job.category;
    }

    try {
      await this.escPos.send(job.ip, job.port, Buffer.from(job.ticketB64, 'base64'));
      await this.redis.del(JOB_PREFIX + job.id);
      this.logger.log(`${job.kind} reimpresso em ${job.label} (${job.ip}) no reenvio ${retryNo}/${this.maxRetries}`);
      return;
    } catch (err) {
      job.attempts += 1;
      job.lastError = errMsg(err);
    }

    if (retryNo >= this.maxRetries) {
      await this.giveUp(job);
      return;
    }
    await this.schedule(job);
    this.logger.warn(
      `Reenvio ${retryNo}/${this.maxRetries} de ${job.kind} em ${job.label} falhou: ${job.lastError} — ` +
      `próximo em ${this.intervalMs / 1000}s`,
    );
  }

  private async schedule(job: PrintJob) {
    await this.redis.set(JOB_PREFIX + job.id, job, JOB_TTL_S);
    await this.redis.zadd(QUEUE_KEY, Date.now() + this.intervalMs, job.id);
  }

  private async giveUp(job: PrintJob) {
    this.logger.error(
      `${job.kind} NÃO impresso em ${job.label} (${job.ip}:${job.port}) após ${job.attempts} tentativas: ${job.lastError}`,
    );
    await this.redis.del(JOB_PREFIX + job.id).catch(() => undefined);
    const { ticketB64: _omit, ...summary } = job;
    await this.redis.lpushCapped(FAILED_KEY, { ...summary, failedAt: new Date().toISOString() }, FAILED_MAX)
      .catch(() => undefined);
    await this.safeNotify(job);
  }

  private async safeNotify(job: PrintJob) {
    try {
      await this.notifier.notify({
        jobId:         job.id,
        category:      job.category,
        printerLabel:  job.label,
        ip:            job.ip,
        port:          job.port,
        kind:          job.kind,
        attempts:      job.attempts,
        lastError:     job.lastError,
        createdAt:     job.createdAt,
        comandaNumber: job.comandaNumber,
        tableLabel:    job.tableLabel,
        customerName:  job.customerName,
        items:         job.items,
      });
    } catch (err) {
      this.logger.error(`Falha ao notificar impressão perdida (job ${job.id}) via WhatsApp: ${errMsg(err)}`);
    }
  }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
