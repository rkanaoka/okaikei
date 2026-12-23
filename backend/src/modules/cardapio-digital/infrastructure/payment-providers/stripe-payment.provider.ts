import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import StripeSdk = require('stripe');
import {
  CheckoutResult, CreateCheckoutInput, DigitalPaymentProvider, ProviderPaymentStatus, WebhookNotice,
} from '../../application/contracts/digital-payment-provider.port';
import { DigitalPaymentSettingsService } from '../../application/use-cases/digital-payment-settings.service';

// Integração Stripe via Checkout Sessions (página de pagamento hospedada pelo Stripe):
// - Métodos de pagamento DINÂMICOS (sem payment_method_types): cartão, Apple/Google Pay, Pix…
//   são ligados/desligados no Dashboard do Stripe › Configurações › Métodos de pagamento.
//   Desligue o Boleto: é assíncrono (dias) e o pedido só iria à cozinha quando compensasse.
// - Chave de idempotência por DigitalPayment: repetir a criação nunca gera duas cobranças.
// - O webhook só avisa; o estado é sempre relido da API do Stripe antes de enviar o pedido.

type StripeClient = InstanceType<typeof StripeSdk>;

const WEBHOOK_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
]);

@Injectable()
export class StripePaymentProvider implements DigitalPaymentProvider {
  readonly id = 'stripe';
  readonly label = 'Stripe';
  private readonly logger = new Logger(StripePaymentProvider.name);
  private client: { key: string; stripe: StripeClient } | null = null;

  constructor(private readonly settings: DigitalPaymentSettingsService) {}

  private async stripe(): Promise<StripeClient> {
    const { secretKey } = await this.settings.stripeCredentials();
    if (!secretKey) throw new BadRequestException('Stripe não configurado: informe a chave secreta no admin.');
    if (this.client?.key !== secretKey) {
      this.client = {
        key: secretKey,
        stripe: new StripeSdk(secretKey, {
          maxNetworkRetries: 2,
          timeout: 15_000,
          appInfo: { name: 'Bodogami Okaikei', url: 'https://bodogami.com.br' },
        }),
      };
    }
    return this.client.stripe;
  }

