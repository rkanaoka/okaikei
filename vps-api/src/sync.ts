import { config } from './config';
import { buildSnapshot, getMenuSnapshot, MenuSnapshot, setMenuSnapshot } from './cache';
import { fetchMenu } from './local-api';

// Uma única busca ao restaurante por vez: se 20 clientes abrirem o cardápio enquanto
// o cache é atualizado, todos aguardam a mesma requisição (antes cada um disparava a sua).
let inFlight: Promise<MenuSnapshot> | null = null;

export function refreshMenu(): Promise<MenuSnapshot> {
  if (!inFlight) {
    const started = Date.now();
    inFlight = fetchMenu()
      .then(async (menu) => {
        const snapshot = buildSnapshot(menu);
        await setMenuSnapshot(snapshot);
        console.log(
          `[sync] Menu cached — ${menu.categories?.length ?? 0} categories, ${menu.items?.length ?? 0} items, ` +
          `${Math.round(snapshot.body.length / 1024)} KB in ${Date.now() - started} ms`
        );
        return snapshot;
      })
      .finally(() => { inFlight = null; });
  }
  return inFlight;
}

/** Mantido para a rota /internal/cache/refresh (força atualização imediata). */
export async function fetchAndCacheMenu(): Promise<void> {
  await refreshMenu();
}

/**
 * Snapshot para servir agora. Com cache: devolve imediatamente e, se estiver velho,
 * atualiza em segundo plano (stale-while-revalidate). Sem cache (primeira subida
 * sem Redis): aguarda a busca no restaurante.
 */
export async function resolveMenu(): Promise<MenuSnapshot> {
  const snapshot = await getMenuSnapshot();
  if (!snapshot) return refreshMenu();
  if (Date.now() - snapshot.fetchedAt > config.cacheTtlSeconds * 1000) {
    refreshMenu().catch((err) => console.error('[sync] Background refresh failed (serving stale):', err.message));
  }
  return snapshot;
}

export function startSyncInterval(): void {
  const run = () =>
    refreshMenu().catch((err) => {
      // Falha (restaurante offline, túnel caiu…) não apaga o cache: segue a versão anterior.
      console.error('[sync] Failed to refresh menu (keeping previous cache):', err.message);
    });

  run();
  setInterval(run, config.cacheTtlSeconds * 1000);
  console.log(`[sync] Interval started — refreshing every ${config.cacheTtlSeconds}s`);
}
