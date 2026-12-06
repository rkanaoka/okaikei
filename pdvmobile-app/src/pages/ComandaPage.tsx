import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, Comanda, ComandaSummary, TableInfo } from '../lib/api';
import { elapsed } from '../lib/format';
import { useWide } from '../lib/useWide';
import { APP_MAX_WIDTH, C, money, RADIUS } from '../theme';
import TopBar from '../components/TopBar';
import GarcomSheet from '../components/GarcomSheet';
import { Button, card, Chip, Empty, ErrorBox, inputStyle, Sheet } from '../components/ui';

type Dialog =
  | { kind: 'table' }
  | { kind: 'merge' }
  | { kind: 'confirm-table'; table: TableInfo }
  | { kind: 'confirm-merge'; sources: ComandaSummary[] }
  | { kind: 'print' }
  | null;

const TABLE_GROUPS: Array<[TableInfo['type'], string]> = [['MESA', 'Mesas'], ['BALCAO', 'Balcão'], ['MESA_EXTERNA', 'Mesas externas']];

export default function ComandaPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const wide = useWide();
  const [comanda, setComanda] = useState<Comanda | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [tables, setTables] = useState<TableInfo[] | null>(null);
  const [others, setOthers] = useState<ComandaSummary[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try { setComanda(await api.comanda(id)); setError(''); }
    catch (e: any) { setError(e.message); }
  }, [id]);

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 15_000);
    return () => clearInterval(t);
  }, [load]);

  function openTables() {
    setDialog({ kind: 'table' }); setTables(null);
    api.tables().then(setTables).catch((e) => { setDialog(null); setError(e.message); });
  }
  function openMerge() {
    setDialog({ kind: 'merge' }); setOthers(null); setPicked(new Set()); setQ('');
    api.comandas().then((l) => setOthers(l.filter((c) => c.id !== id))).catch((e) => { setDialog(null); setError(e.message); });
  }
  const done = (msg: string) => { setDialog(null); setNotice(msg); window.setTimeout(() => setNotice(''), 5000); };

  if (!comanda) {
    return (
      <>
        <TopBar title="Comanda" back="/" />
        <main style={{ padding: 16, maxWidth: APP_MAX_WIDTH, margin: '0 auto' }}>
          <ErrorBox>{error}</ErrorBox>{!error && <Empty>Carregando…</Empty>}
        </main>
      </>
    );
  }

  const open = comanda.status === 'OPEN' || comanda.status === 'PREPARING';
  const fee = comanda.serviceFee.type === 'percent' ? comanda.serviceFeeBase * comanda.serviceFee.value / 100 : comanda.serviceFee.value;
  const feeLabel = comanda.serviceFee.type === 'percent' ? `Taxa de serviço (${comanda.serviceFee.value}%)` : 'Taxa de serviço';
  const term = q.trim().toLowerCase();
  const mergeList = (others ?? []).filter((c) => !term || `${c.table?.label ?? ''} ${c.customerName ?? ''} #${c.number}`.toLowerCase().includes(term));

  const row = (label: string, value: string, strong = false) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: strong ? 20 : 14, fontWeight: strong ? 700 : 400 }}>
      <span style={{ color: strong ? C.text : C.textMuted }}>{label}</span><span style={{ color: strong ? C.primaryDark : C.text }}>{value}</span>
    </div>
  );

  return (
    <>
      <TopBar title={comanda.table?.label ?? 'Sem mesa'} back="/"
        subtitle={`Comanda #${comanda.number}${comanda.customerName ? ` · ${comanda.customerName}` : ''} · há ${elapsed(comanda.openedAt)}`} />
      <main style={{ maxWidth: APP_MAX_WIDTH, margin: '0 auto', padding: '8px 16px 32px', display: 'grid', gap: 12,
        gridTemplateColumns: wide ? 'minmax(0,1.4fr) minmax(0,1fr)' : 'minmax(0,1fr)', alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <ErrorBox>{error}</ErrorBox>
          {notice && <div role="status" style={{ background: '#DCFCE7', color: '#15803D', borderRadius: RADIUS.md, padding: '10px 14px', fontSize: 13, fontWeight: 600 }}>{notice}</div>}
          {!open && <ErrorBox>Esta comanda já foi {comanda.status === 'CLOSED' ? 'fechada' : 'cancelada'}.</ErrorBox>}
          <section style={{ ...card, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 15, fontWeight: 700 }}>Itens</h2>
            {comanda.items.length === 0 && <Empty>Sem itens</Empty>}
            {comanda.items.map((i) => (
              <div key={i.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', borderBottom: `1px solid ${C.border}`, paddingBottom: 10 }}>
                <Chip color={C.primaryDark} bg={C.primarySoft}>{i.quantity}x</Chip>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 500 }}>{i.name}</div>
                  {i.notes && <div style={{ fontSize: 12, color: C.textMuted }}>{i.notes}</div>}
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap' }}>{money(i.total)}</div>
              </div>
            ))}
          </section>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, position: wide ? 'sticky' : 'static', top: 12 }}>
          <section style={{ ...card, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {row('Subtotal', money(comanda.subtotal))}
            {row(feeLabel, money(fee))}
            {row('Total', money(comanda.subtotal + fee), true)}
          </section>
          {open && (
            <>
              <Button full onClick={() => navigate(`/comanda/${id}/fechar`)}>Fechar conta</Button>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Button variant="ghost" onClick={openTables} style={{ padding: '0 10px', whiteSpace: 'nowrap', fontSize: 14 }}>⇄ Trocar mesa</Button>
                <Button variant="ghost" onClick={openMerge} style={{ padding: '0 10px', whiteSpace: 'nowrap', fontSize: 14 }}>＋ Juntar</Button>
              </div>
              <Button variant="secondary" full onClick={() => setDialog({ kind: 'print' })}>🖨 Imprimir resumo</Button>
            </>
          )}
        </div>
      </main>

      {dialog?.kind === 'table' && (
        <Sheet title="Trocar de mesa" onClose={() => setDialog(null)}>
          {!tables && <Empty>Carregando mesas…</Empty>}
          {tables && TABLE_GROUPS.map(([type, label]) => {
            const list = tables.filter((t) => t.type === type && t.id !== comanda.table?.id).sort((a, b) => a.number - b.number);
            if (!list.length) return null;
            return (
              <div key={type}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{label}</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(86px, 1fr))', gap: 8 }}>
                  {list.map((t) => (
                    <button key={t.id} type="button" aria-label={t.label} onClick={() => setDialog({ kind: 'confirm-table', table: t })} style={{
                      minHeight: 62, borderRadius: RADIUS.md, cursor: 'pointer', background: C.surface, color: C.text,
                      border: `2px solid ${t.status === 'OCCUPIED' ? C.primary : C.border}` }}>
                      <div style={{ fontSize: 18, fontWeight: 700 }}>{t.number}</div>
                      <div style={{ fontSize: 11, color: t.status === 'OCCUPIED' ? C.primaryDark : C.textMuted }}>
                        {t.status === 'OCCUPIED' ? 'ocupada' : t.status === 'RESERVED' ? 'reservada' : 'livre'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </Sheet>
      )}

      {dialog?.kind === 'confirm-table' && (
        <GarcomSheet title="Confirmar troca de mesa" confirmLabel="Trocar mesa" onClose={() => setDialog(null)}
          description={<>Comanda #{comanda.number}: <b>{comanda.table?.label ?? 'sem mesa'}</b> → <b>{dialog.table.label}</b>{dialog.table.status === 'OCCUPIED' && ' (já ocupada)'}.</>}
          onConfirm={async (code) => { setComanda(await api.changeTable(id, code, dialog.table.id)); done(`Mesa trocada para ${dialog.table.label}.`); }} />
      )}

      {dialog?.kind === 'merge' && (
        <Sheet title="Juntar comandas" onClose={() => setDialog(null)}
          footer={<Button full disabled={!picked.size} onClick={() => setDialog({ kind: 'confirm-merge', sources: (others ?? []).filter((c) => picked.has(c.id)) })}>
            Juntar {picked.size || ''} nesta comanda</Button>}>
          <p style={{ fontSize: 13, color: C.textMuted }}>Escolha as comandas que passam para a <b>#{comanda.number}</b> ({comanda.table?.label ?? 'sem mesa'}).</p>
          <input type="search" style={inputStyle} placeholder="Buscar mesa, cliente ou nº" aria-label="Buscar comanda para juntar" value={q} onChange={(e) => setQ(e.target.value)} />
          {!others && <Empty>Carregando…</Empty>}
          {others && mergeList.length === 0 && <Empty>Nenhuma outra comanda aberta.</Empty>}
          {mergeList.map((c) => {
            const on = picked.has(c.id);
            return (
              <label key={c.id} style={{ ...card, display: 'flex', gap: 12, alignItems: 'center', cursor: 'pointer', border: `2px solid ${on ? C.primary : 'transparent'}`, flexShrink: 0 }}>
                <input type="checkbox" checked={on} style={{ width: 22, height: 22, accentColor: C.primary }}
                  onChange={() => setPicked((s) => { const n = new Set(s); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; })} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{c.table?.label ?? 'Sem mesa'} · #{c.number}</div>
                  <div style={{ fontSize: 12, color: C.textMuted }}>{c.customerName ?? 'Sem nome'} · {c.itemsCount} itens</div>
                </div>
                <b>{money(c.subtotal)}</b>
              </label>
            );
          })}
        </Sheet>
      )}

      {dialog?.kind === 'confirm-merge' && (
        <GarcomSheet title="Confirmar junção" confirmLabel="Juntar comandas" onClose={() => setDialog(null)}
          description={<>Os itens de <b>{dialog.sources.map((c) => `#${c.number} (${c.table?.label ?? 'sem mesa'})`).join(', ')}</b> vão para a comanda <b>#{comanda.number}</b>. Não há como desfazer.</>}
          onConfirm={async (code) => { setComanda(await api.merge(id, code, dialog.sources.map((c) => c.id))); done('Comandas unificadas.'); }} />
      )}

      {dialog?.kind === 'print' && (
        <GarcomSheet title="Imprimir resumo" confirmLabel="Imprimir" onClose={() => setDialog(null)}
          description="O resumo para conferência sai na impressora do caixa."
          onConfirm={async (code) => { await api.printSummary(id, code); done('Resumo enviado para a impressora.'); }} />
      )}
    </>
  );
}
