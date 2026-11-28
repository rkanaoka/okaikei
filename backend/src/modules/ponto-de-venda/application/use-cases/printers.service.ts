import { BadRequestException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  PRINTER_REPOSITORY_PORT,
  PrinterRepositoryPort,
} from '@/modules/ponto-de-venda/domain/repositories/printer-repository.port';

/** Impressoras térmicas do PDV — uma por categoria de impressão. */
export const PRINTER_CATEGORIES = [
  { category: 'kitchen', label: 'Cozinha', env: 'PRINTER_KITCHEN_IP' },
  { category: 'bar',     label: 'Bar',     env: 'PRINTER_BAR_IP' },
  { category: 'cashier', label: 'Caixa',   env: 'PRINTER_CASHIER_IP' },
] as const;

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const HOSTNAME = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

@Injectable()
export class PrintersService implements OnModuleInit {
  private readonly logger = new Logger(PrintersService.name);

  constructor(@Inject(PRINTER_REPOSITORY_PORT) private readonly repo: PrinterRepositoryPort) {}

  /**
   * O cadastro de impressoras fica no banco (tabela printers) e é editado em
   * Admin > Configurações > Impressoras. As variáveis PRINTER_*_IP do .env só
   * criam a impressora quando ela ainda NÃO existe no banco — nunca sobrescrevem
   * o que foi ajustado pelo admin.
   */
  async onModuleInit() {
    try {
      const existing = new Set((await this.repo.findAll()).map((p) => p.category));
      const port = Number(process.env.PRINTER_PORT) || 9100;
      for (const c of PRINTER_CATEGORIES) {
        const ip = process.env[c.env]?.trim();
        if (!ip || existing.has(c.category)) continue;
        await this.repo.upsert(c.category, { ip, port, label: c.label, enabled: true });
        this.logger.log(`Impressora '${c.category}' criada a partir do .env (${ip}:${port})`);
      }
    } catch (err) {
      this.logger.warn(`Não foi possível carregar impressoras do .env: ${(err as Error).message}`);
    }
  }

  /** As três categorias sempre aparecem; as não cadastradas vêm com configured=false. */
  async list() {
    const saved = new Map((await this.repo.findAll()).map((p) => [p.category, p]));
    return PRINTER_CATEGORIES.map((c) => {
      const p = saved.get(c.category);
      return {
        category:   c.category,
        name:       c.label,
        configured: !!p,
        ip:         p?.ip ?? '',
        port:       p?.port ?? 9100,
        label:      p?.label ?? c.label,
        enabled:    p?.enabled ?? false,
      };
    });
  }

  async save(category: string, dto: { ip?: string; port?: number; label?: string | null; enabled?: boolean }) {
    const def = PRINTER_CATEGORIES.find((c) => c.category === category);
    if (!def) throw new BadRequestException('Categoria de impressora inválida');
    const ip = dto.ip?.trim() ?? '';
    if (!IPV4.test(ip) && !(HOSTNAME.test(ip) && /[a-zA-Z]/.test(ip))) {
      throw new BadRequestException('Informe um IP válido (ex.: 10.5.103.24)');
    }
    const port = Number(dto.port ?? 9100);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestException('Porta inválida (padrão das impressoras térmicas: 9100)');
    const label = dto.label?.trim().slice(0, 60) || def.label;
    return this.repo.upsert(category, { ip, port, label, enabled: dto.enabled ?? true });
  }
}
