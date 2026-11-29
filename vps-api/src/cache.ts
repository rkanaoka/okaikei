import Redis from 'ioredis';
import { createHash } from 'crypto';
import { config } from './config';

// v2: o cardápio é guardado como snapshot { body, etag, fetchedAt } SEM expiração.
// Antes a chave expirava junto com o intervalo de refresh (EX = TTL), abrindo uma
// janela de cache vazio a cada ciclo — quem acessava nesse instante esperava a busca
// no restaurante pelo WireGuard (era o "às vezes fica lento").
const MENU_KEY = 'bodogami:menu:v2';
const IMAGE_TTL_SECONDS = 30 * 24 * 60 * 60; // fotos são versionadas pela URL (?v=)

let redisClient: Redis | null = null;

export function getRedisClient(): Redis {
  if (!redisClient) {
    redisClient = new Redis(config.redisUrl, {
      password: config.redisPassword || undefined,
      lazyConnect: true,
    });

    redisClient.on('error', (err) => {
      console.error('[cache] Redis error:', err.message);
    });

    redisClient.on('connect', () => {
      console.log('[cache] Connected to Redis');
    });
  }
  return redisClient;
}

export interface MenuItem {
  id: number | string;
  name: string;
  price: number;
  categoryId: number | string;
  description?: string;
  available?: boolean;
  [key: string]: unknown;
}

export interface MenuCategory {
  id: number | string;
  name: string;
  [key: string]: unknown;
}

export interface MenuData {
  categories: MenuCategory[];
  items: MenuItem[];
  [key: string]: unknown;
}

/** JSON já serializado + ETag: servido direto, sem re-serializar a cada requisição. */
export interface MenuSnapshot {
  body: string;
  etag: string;
  fetchedAt: number;
  categoriesJson: string;
}

// Cópia em memória do snapshot: evita ida ao Redis + JSON.parse em toda requisição.
let memory: MenuSnapshot | null = null;

export function buildSnapshot(data: MenuData): MenuSnapshot {
  const body = JSON.stringify(data);
  return {
    body,
    etag: `"${createHash('sha1').update(body).digest('base64url').slice(0, 27)}"`,
    fetchedAt: Date.now(),
    categoriesJson: JSON.stringify(data.categories ?? []),
  };
}

export async function getMenuSnapshot(): Promise<MenuSnapshot | null> {
  if (memory) return memory;
  try {
    const raw = await getRedisClient().get(MENU_KEY);
    if (!raw) return null;
    memory = JSON.parse(raw) as MenuSnapshot;
    return memory;
  } catch (err) {
    console.error('[cache] getMenuSnapshot error:', (err as Error).message);
    return null;
  }
}

export async function setMenuSnapshot(snapshot: MenuSnapshot): Promise<void> {
  memory = snapshot;
  try {
    // Sem EX de propósito: a versão antiga continua válida até a próxima chegar.
    await getRedisClient().set(MENU_KEY, JSON.stringify(snapshot));
  } catch (err) {
    console.error('[cache] setMenuSnapshot error:', (err as Error).message);
  }
}

// ── Fotos ──────────────────────────────────────────────────────────────────────

export interface CachedImage {
  contentType: string;
  body: Buffer;
}

const imageKey = (id: string, version: string, size: string) => `bodogami:img:${id}:${version}:${size}`;

export async function getImage(id: string, version: string, size: string): Promise<CachedImage | null> {
  try {
    const client = getRedisClient();
    const [body, contentType] = await Promise.all([
      client.getBuffer(imageKey(id, version, size)),
      client.get(`${imageKey(id, version, size)}:type`),
    ]);
    return body && contentType ? { body, contentType } : null;
  } catch (err) {
    console.error('[cache] getImage error:', (err as Error).message);
    return null;
  }
}

export async function setImage(id: string, version: string, size: string, img: CachedImage): Promise<void> {
  try {
    await getRedisClient()
      .multi()
      .set(imageKey(id, version, size), img.body, 'EX', IMAGE_TTL_SECONDS)
      .set(`${imageKey(id, version, size)}:type`, img.contentType, 'EX', IMAGE_TTL_SECONDS)
      .exec();
  } catch (err) {
    console.error('[cache] setImage error:', (err as Error).message);
  }
}
