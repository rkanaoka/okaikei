import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, MenuData, MenuTemplate } from '../lib/api';
import { APP_MAX_WIDTH, C, money, RADIUS, iconButton } from '../theme';
import TopBar from '../components/TopBar';
import MainTabs from '../components/MainTabs';
import { Button, card, Chip, Empty, ErrorBox, inputStyle, Sheet, Switch } from '../components/ui';
import { IconRefresh } from '../components/Icons';

// Aba "Editar cardápio" (permissão "PDV Mobile – Cardápio"):
// - item ligado/desligado = disponibilidade (vale para o Caixa e o cardápio digital);
// - categoria ligada/desligada = aparece ou não no cardápio digital (o Caixa continua mostrando);
// - modelo de cardápio = define de uma vez quais categorias aparecem no cardápio digital.

const NO_CATEGORY = '__none__';
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

export default function CardapioPage() {
  const [data, setData] = useState<MenuData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [onlyOff, setOnlyOff] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [confirmTpl, setConfirmTpl] = useState<MenuTemplate | null>(null);
  const [applying, setApplying] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    try { setData(await api.menu()); setError(''); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const mark = (key: string, on: boolean) => setPending((p) => {
    const n = new Set(p); on ? n.add(key) : n.delete(key); return n;
  });

  // Alteração otimista: muda na tela, envia e desfaz se o servidor recusar.
  async function toggleItem(id: string, available: boolean) {
    const key = `i:${id}`;
    mark(key, true); setError(''); setNotice('');
    setData((d) => d && { ...d, items: d.items.map((i) => (i.id === id ? { ...i, available } : i)) });
    try { await api.setItemAvailable(id, available); }
    catch (e: any) {
      setError(e.message);
      setData((d) => d && { ...d, items: d.items.map((i) => (i.id === id ? { ...i, available: !available } : i)) });
    } finally { mark(key, false); }
  }

  async function toggleCategory(id: string, visible: boolean) {
    const key = `c:${id}`;
    mark(key, true); setError(''); setNotice('');
    setData((d) => d && { ...d, categories: d.categories.map((c) => (c.id === id ? { ...c, showInDigitalMenu: visible } : c)) });
    try { await api.setCategoryVisible(id, visible); }
    catch (e: any) {
      setError(e.message);
      setData((d) => d && { ...d, categories: d.categories.map((c) => (c.id === id ? { ...c, showInDigitalMenu: !visible } : c)) });
    } finally { mark(key, false); }
  }

  async function applyTemplate(t: MenuTemplate) {
    setApplying(true); setError('');
    try {
      await api.applyTemplate(t.id);
      setConfirmTpl(null);
      setNotice(`Modelo "${t.name}" aplicado. O cardápio digital atualiza em alguns minutos.`);
      await load();
    } catch (e: any) { setError(e.message); setConfirmTpl(null); }
    finally { setApplying(false); }
  }

  const visibleNow = useMemo(() => new Set((data?.categories ?? []).filter((c) => c.showInDigitalMenu).map((c) => c.id)), [data]);

  // Categorias (na ordem do cardápio) com seus itens, mais "Sem categoria" no fim
  const groups = useMemo(() => {
    if (!data) return [];
    const term = norm(q.trim());
    const known = new Set(data.categories.map((c) => c.id));
    const list = [
      ...data.categories.map((c) => ({ id: c.id, name: c.name, visible: c.showInDigitalMenu, isCategory: true })),
      { id: NO_CATEGORY, name: 'Sem categoria', visible: true, isCategory: false },
    ];
    return list.map((g) => {
      const all = data.items.filter((i) => (g.isCategory ? i.categoryId === g.id : !i.categoryId || !known.has(i.categoryId)));
      const catMatch = !!term && norm(g.name).includes(term);
      const items = all.filter((i) => (!onlyOff || !i.available) && (!term || catMatch || norm(i.name).includes(term)));
      return { ...g, all, items, off: all.filter((i) => !i.available).length };
    }).filter((g) => (g.isCategory || g.all.length > 0) && (!(term || onlyOff) || g.items.length > 0));
  }, [data, q, onlyOff]);

  const filtering = !!q.trim() || onlyOff;
  const totalOff = data?.items.filter((i) => !i.available).length ?? 0;

  return (
    <>
      <TopBar title="Editar cardápio"
        subtitle={data ? `${data.items.length - totalOff} de ${data.items.length} itens disponíveis` : undefined}
        action={<button type="button" aria-label="Atualizar" style={{ ...iconButton, opacity: busy ? .5 : 1 }} onClick={load}><IconRefresh /></button>} />
      <MainTabs />
      <main style={{ maxWidth: APP_MAX_WIDTH, margin: '0 auto', padding: '8px 16px 32px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <ErrorBox>{error}</ErrorBox>
        {notice && <div role="status" style={{ background: '#E8F7EE', color: C.success, borderRadius: RADIUS.md, padding: '10px 14px', fontSize: 13, fontWeight: 600 }}>{notice}</div>}
        {!data && !error && <Empty>Carregando…</Empty>}

        {data && (
          <>
            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h2 style={{ fontSize: 15, fontWeight: 700 }}>Modelos de cardápio</h2>
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {data.templates.map((t) => {
                  const inUse = sameSet(new Set(t.visibleCategoryIds), visibleNow);
                  return (
                    <button key={t.id} type="button" onClick={() => setConfirmTpl(t)} style={{
                      ...card, padding: '10px 14px', border: inUse ? `2px solid ${C.success}` : '2px solid transparent',
                      cursor: 'pointer', textAlign: 'left', minWidth: 160, flexShrink: 0, color: C.text,
                    }}>
                      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>{t.name}</div>
                      <div style={{ fontSize: 12, color: inUse ? C.success : C.textMuted, fontWeight: inUse ? 600 : 400 }}>
                        {inUse ? '✓ Em uso' : `${t.visibleCategoryIds.length} de ${data.categories.length} categorias`}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p style={{ fontSize: 12, color: C.textMuted }}>
                Toque num modelo para aplicar. Para criar ou editar modelos: Admin › Cardápio › Categorias › Modelos de cardápio.
              </p>
            </section>

            <input type="search" style={inputStyle} placeholder="Buscar item ou categoria" aria-label="Buscar no cardápio"
              value={q} onChange={(e) => setQ(e.target.value)} />
            <div style={{ display: 'flex', gap: 8 }}>
              {([[false, 'Todos'], [true, `Indisponíveis (${totalOff})`]] as Array<[boolean, string]>).map(([v, l]) => (
                <button key={l} type="button" onClick={() => setOnlyOff(v)} style={{ border: 'none', borderRadius: RADIUS.pill, minHeight: 40, padding: '0 18px',
                  fontWeight: 600, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', background: onlyOff === v ? C.primary : C.surface, color: onlyOff === v ? '#fff' : C.text }}>{l}</button>
              ))}
            </div>
            <p style={{ fontSize: 12, color: C.textMuted }}>
              Chave da <strong>categoria</strong>: aparece no cardápio digital (o Caixa sempre mostra).
              Chave do <strong>item</strong>: disponível para venda no Caixa e no cardápio digital.
            </p>

            {groups.length === 0 && <Empty>{filtering ? 'Nada encontrado com esse filtro.' : 'Nenhuma categoria cadastrada.'}</Empty>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 420px), 1fr))', gap: 12, alignItems: 'start' }}>
              {groups.map((g) => {
                const expanded = filtering || open.has(g.id);
                return (
                  <section key={g.id} style={{ ...card, padding: 0, overflow: 'hidden' }}>
                    <div role="button" tabIndex={0} aria-expanded={expanded}
                      onClick={() => setOpen((o) => { const n = new Set(o); n.has(g.id) ? n.delete(g.id) : n.add(g.id); return n; })}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLElement).click(); }}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', cursor: 'pointer' }}>
                      <span style={{ color: C.textMuted, fontSize: 12, width: 12 }}>{expanded ? '▾' : '▸'}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 15, color: g.visible ? C.text : C.textMuted }}>{g.name}</div>
                        <div style={{ fontSize: 12, color: C.textMuted, display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                          <span>{g.all.length} {g.all.length === 1 ? 'item' : 'itens'}{g.off ? ` · ${g.off} indisponíve${g.off === 1 ? 'l' : 'is'}` : ''}</span>
                          {g.isCategory && !g.visible && <Chip color={C.danger} bg="#FDECEC">Oculta no digital</Chip>}
                        </div>
                      </div>
                      {g.isCategory && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 11, color: C.textMuted }}>
                          Digital
                          <Switch checked={g.visible} disabled={pending.has(`c:${g.id}`)} label={`Mostrar ${g.name} no cardápio digital`}
                            onChange={(v) => toggleCategory(g.id, v)} />
                        </span>
                      )}
                    </div>
                    {expanded && (
                      <div style={{ borderTop: `1px solid ${C.border}` }}>
                        {g.items.length === 0 && <div style={{ padding: '12px 16px', fontSize: 13, color: C.textMuted }}>Nenhum item.</div>}
                        {g.items.map((i) => (
                          <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 16px 6px 38px', borderBottom: `1px solid ${C.border}` }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 14, fontWeight: 500, color: i.available ? C.text : C.textMuted,
                                textDecoration: i.available ? 'none' : 'line-through' }}>{i.name}</div>
                              <div style={{ fontSize: 12, color: C.textMuted }}>{money(i.price)}</div>
                            </div>
                            <Switch checked={i.available} disabled={pending.has(`i:${i.id}`)} label={`${i.name} disponível`}
                              onChange={(v) => toggleItem(i.id, v)} />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </>
        )}
      </main>

      {confirmTpl && data && (() => {
        const hidden = data.categories.filter((c) => !confirmTpl.visibleCategoryIds.includes(c.id));
        return (
          <Sheet title={`Aplicar "${confirmTpl.name}"?`} onClose={() => !applying && setConfirmTpl(null)}
            footer={
              <div style={{ display: 'flex', gap: 10 }}>
                <Button variant="ghost" full disabled={applying} onClick={() => setConfirmTpl(null)}>Cancelar</Button>
                <Button full disabled={applying} onClick={() => applyTemplate(confirmTpl)}>{applying ? 'Aplicando…' : 'Aplicar'}</Button>
              </div>
            }>
            <p style={{ fontSize: 14 }}>
              {hidden.length === 0
                ? 'Todas as categorias ficarão visíveis no cardápio digital.'
                : `${confirmTpl.visibleCategoryIds.length} categorias ficarão visíveis no cardápio digital e ${hidden.length} ocultas:`}
            </p>
            {hidden.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {hidden.map((c) => <Chip key={c.id} color={C.danger} bg="#FDECEC">{c.name}</Chip>)}
              </div>
            )}
            <p style={{ fontSize: 12, color: C.textMuted }}>O Caixa continua mostrando todas as categorias. A disponibilidade dos itens não muda.</p>
          </Sheet>
        );
      })()}
    </>
  );
}
