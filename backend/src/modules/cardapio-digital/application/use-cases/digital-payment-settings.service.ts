import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';

// Configuração do pagamento digital do cardápio digital (Admin › Cardápio › Cardápio digital ›
// aba "Pagamento digital"). Uma chave de SystemConfig, sem migration. As chaves secretas do
// provedor NUNCA voltam inteiras para o admin (só mascaradas) e variáveis de ambiente
// (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET) têm prioridade sobre o que foi salvo no admin.

const CONFIG_KEY = 'cardapio_pagamento_digital';

export const TABLE_TYPES = ['MESA', 'BALCAO', 'MESA_EXTERNA'] as const;
export type TableTypeCode = (typeof TABLE_TYPES)[number];

/** Integrações disponíveis. Novas integrações entram aqui + em DigitalPaymentProvider. */
export const PAYMENT_PROVIDERS = ['stripe'] as const;
export type PaymentProviderId = (typeof PAYMENT_PROVIDERS)[number];

interface StoredSettings {
  enabled: boolean;
  provider: PaymentProviderId;
  /** Tipos de mesa cujo QR exige pagamento antes de enviar o pedido. */
  tableTypes: TableTypeCode[];
  /** Mesas avulsas que também exigem (além dos tipos marcados). */
  tableIds: string[];
  /** Endereço público do cardapio-app (retorno do checkout). Vazio = origem informada pelo app. */
  appUrl: string;
  /** Minutos para o cliente concluir o pagamento (Stripe aceita 30 a 1440). */
  checkoutMinutes: number;
  /** Sugestão de taxa de serviço no pagamento online (o cliente pode desmarcar no carrinho). */
  serviceFee: { enabled: boolean; percent: number };
  stripe: { secretKey: string; webhookSecret: string };
  updatedAt: string | null;
}

export interface DigitalPaymentAdminView extends Omit<StoredSettings, 'stripe'> {
  stripe: {
    secretKeyMasked: string;
    webhookSecretMasked: string;
    /** Chaves vindas do .env (o admin não consegue sobrescrever). */
    secretKeyFromEnv: boolean;
    webhookSecretFromEnv: boolean;
    mode: 'test' | 'live' | null;
  };
}

export interface DigitalPaymentSaveDto {
  enabled?: boolean;
  provider?: string;
  tableTypes?: string[];
  tableIds?: string[];
  appUrl?: string;
  checkoutMinutes?: number;
  serviceFee?: { enabled?: boolean; percent?: number };
  /** undefined/'' = mantém a chave salva; null = apaga. */
  stripe?: { secretKey?: string | null; webhookSecret?: string | null };
}

const DEFAULTS: StoredSettings = {
  enabled: false,
  provider: 'stripe',
  tableTypes: ['BALCAO', 'MESA_EXTERNA'],
  tableIds: [],
  appUrl: '',
  checkoutMinutes: 30,
  serviceFee: { enabled: false, percent: 10 },
  stripe: { secretKey: '', webhookSecret: '' },
  updatedAt: null,
};

function mask(secret: string): string {
  if (!secret) return '';
  return `${secret.slice(0, secret.indexOf('_', 3) + 1 || 3)}••••${secret.slice(-4)}`;
}

function keyMode(secret: string): 'test' | 'live' | null {
  if (/^(sk|rk)_test_/.test(secret)) return 'test';
  if (/^(sk|rk)_live_/.test(secret)) return 'live';
  return null;
}

@Injectable()
export class DigitalPaymentSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  private async load(): Promise<StoredSettings> {
    const row = await this.prisma.systemConfig.findUnique({ where: { key: CONFIG_KEY } });
    const v = (row?.value ?? {}) as Partial<StoredSettings>;
    return {
      ...DEFAULTS,
      ...v,
      serviceFee: { ...DEFAULTS.serviceFee, ...(v.serviceFee ?? {}) },
      stripe: { ...DEFAULTS.stripe, ...(v.stripe ?? {}) },
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  }

  /** Credenciais efetivas do Stripe (.env tem prioridade). */
  async stripeCredentials(): Promise<{ secretKey: string; webhookSecret: string }> {
    const s = await this.load();
    return {
      secretKey: process.env.STRIPE_SECRET_KEY || s.stripe.secretKey,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || s.stripe.webhookSecret,
    };
  }

  /** Configuração usada no fluxo de pedidos (inclui segredos — nunca expor). */
  async getEffective(): Promise<StoredSettings> {
    const s = await this.load();
    const creds = await this.stripeCredentials();
    return { ...s, stripe: creds };
  }

  async getForAdmin(): Promise<DigitalPaymentAdminView> {
    const s = await this.load();
    const envSecret = !!process.env.STRIPE_SECRET_KEY;
    const envWebhook = !!process.env.STRIPE_WEBHOOK_SECRET;
    const secretKey = process.env.STRIPE_SECRET_KEY || s.stripe.secretKey;
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || s.stripe.webhookSecret;
    return {
      ...s,
      stripe: {
        secretKeyMasked: mask(secretKey),
        webhookSecretMasked: mask(webhookSecret),
        secretKeyFromEnv: envSecret,
        webhookSecretFromEnv: envWebhook,
        mode: keyMode(secretKey),
      },
    };
  }

