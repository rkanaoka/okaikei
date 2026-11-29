import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { comandasApi, tablesApi } from '@/services/api';

// Abrir mesa / nova comanda direto da tela principal do frente de caixa (sem passar pelo Garçom).
// Passo 1: escolher a mesa · Passo 2: nome do cliente (opcional) → abre a comanda no Caixa
// já com o "Adicionar itens" aberto (/caixa/:id?adicionar=1).

const BRAND = { navy:'#0D1B2A', yellow:'#FFD60A', orange:'#FF6B2B', red:'#E63946', cream:'#FFF8F0', green:'#2DC653' };
const fmtBRL = (v: any) => `R$ ${parseFloat(v || 0).toFixed(2).replace('.', ',')}`;

// Mesmo agrupamento da tela do Garçom
function tableGroup(label: string) {
  if (label.startsWith('Mesa Externa')) return 'Mesa Externa';
  if (label.startsWith('Mesa')) return 'Mesas';
  if (label.startsWith('Balcão')) return 'Balcão';
  return 'Outros';
}
const TABLE_GROUPS = ['Mesas', 'Balcão', 'Mesa Externa', 'Outros'];

function naturalCompare(a: string, b: string) {
  return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
}

interface Props {
  onClose: () => void;
}

export default function NewComandaModal({ onClose }: Props) {
  const navigate = useNavigate();
  const [tables, setTables] = useState<any[]>([]);
  // Comandas abertas (busca própria: o Painel pode estar no filtro "Fechadas")
  const [activeComandas, setActiveComandas] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [table, setTable] = useState<any | null>(null);
  const [customer, setCustomer] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([tablesApi.list(), comandasApi.list()])
      .then(([t, c]: any[]) => {
        setTables([...t].sort((a: any, b: any) => naturalCompare(a.label, b.label)));
        setActiveComandas(c.filter((x: any) => x.status !== 'CLOSED' && x.status !== 'CANCELLED'));
      })
      .catch((e: any) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || opening) return;
      if (table) setTable(null); else onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [table, opening, onClose]);

  useEffect(() => { if (table) nameRef.current?.focus(); }, [table]);

  const openByTable = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const c of activeComandas) {
      const id = c.tableId ?? c.table?.id;
      if (!id) continue;
      if (!m.has(id)) m.set(id, []);
      m.get(id)!.push(c);
    }
    return m;
  }, [activeComandas]);

  const term = filter.trim().toLowerCase();
  const filtered = tables.filter((t) => t.label.toLowerCase().includes(term));

  async function open() {
    if (!table) return;
    setOpening(true); setError('');
    try {
      const comanda: any = await comandasApi.open({ tableId: table.id, customerName: customer.trim() || undefined });
      navigate(`/caixa/${comanda.id}?adicionar=1`);
    } catch (e: any) {
      setError(e.message);
      setOpening(false);
    }
  }

  const existing = table ? openByTable.get(table.id) ?? [] : [];

  return (
    <div role="dialog" aria-modal="true" aria-label="Nova comanda"
      onClick={(e) => { if (e.target === e.currentTarget && !opening) onClose(); }}
      style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.7)', zIndex:300, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
      {/* Tamanho fixo: a janela não "pula" ao filtrar ou trocar de passo */}
      <div style={{ background:BRAND.cream, borderRadius:20, border:`3px solid ${BRAND.navy}`, boxShadow:`6px 6px 0 ${BRAND.yellow}`,
        width:'100%', maxWidth:560, height:'min(640px, 88vh)', display:'flex', flexDirection:'column', overflow:'hidden' }}>

        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'18px 20px 12px', borderBottom:'2px solid #e9e1d8' }}>
          {table && (
            <button onClick={() => setTable(null)} disabled={opening} aria-label="Voltar para a escolha da mesa"
              style={{ background:'none', border:'none', fontSize:20, cursor:'pointer', color:BRAND.navy, padding:'0 4px' }}>←</button>
          )}
          <div style={{ flex:1 }}>
            <div style={{ fontSize:19, fontWeight:900, color:BRAND.navy }}>{table ? `Nova comanda · ${table.label}` : 'Nova comanda'}</div>
            <div style={{ fontSize:12, color:'#888', marginTop:2 }}>{table ? 'Passo 2 de 2 — cliente' : 'Passo 1 de 2 — escolha a mesa ou balcão'}</div>
          </div>
          <button onClick={onClose} disabled={opening} aria-label="Fechar" style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:BRAND.navy }}>✕</button>
        </div>

        {!table ? (
          <>
            <div style={{ padding:'14px 20px 8px' }}>
              <input value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus placeholder="Buscar… (ex: 23, balcão, externa)"
                onKeyDown={(e) => { if (e.key === 'Enter' && filtered.length === 1) setTable(filtered[0]); }}
                style={{ width:'100%', boxSizing:'border-box', border:`2px solid ${BRAND.navy}`, borderRadius:12, padding:'11px 14px', fontSize:15, background:'#fff', outline:'none', fontFamily:'inherit' }} />
              <div style={{ display:'flex', gap:14, fontSize:11, color:'#777', marginTop:8 }}>
                <span><span style={{ display:'inline-block', width:10, height:10, borderRadius:3, background:'#fff', border:`2px solid ${BRAND.navy}`, verticalAlign:'middle', marginRight:4 }} />Livre</span>
                <span><span style={{ display:'inline-block', width:10, height:10, borderRadius:3, background:BRAND.navy, verticalAlign:'middle', marginRight:4 }} />Com comanda aberta</span>
              </div>
            </div>
            <div style={{ flex:1, minHeight:0, overflowY:'auto', padding:'6px 20px 20px' }}>
              {loading && <p style={{ color:'#999', fontSize:14 }}>Carregando mesas…</p>}
              {TABLE_GROUPS.map((group) => {
                const list = filtered.filter((t) => tableGroup(t.label) === group);
                if (!list.length) return null;
                return (
                  <div key={group} style={{ marginBottom:16 }}>
                    <div style={{ fontSize:12, fontWeight:800, color:BRAND.navy, textTransform:'uppercase', letterSpacing:1, marginBottom:8 }}>{group}</div>
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(96px, 1fr))', gap:8 }}>
                      {list.map((t) => {
                        const open = openByTable.get(t.id)?.length ?? 0;
                        const busy = open > 0 || t.status === 'OCCUPIED';
                        return (
                          <button key={t.id} onClick={() => setTable(t)} style={{
                            position:'relative', borderRadius:12, border:`2px solid ${BRAND.navy}`, cursor:'pointer', padding:'12px 4px',
                            fontWeight:800, fontSize:13, fontFamily:'inherit', background: busy ? BRAND.navy : '#fff', color: busy ? BRAND.yellow : BRAND.navy,
                          }}>
                            {t.label}
                            {open > 0 && (
                              <span title={`${open} comanda(s) aberta(s)`} style={{ position:'absolute', top:-7, right:-7, minWidth:20, height:20, borderRadius:10,
                                background:BRAND.orange, color:'#fff', fontSize:11, fontWeight:900, display:'flex', alignItems:'center', justifyContent:'center', padding:'0 5px' }}>{open}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {!loading && !filtered.length && <p style={{ color:BRAND.navy, fontSize:14, textAlign:'center', padding:'16px 0' }}>Nenhuma mesa encontrada</p>}
            </div>
          </>
        ) : (
          <div style={{ flex:1, minHeight:0, overflowY:'auto', padding:'18px 20px 20px', display:'flex', flexDirection:'column' }}>
            <label htmlFor="nova-comanda-cliente" style={{ fontSize:12, fontWeight:800, color:BRAND.navy, textTransform:'uppercase', letterSpacing:1, marginBottom:8 }}>
              Nome do cliente <span style={{ fontWeight:400, textTransform:'none', opacity:.6 }}>(opcional)</span>
            </label>
            <input id="nova-comanda-cliente" ref={nameRef} value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={100}
              placeholder="Ex: João, grupo da reunião…" onKeyDown={(e) => { if (e.key === 'Enter') open(); }}
              style={{ width:'100%', boxSizing:'border-box', border:`2px solid ${BRAND.navy}`, borderRadius:12, padding:'12px 14px', fontSize:16, background:'#fff', outline:'none', fontFamily:'inherit' }} />

            {existing.length > 0 && (
              <div style={{ marginTop:18 }}>
                <div style={{ fontSize:12, fontWeight:800, color:'#888', textTransform:'uppercase', letterSpacing:1, marginBottom:8 }}>
                  Já abertas nesta mesa — toque para continuar uma delas
                </div>
                <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                  {existing.map((c) => (
                    <button key={c.id} onClick={() => navigate(`/caixa/${c.id}`)} style={{ textAlign:'left', borderRadius:12, border:'2px solid #e0d8d0', background:'#fff',
                      padding:'10px 14px', cursor:'pointer', fontFamily:'inherit', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                      <span style={{ fontWeight:800, color:BRAND.navy }}>{c.customerName || 'Sem nome'}</span>
                      <span style={{ fontSize:13, color:'#888' }}>{c.items?.length ?? 0} item(s) · {fmtBRL(c.subtotal)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div style={{ flex:1 }} />
            {error && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, margin:'12px 0 0' }}>{error}</p>}
            <button onClick={open} disabled={opening} style={{
              marginTop:16, width:'100%', border:'none', borderRadius:999, padding:'15px 0', fontSize:16, fontWeight:900, cursor: opening ? 'wait' : 'pointer',
              background:`linear-gradient(135deg,${BRAND.orange},${BRAND.red})`, color:'#fff', fontFamily:'inherit', opacity: opening ? .6 : 1,
            }}>
              {opening ? 'Abrindo…' : `✓ Abrir comanda e adicionar itens`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
