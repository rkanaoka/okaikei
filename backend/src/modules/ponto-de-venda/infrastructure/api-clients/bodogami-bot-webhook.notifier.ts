import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import {
  PrintFailure, PrintFailureNotifierPort,
} from '@/modules/ponto-de-venda/application/contracts/print-failure-notifier.port';

/**
 * Avisa por WhatsApp que uma impressão falhou, disparando um webhook de entrada do
 * bodogami-bot (POST /api/webhooks/:token — rota pública, autenticada pelo token).
 *
 * O webhook precisa estar vinculado a uma automação ATIVA no bot; o texto e os
 * destinatários (telefones/grupos) são definidos lá. O payload fica disponível na
 * mensagem como {{webhook.<campo>}} — o mais simples é usar só {{webhook.mensagem}},
 * que já vem formatada.
 *
 * Config: PRINT_FAILURE_WEBHOOK_URL (vazio = notificação desligada, só loga).
 */
@Injectable()
export class BodogamiBotWebhookNotifier implements PrintFailureNotifierPort {
  private readonly logger = new Logger(BodogamiBotWebhookNotifier.name);

  async notify(f: PrintFailure): Promise<void> {
    const url = process.env.PRINT_FAILURE_WEBHOOK_URL?.trim();
    if (!url) {
      this.logger.warn(`PRINT_FAILURE_WEBHOOK_URL não configurada — falha de impressão ${f.jobId} não notificada por WhatsApp`);
      return;
    }

    const horario = new Date(f.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const mensagem = buildMessage(f, horario);

    await axios.post(
      url,
      {
        evento:       'impressao_falhou',
        mensagem,
        impressora:   f.printerLabel,
        categoria:    f.category,
        ip:           `${f.ip}:${f.port}`,
        tipo:         f.kind,
        tentativas:   f.attempts,
        erro:         f.lastError,
        comanda:      f.comandaNumber ?? '',
        mesa:         f.tableLabel ?? '',
        cliente:      f.customerName ?? '',
        itens:        (f.items ?? []).join('\n'),
        horario,
        jobId:        f.jobId,
      },
      { timeout: 10_000 },
    );
    this.logger.log(`Falha de impressão ${f.jobId} notificada via bodogami-bot`);
  }
}

function buildMessage(f: PrintFailure, horario: string): string {
  const lines = [
    '🖨️ *FALHA DE IMPRESSÃO — Bodogami*',
    '',
    `*${f.kind}* não saiu na impressora *${f.printerLabel}* (${f.ip}:${f.port}).`,
  ];
  if (f.comandaNumber != null) lines.push(`Comanda: #${f.comandaNumber}`);
  if (f.tableLabel)             lines.push(`Mesa: ${f.tableLabel}`);
  if (f.customerName)           lines.push(`Cliente: ${f.customerName}`);
  if (f.items?.length) {
    lines.push('', '*Itens:*', ...f.items.map((i) => `• ${i}`));
  }
  lines.push(
    '',
    `Tentativas: ${f.attempts} — último erro: ${f.lastError}`,
    `Pedido de: ${horario}`,
    '',
    'Verifique se a impressora está ligada, com papel e na rede, e reimprima pelo PDV.',
  );
  return lines.join('\n');
}
