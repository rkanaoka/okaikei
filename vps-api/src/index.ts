import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import compress from '@fastify/compress';
import { constants as zlibConstants } from 'zlib';
import { config } from './config';
import { getRedisClient } from './cache';
import { startSyncInterval } from './sync';
import { menuRoutes, menuImageRoutes } from './routes/menu';
import { pedidosRoutes } from './routes/pedidos';
import { internalRoutes } from './routes/internal';
import { pagamentosRoutes, paymentWebhookRoutes } from './routes/pagamentos';

async function bootstrap() {
  const app = Fastify({ logger: true });

  // CORS — open for the public cardapio-app
  await app.register(cors, { origin: '*' });

  // Compressão (br/gzip) das respostas JSON — o Traefik da Hostinger não comprime.
  // Imagens (webp/jpeg) já são comprimidas e o plugin as ignora pelo content-type.
  await app.register(compress, {
    global: true,
    threshold: 1024,
    encodings: ['br', 'gzip'],
    // Nível 5: ~mesmo tamanho do máximo (11) para JSON, com uma fração da CPU
    brotliOptions: { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } },
  });

  // Rate limiting — applied only to /api/* routes
  await app.register(rateLimit, {
    global: false,
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip,
    errorResponseBuilder: (_req, context) => ({
      error: 'Too Many Requests',
      message: `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)}s.`,
      statusCode: 429,
    }),
  });

  // Public routes with rate limiting
  await app.register(async (publicScope) => {
    publicScope.addHook('onRoute', (routeOptions) => {
      // Apply rate limit config to every route registered in this scope
      routeOptions.config = {
        ...(routeOptions.config ?? {}),
        rateLimit: {
          max: 30,
          timeWindow: '1 minute',
        },
      };
    });

    await publicScope.register(menuRoutes);
    await publicScope.register(pedidosRoutes);
  });

  // Pagamento digital — limite próprio: o app consulta o status a cada poucos segundos
  // ao voltar do checkout, sem competir com o limite de cardápio/pedidos.
  await app.register(async (paymentScope) => {
    paymentScope.addHook('onRoute', (routeOptions) => {
      routeOptions.config = { ...(routeOptions.config ?? {}), rateLimit: { max: 60, timeWindow: '1 minute' } };
    });
    await paymentScope.register(pagamentosRoutes);
  });

  // Webhook dos provedores de pagamento — sem rate limit (o Stripe envia em rajadas/reenvios)
  await app.register(paymentWebhookRoutes);

  // Fotos do cardápio — fora do rate limit (uma visita carrega dezenas de fotos)
  await app.register(menuImageRoutes);

  // Private internal routes — no rate limiting
  await app.register(internalRoutes);

  // Health check — logLevel: 'silent' evita logar a cada ping do Docker
  // (interval: 20s), que é só verificação de infra, não tráfego real.
  app.get('/health', { logLevel: 'silent' }, async (_req, reply) => {
    return reply.send({ status: 'ok', ts: new Date().toISOString() });
  });

  // Connect Redis eagerly so errors surface at startup
  try {
    await getRedisClient().connect();
  } catch (err) {
    app.log.warn({ err }, 'Redis connect failed at startup — will retry on first use');
  }

  // Start periodic menu sync
  startSyncInterval();

  // Start server
  await app.listen({ port: config.port, host: '0.0.0.0' });
  app.log.info(`Bodogami VPS API listening on port ${config.port}`);
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
