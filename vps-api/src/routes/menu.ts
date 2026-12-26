import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { CachedImage, getImage, setImage } from '../cache';
import { fetchImage } from '../local-api';
import { limits } from '../rate-limits';
import { resolveMenu } from '../sync';

// O navegador pode reusar o cardápio por 1 min sem perguntar e, depois disso, mostrar
// a cópia que tem enquanto revalida (o ETag faz a revalidação custar um 304 vazio).
const MENU_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=600';

export async function menuRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/menu', { config: limits.menu }, async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const menu = await resolveMenu();
      reply.header('ETag', menu.etag).header('Cache-Control', MENU_CACHE_CONTROL);
      if (req.headers['if-none-match'] === menu.etag) return reply.status(304).send();
      return reply.type('application/json; charset=utf-8').send(menu.body);
    } catch (err) {
      app.log.error(err, '[routes/menu] GET /api/menu failed');
      return reply.status(503).send({
        error: 'Service unavailable',
        message: 'Could not retrieve menu. Please try again shortly.',
      });
    }
  });

  app.get('/api/menu/categories', { config: limits.menu }, async (_req: FastifyRequest, reply: FastifyReply) => {
    try {
      const menu = await resolveMenu();
      return reply.header('Cache-Control', MENU_CACHE_CONTROL).type('application/json; charset=utf-8').send(menu.categoriesJson);
    } catch (err) {
      app.log.error(err, '[routes/menu] GET /api/menu/categories failed');
      return reply.status(503).send({
        error: 'Service unavailable',
        message: 'Could not retrieve categories. Please try again shortly.',
      });
    }
  });
}

// Busca única por foto: vários clientes pedindo a mesma imagem ainda não cacheada
// compartilham uma só ida ao restaurante.
const imageInFlight = new Map<string, Promise<CachedImage | null>>();

/**
 * Fotos dos itens (fora do rate limit: um cardápio tem ~100 fotos por visita).
 * A URL vem versionada do backend (?v=…), então o navegador guarda por 1 ano —
 * quando a foto muda, a URL muda.
 */
export async function menuImageRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string }; Querystring: { v?: string; size?: string } }>(
    '/api/menu/images/:id',
    async (req, reply) => {
      const { id } = req.params;
      if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) return reply.status(400).send({ error: 'Invalid image id' });
      const version = (req.query.v ?? '0').replace(/[^a-zA-Z0-9]/g, '').slice(0, 20) || '0';
      const size = req.query.size === 'sm' ? 'sm' : 'lg';
      const key = `${id}:${version}:${size}`;

      try {
        let img = await getImage(id, version, size);
        if (!img) {
          let pending = imageInFlight.get(key);
          if (!pending) {
            pending = fetchImage(id, size)
              .then(async (fetched) => {
                if (fetched) await setImage(id, version, size, fetched);
                return fetched;
              })
              .finally(() => imageInFlight.delete(key));
            imageInFlight.set(key, pending);
          }
          img = await pending;
        }
        if (!img) return reply.status(404).header('Cache-Control', 'public, max-age=60').send({ error: 'Image not found' });

        return reply
          .header('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300')
          .type(img.contentType)
          .send(img.body);
      } catch (err) {
        app.log.error(err, `[routes/menu] GET /api/menu/images/${id} failed`);
        return reply.status(503).header('Cache-Control', 'no-store').send({ error: 'Image temporarily unavailable' });
      }
    },
  );
}
