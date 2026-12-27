import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AxiosError } from 'axios';
import { createPedido, getComanda, addPedidoItems, createMesaAccess, CreatePedidoBody, AddItemsBody } from '../local-api';
import { limits } from '../rate-limits';

function isAxiosError(err: unknown): err is AxiosError {
  return (err as AxiosError).isAxiosError === true;
}

export function handleBackendError(err: unknown, reply: FastifyReply, context: string): FastifyReply {
  if (isAxiosError(err)) {
    const status = err.response?.status;
    if (status === 404) {
      return reply.status(404).send({ error: 'Not found', message: 'Resource not found.' });
    }
    if (status === 422 || status === 400) {
      return reply.status(422).send({
        error: 'Validation error',
        message: (err.response?.data as { message?: string })?.message ?? 'Invalid request.',
      });
    }
    // O backend respondeu, mas recusou a chave: não é falha de rede. Antes isso virava
    // "Could not reach local backend" e escondia a causa (LOCAL_API_KEY diferente nos dois lados).
    if (status === 401 || status === 403) {
      console.error(
        `[routes/pedidos] ${context}: backend local recusou a chave (HTTP ${status}) — ` +
          'confira se LOCAL_API_KEY da VPS é igual à do servidor do restaurante.',
      );
      return reply.status(502).send({
        error: 'Bad gateway',
        message: 'Não foi possível falar com o restaurante agora. Chame o atendente.',
      });
    }
    if (status) {
      console.error(`[routes/pedidos] ${context}: backend local respondeu HTTP ${status}`, err.response?.data);
      return reply.status(502).send({
        error: 'Bad gateway',
        message: 'O restaurante não conseguiu registrar agora. Tente novamente em instantes.',
      });
    }
  }
  console.error(`[routes/pedidos] ${context}: sem resposta do backend local —`, (err as Error).message);
  return reply.status(503).send({
    error: 'Service unavailable',
    message: 'Could not reach local backend. Please try again shortly.',
  });
}

/** Origem do app (retorno do checkout). O backend só usa se o admin não fixou o endereço. */
/** Taxa de serviço sugerida: true = cliente manteve, false = desmarcou, ausente = não exibida (não cobra). */
function serviceFeeOf(req: FastifyRequest): boolean | undefined {
  const v = (req.body as { serviceFee?: unknown } | undefined)?.serviceFee;
  return typeof v === 'boolean' ? v : undefined;
}

function returnUrlOf(req: FastifyRequest): string | undefined {
  const body = (req.body ?? {}) as { returnUrl?: unknown };
  const fromBody = typeof body.returnUrl === 'string' ? body.returnUrl : undefined;
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  return fromBody ?? origin;
}

interface CreatePedidoRequestBody {
  customerName?: unknown;
  tableToken?: unknown;
  tableId?: unknown;
  tableNumber?: unknown;
  items?: unknown;
}

interface AddItemsRequestBody {
  items?: unknown;
}

interface TokenParams {
  token: string;
}