  async createCheckout(input: CreateCheckoutInput): Promise<CheckoutResult> {
    const stripe = await this.stripe();
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        locale: 'pt-BR',
        currency: input.currency,
        line_items: input.lines.map((l) => ({
          quantity: l.quantity,
          price_data: {
            currency: input.currency,
            unit_amount: l.unitAmountCents,
            product_data: { name: l.name.slice(0, 250) },
          },
        })),
        client_reference_id: input.paymentId,
        metadata: { digitalPaymentId: input.paymentId, origem: 'cardapio-digital' },
        payment_intent_data: {
          description: input.description.slice(0, 1000),
          metadata: { digitalPaymentId: input.paymentId, origem: 'cardapio-digital' },
        },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        expires_at: Math.floor(input.expiresAt.getTime() / 1000),
      },
      { idempotencyKey: `bodogami-checkout-${input.paymentId}` },
    );
    if (!session.url) throw new Error('Stripe não devolveu a URL do checkout.');
    if (session.amount_total != null && session.amount_total !== input.totalCents) {
      // Nunca deveria acontecer (preço calculado aqui) — expira por segurança
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      throw new Error(`Total do checkout (${session.amount_total}) diferente do pedido (${input.totalCents}).`);
    }
    return { providerRef: session.id, checkoutUrl: session.url };
  }

  async getStatus(providerRef: string): Promise<ProviderPaymentStatus> {
    const stripe = await this.stripe();
    const session = await stripe.checkout.sessions.retrieve(providerRef, { expand: ['payment_intent'] });
    const pi = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
    const base = {
      providerPaymentId: pi?.id ?? (typeof session.payment_intent === 'string' ? session.payment_intent : null),
      amountCents: session.amount_total ?? null,
      currency: session.currency ?? null,
    };

    if (session.status === 'expired') {
      const declineReason = await this.declineReason(stripe, pi);
      return { ...base, state: 'EXPIRED', failureReason: 'Tempo para pagamento esgotado.', declineReason };
    }
    if (session.status === 'complete') {
      if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
        return { ...base, state: 'PAID' };
      }
      // Método assíncrono (ex.: Pix) aguardando compensação, ou falhou depois
      if (pi?.status === 'canceled' || (pi?.status === 'requires_payment_method' && pi.last_payment_error)) {
        const declineReason = await this.declineReason(stripe, pi);
        return { ...base, state: 'FAILED', failureReason: pi.last_payment_error?.message ?? 'Pagamento recusado.', declineReason };
      }
      return { ...base, state: 'PENDING' };
    }
    return { ...base, state: 'PENDING' }; // open
  }

  /**
   * Motivo da última tentativa recusada — no Checkout a recusa não encerra a sessão, então só é lido
   * quando ela termina sem pagamento. Nunca lança: sem permissão de ler a cobrança, fica o código.
   */
  private async declineReason(stripe: StripeClient, pi: any): Promise<string | null> {
    const err = pi?.last_payment_error;
    if (!err) return null;
    const code = err.decline_code ?? err.code ?? 'sem código';
    const chargeId = typeof pi.latest_charge === 'string' ? pi.latest_charge : pi.latest_charge?.id;
    const outcome: any = chargeId
      ? await stripe.charges.retrieve(chargeId).then((c) => c.outcome).catch(() => null)
      : null;
    if (outcome?.type === 'blocked') {
      const risk = outcome.risk_level ? `, risco ${outcome.risk_level}` : '';
      return `Cartão bloqueado pelo Stripe (${outcome.reason ?? code}${risk}).`;
    }
    return `Cartão recusado (${code}).`;
  }

  async cancel(providerRef: string): Promise<void> {
    const stripe = await this.stripe();
    try {
      await stripe.checkout.sessions.expire(providerRef);
    } catch (err: any) {
      // Já concluída/expirada: o estado real é lido em seguida pelo getStatus
      this.logger.debug(`expire(${providerRef}) ignorado: ${err?.message}`);
    }
  }

  async refundedCents(providerPaymentId: string): Promise<number> {
    const stripe = await this.stripe();
    const list = await stripe.refunds.list({ payment_intent: providerPaymentId, limit: 100 });
    return list.data
      .filter((r) => r.status === 'succeeded' || r.status === 'pending')
      .reduce((s, r) => s + r.amount, 0);
  }

  async refund(input: { providerPaymentId: string; amountCents: number; idempotencyKey: string }) {
    const stripe = await this.stripe();
    const refund = await stripe.refunds.create(
      { payment_intent: input.providerPaymentId, amount: input.amountCents, reason: 'requested_by_customer' },
      { idempotencyKey: input.idempotencyKey },
    );
    // "pending" é normal em alguns métodos (Pix): o Stripe conclui sozinho
    if (refund.status !== 'succeeded' && refund.status !== 'pending') {
      throw new Error(`Stripe não aceitou o estorno (situação: ${refund.status}).`);
    }
    return { refundId: refund.id };
  }

  async parseWebhook(rawBody: string, signature: string): Promise<WebhookNotice | null> {
    const { webhookSecret } = await this.settings.stripeCredentials();
    if (!webhookSecret) throw new BadRequestException('Segredo do webhook do Stripe não configurado.');
    const stripe = await this.stripe();
    let event: any;
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    } catch (err: any) {
      throw new BadRequestException(`Assinatura do webhook inválida: ${err?.message ?? 'erro'}`);
    }
    if (!WEBHOOK_EVENTS.has(event.type)) return null;
    const session = event.data?.object ?? {};
    return {
      paymentId: session.metadata?.digitalPaymentId ?? session.client_reference_id ?? null,
      providerRef: session.id ?? null,
    };
  }

  async testConnection(): Promise<{ account: string; mode: 'test' | 'live' }> {
    const stripe = await this.stripe();
    const { secretKey } = await this.settings.stripeCredentials();
    const mode = /_live_/.test(secretKey) ? 'live' : 'test';
    try {
      const acct = await stripe.accounts.retrieveCurrent();
      const name = acct.business_profile?.name || acct.settings?.dashboard?.display_name || acct.email || acct.id;
      return { account: `${name} (${acct.country ?? '—'})`, mode };
    } catch {
      // Chave restrita (rk_) pode não ter permissão de leitura da conta — valida com o saldo
      await stripe.balance.retrieve();
      return { account: 'Conta Stripe (chave restrita)', mode };
    }
  }
}
