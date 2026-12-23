// Contrato das integrações de pagamento digital do cardápio digital (Stripe hoje; outras depois).
// O DigitalPaymentService só conversa com esta interface — trocar/adicionar provedor = nova
// implementação em infrastructure/payment-providers + registro no DigitalPaymentService.

export interface CheckoutLine {
  name: string;
  quantity: number;
  /** Valor unitário em centavos. */
  unitAmountCents: number;
}

export interface CreateCheckoutInput {
  /** Id do DigitalPayment (vai em metadata/client_reference_id e na chave de idempotência). */
  paymentId: string;
  lines: CheckoutLine[];
  currency: string;
  totalCents: number;
  successUrl: string;
  cancelUrl: string;
  expiresAt: Date;
  description: string;
}

export interface CheckoutResult {
  providerRef: string;
  checkoutUrl: string;
}

export type ProviderPaymentState = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'CANCELED';

export interface ProviderPaymentStatus {
  state: ProviderPaymentState;
  providerPaymentId?: string | null;
  /** Valor efetivamente cobrado (centavos) — conferido contra o pedido antes de enviar à cozinha. */
  amountCents?: number | null;
  currency?: string | null;
  failureReason?: string | null;
  /** Última tentativa recusada/bloqueada, quando houve (só em checkout não pago). */
  declineReason?: string | null;
}

export interface WebhookNotice {
  /** Id do DigitalPayment (metadata), quando o evento traz. */
  paymentId?: string | null;
  providerRef?: string | null;
}

export interface DigitalPaymentProvider {
  readonly id: string;
  readonly label: string;
  createCheckout(input: CreateCheckoutInput): Promise<CheckoutResult>;
  /** Consulta o estado no provedor (fonte da verdade — webhooks só disparam a consulta). */
  getStatus(providerRef: string): Promise<ProviderPaymentStatus>;
  /** Encerra o checkout para não ser mais pago (cliente desistiu). */
  cancel(providerRef: string): Promise<void>;
  /** Total já devolvido ao cliente neste pagamento (centavos), inclusive estornos feitos no painel do provedor. */
  refundedCents(providerPaymentId: string): Promise<number>;
  /** Devolve parte (ou tudo) do pagamento. Lança com a mensagem do provedor se não for aceito. */
  refund(input: { providerPaymentId: string; amountCents: number; idempotencyKey: string }): Promise<{ refundId: string }>;
  /** Valida a assinatura e extrai a referência. null = evento irrelevante. Lança se a assinatura for inválida. */
  parseWebhook(rawBody: string, signature: string): Promise<WebhookNotice | null>;
  /** "Testar conexão" no admin. */
  testConnection(): Promise<{ account: string; mode: 'test' | 'live' }>;
}

/** Token de injeção: lista de provedores disponíveis (ver cardapio-digital.module.ts). */
export const DIGITAL_PAYMENT_PROVIDERS = Symbol('DIGITAL_PAYMENT_PROVIDERS');
