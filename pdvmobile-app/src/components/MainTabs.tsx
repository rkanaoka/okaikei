import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../lib/session';
import { APP_MAX_WIDTH, C, RADIUS, SHADOW } from '../theme';

/** Abas principais (Comandas / Cardápio). Só aparecem para quem tem a permissão "PDV Mobile – Cardápio". */
export default function MainTabs() {
  const { session } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  if (!session?.user.canEditMenu) return null;
  const tabs: Array<[string, string]> = [['/', 'Comandas'], ['/cardapio', 'Editar cardápio']];
  return (
    <nav style={{ maxWidth: APP_MAX_WIDTH, margin: '0 auto', padding: '4px 16px 4px' }}>
      <div style={{ display: 'flex', background: C.surface, borderRadius: RADIUS.pill, padding: 4, boxShadow: SHADOW.card }}>
        {tabs.map(([path, label]) => {
          const active = pathname === path;
          return (
            <button key={path} type="button" onClick={() => !active && navigate(path)} aria-current={active ? 'page' : undefined}
              style={{ flex: 1, minHeight: 40, border: 'none', borderRadius: RADIUS.pill, cursor: 'pointer', fontWeight: 600, fontSize: 14,
                background: active ? C.primary : 'transparent', color: active ? '#fff' : C.text }}>
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
