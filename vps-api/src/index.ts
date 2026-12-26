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
  // trustProxy 1 = confia só no Traefik (um salto). Sem isso req.ip é o IP do próprio Traefik
  // e todos os clientes dividiriam o mesmo limite. Não usar `true`: aceitaria um
  // X-Forwarded-For forjado pelo cliente.
  const app = Fastify({ logger: true, trustProxy: 1 });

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

  // Limite de requisições — só nas rotas que declaram `config: limits.*` (rate-limits.ts)
  await app.register(rateLimit, {
    global: false,
    keyGenerator: (req) => req.ip,
    errorResponseBuilder: (_req, context) => ({
      error: 'Too Many Requests',
      message: `Muitas tentativas seguidas. Aguarde ${Math.ceil(context.ttl / 1000)}s e tente de novo.`,
      statusCode: 429,
    }),
  });

  // Rotas públicas, com limite por IP
  await app.register(menuRoutes);
  await app.register(pedidosRoutes);
  await app.register(pagamentosRoutes);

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
