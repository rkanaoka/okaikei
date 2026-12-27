import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { cancelarPagamento, forwardPaymentWebhook, getPagamento } from '../local-api';
import { limits } from '../rate-limits';
import { handleBackendError } from './pedidos';

// Pagamento digital do cardápio (Stripe…). O pedido de mesa com pagamento digital só vai
// para a cozinha depois da aprovação; o app consulta aqui o resultado ao voltar do checkout.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rotas públicas (limites em rate-limits.ts). */
export async function pagamentosRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/pagamentos/:id — o restaurante relê o estado no provedor se ainda pendente
  app.get('/api/pagamentos/:id', { config: limits.pagamento }, async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return reply.status(404).send({ error: 'Not found', message: 'Pagamento não encontrado.' });
    try {
      return reply.header('Cache-Control', 'no-store').send(await getPagamento(id));
    } catch (err) {
      return handleBackendError(err, reply, `GET /api/pagamentos/${id}`);
    }
  });

  // POST /api/pagamentos/:id/cancelar — cliente voltou do checkout sem pagar
  app.post('/api/pagamentos/:id/cancelar', { config: limits.cancelarPagamento }, async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return reply.status(404).send({ error: 'Not found', message: 'Pagamento não encontrado.' });
    try {
      return reply.header('Cache-Control', 'no-store').send(await cancelarPagamento(id));
    } catch (err) {
      return handleBackendError(err, reply, `POST /api/pagamentos/${id}/cancelar`);
    }
  });
}

/**
 * Webhook dos provedores — POST /api/pagamentos/webhook/:provider (sem rate limit).
 * Stripe: cadastre https://<domínio do cardápio>/api/pagamentos/webhook/stripe com os eventos
 * checkout.session.completed, checkout.session.async_payment_succeeded,
 * checkout.session.async_payment_failed e checkout.session.expired.
 * A assinatura depende do corpo EXATO: lemos como texto e repassamos sem reserializar.
 * Restaurante fora do ar → 503 → o Stripe reenvia por até 3 dias.
 */
export async function paymentWebhookRoutes(app: FastifyInstance): Promise<void> {
  // Parser escopado a este plugin: mantém o corpo bruto (string)
  app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, body));

  app.post('/api/pagamentos/webhook/:provider', async (
    req: FastifyRequest<{ Params: { provider: string }; Body: string }>,
    reply: FastifyReply,
  ) => {
    const { provider } = req.params;
    if (!/^[a-z0-9-]{2,20}$/.test(provider)) return reply.status(404).send({ error: 'Not found' });
    const signature = String(req.headers['stripe-signature'] ?? '');
    if (!signature) return reply.status(400).send({ error: 'Missing signature' });
    try {
      return reply.send(await forwardPaymentWebhook(provider, typeof req.body === 'string' ? req.body : '', signature));
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      if (status === 400) return reply.status(400).send({ error: 'Invalid webhook' });
      console.error(`[routes/pagamentos] webhook ${provider}:`, (err as Error).message);
      return reply.status(503).send({ error: 'Service unavailable' });
    }
  });
}
