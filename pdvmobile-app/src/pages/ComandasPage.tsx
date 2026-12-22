import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ComandaSummary } from '../lib/api';
import { elapsed } from '../lib/format';
import { APP_MAX_WIDTH, C, money, RADIUS, iconButton } from '../theme';
import TopBar from '../components/TopBar';
import { card, Chip, Empty, ErrorBox, inputStyle } from '../components/ui';
import { IconRefresh } from '../components/Icons';
import MainTabs from '../components/MainTabs';

const POLL = 10_000;
const FILTERS: Array<[string, string]> = [['', 'Todas'], ['MESA', 'Mesas'], ['BALCAO', 'Balcão'], ['MESA_EXTERNA', 'Externas']];
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export default function ComandasPage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<ComandaSummary[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try { setRows(await api.comandas()); setError(''); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, POLL);
    const vis = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load]);

  const term = norm(q.trim());
  const shown = (rows ?? []).filter((c) => (!type || c.table?.type === type)
    && (!term || norm(`${c.table?.label ?? ''} ${c.customerName ?? ''} #${c.number}`).includes(term)));

  return (
    <>
      <TopBar title="Comandas abertas" subtitle={rows ? `${rows.length} em aberto` : undefined}
        action={<button type="button" aria-label="Atualizar" style={{ ...iconButton, opacity: busy ? .5 : 1 }} onClick={load}><IconRefresh /></button>} />
      <MainTabs />
      <main style={{ maxWidth: APP_MAX_WIDTH, margin: '0 auto', padding: '8px 16px 32px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <input type="search" style={inputStyle} placeholder="Buscar mesa, cliente ou nº da comanda" aria-label="Buscar comanda" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ display: 'flex', gap: 8, overflowX: 'auto' }}>
          {FILTERS.map(([v, l]) => (
            <button key={v} type="button" onClick={() => setType(v)} style={{ border: 'none', borderRadius: RADIUS.pill, minHeight: 40, padding: '0 18px', fontWeight: 600, fontSize: 13,
              cursor: 'pointer', whiteSpace: 'nowrap', background: type === v ? C.primary : C.surface, color: type === v ? '#fff' : C.text }}>{l}</button>
          ))}
        </div>
        <ErrorBox>{error}</ErrorBox>
        {!rows && !error && <Empty>Carregando…</Empty>}
        {rows && shown.length === 0 && <Empty>{rows.length ? 'Nenhuma comanda com esse filtro.' : 'Nenhuma comanda aberta. 🎉'}</Empty>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 12 }}>
          {shown.map((c) => (
            <button key={c.id} type="button" onClick={() => navigate(`/comanda/${c.id}`)} style={{ ...card, border: 'none', textAlign: 'left', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 8, color: C.text }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <strong style={{ fontSize: 18 }}>{c.table?.label ?? 'Sem mesa'}</strong>
                <Chip color={C.primaryDark} bg={C.primarySoft}>#{c.number}</Chip>
              </div>
              <div style={{ fontSize: 13, color: C.textMuted, minHeight: 20 }}>{c.customerName ?? 'Sem nome'}</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                <span style={{ fontSize: 12, color: C.textMuted }}>{c.itemsCount} {c.itemsCount === 1 ? 'item' : 'itens'} · há {elapsed(c.openedAt)}</span>
                <span style={{ fontSize: 18, fontWeight: 700, color: C.primaryDark }}>{money(c.subtotal)}</span>
              </div>
            </button>
          ))}
        </div>
      </main>
    </>
  );
}
