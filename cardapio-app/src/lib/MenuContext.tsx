// Cardápio + vitrine carregados uma vez e compartilhados entre as telas
// (Cardápio, Favoritos, barra inferior), sem recarregar ao trocar de aba.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { menuApi } from './api';
import type { Category, MenuItem, MenuSettings } from './types';

const EMPTY_SETTINGS: MenuSettings = { welcome: null, offers: null, popular: null, ratings: null, favorites: false };

// Último cardápio recebido, guardado no aparelho: quem reabre o cardápio vê o menu
// na hora, enquanto a versão nova chega em segundo plano (as fotos não vão aqui —
// só URLs —, então o JSON é pequeno o bastante para o localStorage).
const CACHE_KEY = 'bdg_menu_cache_v1';
type MenuCache = { categories: Category[]; items: MenuItem[]; settings?: MenuSettings };

function readCache(): MenuCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as MenuCache) : null;
    return parsed && Array.isArray(parsed.items) && Array.isArray(parsed.categories) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCache(data: MenuCache) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* cheio/indisponível: segue sem cache */ }
}

interface MenuContextValue {
  categories: Category[];
  items: MenuItem[];
  settings: MenuSettings;
  loading: boolean;
  error: string;
  reload: () => void;
  categoryNameOf: (item: MenuItem) => string | undefined;
}

const MenuContext = createContext<MenuContextValue | null>(null);

export function MenuProvider({ children }: { children: React.ReactNode }) {
  const [cached] = useState(readCache);
  const [categories, setCategories] = useState<Category[]>(() => [...(cached?.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder));
  const [items, setItems] = useState<MenuItem[]>(cached?.items ?? []);
  const [settings, setSettings] = useState<MenuSettings>({ ...EMPTY_SETTINGS, ...cached?.settings });
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');

  const reload = useCallback(() => {
    // Com cópia local (loading já começa false), a atualização é silenciosa
    setError('');
    menuApi
      .getAll()
      .then(({ categories: cats, items: its, settings: st }) => {
        setCategories([...cats].sort((a, b) => a.sortOrder - b.sortOrder));
        setItems(its);
        setSettings({ ...EMPTY_SETTINGS, ...st });
        writeCache({ categories: cats, items: its, settings: st });
      })
      .catch(() => {
        // Se já há cardápio na tela (cópia local), não interrompe o cliente com erro
        setItems((current) => {
          if (current.length === 0) setError('Não foi possível carregar o cardápio. Verifique sua conexão e tente novamente.');
          return current;
        });
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const categoryNameOf = useCallback(
    (item: MenuItem) => categories.find((c) => c.id === item.categoryId || c.id === item.category)?.name,
    [categories]
  );

  const value = useMemo(
    () => ({ categories, items, settings, loading, error, reload, categoryNameOf }),
    [categories, items, settings, loading, error, reload, categoryNameOf]
  );

  return <MenuContext.Provider value={value}>{children}</MenuContext.Provider>;
}

export function useMenu(): MenuContextValue {
  const ctx = useContext(MenuContext);
  if (!ctx) throw new Error('useMenu precisa estar dentro de <MenuProvider>');
  return ctx;
}