export async function pedidosRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/pedidos
  app.post(
    '/api/pedidos',
    { config: limits.pedido },
    async (req: FastifyRequest<{ Body: CreatePedidoRequestBody }>, reply: FastifyReply) => {
      const { customerName, tableToken, tableId, tableNumber, items } = req.body ?? {};

      if (!customerName || typeof customerName !== 'string' || customerName.trim() === '') {
        return reply.status(422).send({ error: 'Validation error', message: '`customerName` é obrigatório.' });
      }
      const hasTableToken  = typeof tableToken === 'string' && /^[A-Za-z0-9_-]{16,32}$/.test(tableToken);
      const hasTableId     = typeof tableId === 'string' && tableId.trim() !== '';
      const hasTableNumber = tableNumber !== undefined && tableNumber !== null && tableNumber !== '';
      if (!hasTableToken && !hasTableId && !hasTableNumber) {
        return reply.status(422).send({ error: 'Validation error', message: 'Escaneie o QR Code da sua mesa para fazer o pedido.' });
      }
      if (!Array.isArray(items) || items.length === 0) {
        return reply.status(422).send({ error: 'Validation error', message: '`items` deve ser um array não vazio.' });
      }

      for (const item of items) {
        if (!item || typeof item !== 'object') {
          return reply.status(422).send({ error: 'Validation error', message: 'Cada item deve ser um objeto.' });
        }
        const { menuItemId, qty } = item as Record<string, unknown>;
        if (menuItemId === undefined || menuItemId === null) {
          return reply.status(422).send({ error: 'Validation error', message: 'Cada item precisa de `menuItemId`.' });
        }
        if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1) {
          return reply.status(422).send({ error: 'Validation error', message: 'Cada item precisa de `qty` inteiro positivo.' });
        }
      }

      try {
        const { status, data } = await createPedido({ ...(req.body as CreatePedidoBody), returnUrl: returnUrlOf(req), serviceFee: serviceFeeOf(req) });
        // 202 = mesa com pagamento digital: o app redireciona para o checkout
        return reply.status(status === 202 ? 202 : 201).header('Cache-Control', 'no-store').send(data);
      } catch (err) {
        return handleBackendError(err, reply, 'POST /api/pedidos');
      }
    }
  );

  // POST /api/mesa/acesso — leitura do QR permanente da mesa: o restaurante gera um código
  // de acesso aleatório e temporário (padrão 15h). Sem cache: cada leitura gera um código novo.
  app.post(
    '/api/mesa/acesso',
    { config: limits.mesaAcesso },
    async (req: FastifyRequest<{ Body: { qrToken?: unknown } }>, reply: FastifyReply) => {
      const qrToken = req.body?.qrToken;
      if (typeof qrToken !== 'string' || !/^[A-Za-z0-9_-]{8,32}$/.test(qrToken)) {
        return reply.status(404).send({ error: 'Not found', message: 'QR Code inválido ou desatualizado. Peça ajuda ao atendente.' });
      }
      try {
        return reply.status(201).header('Cache-Control', 'no-store').send(await createMesaAccess(qrToken));
      } catch (err) {
        if (isAxiosError(err) && err.response?.status === 404) {
          return reply.status(404).send({ error: 'Not found', message: 'QR Code inválido ou desatualizado. Peça ajuda ao atendente.' });
        }
        return handleBackendError(err, reply, 'POST /api/mesa/acesso');
      }
    }
  );

  // GET /api/pedidos/:token
  app.get(
    '/api/pedidos/:token',
    { config: limits.comanda },
    async (req: FastifyRequest<{ Params: TokenParams }>, reply: FastifyReply) => {
      const { token } = req.params;
      try {
        const comanda = await getComanda(token);
        return reply.send(comanda);
      } catch (err) {
        return handleBackendError(err, reply, `GET /api/pedidos/${token}`);
      }
    }
  );

  // POST /api/pedidos/:token/items
  app.post(
    '/api/pedidos/:token/items',
    { config: limits.pedido },
    async (
      req: FastifyRequest<{ Params: TokenParams; Body: AddItemsRequestBody }>,
      reply: FastifyReply
    ) => {
      const { token } = req.params;
      const { items } = req.body ?? {};

      if (!Array.isArray(items) || items.length === 0) {
        return reply.status(422).send({ error: 'Validation error', message: '`items` deve ser um array não vazio.' });
      }

      for (const item of items) {
        if (!item || typeof item !== 'object') {
          return reply.status(422).send({ error: 'Validation error', message: 'Cada item deve ser um objeto.' });
        }
        const { menuItemId, qty } = item as Record<string, unknown>;
        if (menuItemId === undefined || menuItemId === null) {
          return reply.status(422).send({ error: 'Validation error', message: 'Cada item precisa de `menuItemId`.' });
        }
        if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1) {
          return reply.status(422).send({ error: 'Validation error', message: 'Cada item precisa de `qty` inteiro positivo.' });
        }
      }

      try {
        const { status, data } = await addPedidoItems(token, { ...(req.body as AddItemsBody), returnUrl: returnUrlOf(req), serviceFee: serviceFeeOf(req) });
        return reply.status(status === 202 ? 202 : 200).header('Cache-Control', 'no-store').send(data);
      } catch (err) {
        return handleBackendError(err, reply, `POST /api/pedidos/${token}/items`);
      }
    }
  );
}