  async save(dto: DigitalPaymentSaveDto): Promise<DigitalPaymentAdminView> {
    const cur = await this.load();
    const next: StoredSettings = { ...cur, serviceFee: { ...cur.serviceFee }, stripe: { ...cur.stripe } };

    if (dto.enabled !== undefined) next.enabled = !!dto.enabled;
    if (dto.provider !== undefined) {
      if (!PAYMENT_PROVIDERS.includes(dto.provider as PaymentProviderId)) {
        throw new BadRequestException('Integração de pagamento inválida.');
      }
      next.provider = dto.provider as PaymentProviderId;
    }
    if (dto.tableTypes !== undefined) {
      if (!Array.isArray(dto.tableTypes)) throw new BadRequestException('tableTypes deve ser uma lista.');
      next.tableTypes = [...new Set(dto.tableTypes)].filter((t): t is TableTypeCode =>
        TABLE_TYPES.includes(t as TableTypeCode));
    }
    if (dto.tableIds !== undefined) {
      if (!Array.isArray(dto.tableIds)) throw new BadRequestException('tableIds deve ser uma lista.');
      const ids = [...new Set(dto.tableIds.map(String))].slice(0, 500);
      const found = await this.prisma.table.findMany({ where: { id: { in: ids } }, select: { id: true } });
      next.tableIds = found.map((t) => t.id);
    }
    if (dto.appUrl !== undefined) {
      const url = String(dto.appUrl ?? '').trim().replace(/\/+$/, '');
      if (url && !/^https:\/\/[^\s/]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) {
        throw new BadRequestException('Endereço do cardápio inválido — use https://dominio (sem caminho).');
      }
      next.appUrl = url;
    }
    if (dto.checkoutMinutes !== undefined) {
      const m = Math.round(Number(dto.checkoutMinutes));
      if (!(m >= 30 && m <= 1440)) throw new BadRequestException('Tempo para pagar: entre 30 e 1440 minutos.');
      next.checkoutMinutes = m;
    }
    if (dto.serviceFee) {
      if (dto.serviceFee.enabled !== undefined) next.serviceFee.enabled = !!dto.serviceFee.enabled;
      if (dto.serviceFee.percent !== undefined) {
        const pct = Math.round(Number(dto.serviceFee.percent) * 100) / 100;
        if (!(pct > 0 && pct <= 30)) throw new BadRequestException('Taxa de serviço: entre 0,01% e 30%.');
        next.serviceFee.percent = pct;
      }
    }
    if (dto.stripe) {
      const { secretKey, webhookSecret } = dto.stripe;
      if (secretKey === null) next.stripe.secretKey = '';
      else if (typeof secretKey === 'string' && secretKey.trim()) {
        const k = secretKey.trim();
        if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(k)) {
          throw new BadRequestException('Chave secreta do Stripe inválida (deve começar com sk_test_, sk_live_, rk_test_ ou rk_live_).');
        }
        next.stripe.secretKey = k;
      }
      if (webhookSecret === null) next.stripe.webhookSecret = '';
      else if (typeof webhookSecret === 'string' && webhookSecret.trim()) {
        const w = webhookSecret.trim();
        if (!/^whsec_[A-Za-z0-9]+$/.test(w)) {
          throw new BadRequestException('Segredo do webhook inválido (deve começar com whsec_).');
        }
        next.stripe.webhookSecret = w;
      }
    }

    if (next.enabled) {
      const secret = process.env.STRIPE_SECRET_KEY || next.stripe.secretKey;
      if (next.provider === 'stripe' && !secret) {
        throw new BadRequestException('Informe a chave secreta do Stripe antes de ativar o pagamento digital.');
      }
      if (!next.tableTypes.length && !next.tableIds.length) {
        throw new BadRequestException('Selecione ao menos um tipo de mesa (ou mesa) para aceitar pagamento digital.');
      }
    }

    const { updatedAt: _u, ...value } = next;
    await this.prisma.systemConfig.upsert({
      where: { key: CONFIG_KEY },
      update: { value: value as any },
      create: { key: CONFIG_KEY, value: value as any },
    });
    return this.getForAdmin();
  }

  /** Percentual da taxa de serviço sugerida no pagamento online, ou null se desligada. */
  async serviceFeePercent(): Promise<number | null> {
    const s = await this.load();
    return s.serviceFee.enabled && s.serviceFee.percent > 0 ? s.serviceFee.percent : null;
  }

  /** A mesa exige pagamento digital antes de enviar o pedido? */
  async requiresPayment(table: { id: string; type: string } | null): Promise<boolean> {
    if (!table) return false;
    const s = await this.load();
    if (!s.enabled) return false;
    return s.tableTypes.includes(table.type as TableTypeCode) || s.tableIds.includes(table.id);
  }
}
