import { useState, useEffect, useCallback, Fragment, type CSSProperties, type ReactNode } from 'react';
import { cashApi } from '@/services/api';
import CurrencyInput from '@/components/CurrencyInput';
import { usePaymentMethods } from '@/hooks/usePaymentMethods';
import { useSocketEvent } from '@/hooks/useSocket';
import { WS_EVENTS } from '@/services/socket';

type MovementType = 'WITHDRAWAL'|'REINFORCEMENT';
export type CashMethod = {
  method: string; sales: number; esperado: number; opening: number; withdrawals: number; reinforcements: number;
  /** Só recebimentos online (cardápio digital): não se conta no fechamento. */
  online: boolean;
  entries: Array<{ at: string; amount: number; online: boolean; comanda: number | null; customer: string | null; table: string | null }>;
};
export type CashSummary = {
  session: { id: string; openedAt: string };
  elapsedMinutes: number;
  movements: Array<{ type: MovementType; amount: string | number; notes: string | null; createdAt: string }>;
  methods: CashMethod[];
  totalEsperado: number;
  totalVendas: number;
};

const BRAND = { navy:'#0D1B2A', yellow:'#FFD60A', orange:'#FF6B2B', red:'#E63946', green:'#2DC653' };
const fmtBRL = (v:any) => `R$ ${parseFloat(v||0).toFixed(2).replace('.',',')}`;

function fmtElapsed(min: number) {
  if (min < 60) return `${min}min`;
  return `${Math.floor(min/60)}h${String(min%60).padStart(2,'0')}min`;
}

const navBtnStyle: CSSProperties = {
  display:'inline-flex', alignItems:'center', gap:6, padding:'8px 16px', borderRadius:999,
  border:'2px solid #fff3', background:'transparent', color:'#fff', fontWeight:700, fontSize:13,
  cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap',
};
const dropdownStyle: CSSProperties = {
  position:'absolute', top:'calc(100% + 8px)', right:0, background:'#fff', borderRadius:12,
  boxShadow:'0 8px 30px rgba(0,0,0,.25)', minWidth:280, zIndex:200, overflow:'hidden',
};
const menuItemStyle: CSSProperties = {
  display:'block', width:'100%', textAlign:'left', padding:'12px 16px', background:'none', border:'none',
  cursor:'pointer', fontSize:14, fontWeight:600, color:BRAND.navy, fontFamily:'inherit', borderBottom:'1px solid #f5f5f5',
};
const fieldWrap: CSSProperties = { marginBottom:16 };
const labelStyle: CSSProperties = { display:'block', fontSize:12, fontWeight:700, color:'#666', textTransform:'uppercase', letterSpacing:.5, marginBottom:6 };
const inputStyle: CSSProperties = { width:'100%', boxSizing:'border-box', border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px', fontSize:14, fontFamily:'inherit', outline:'none' };
const errStyle: CSSProperties = { color:BRAND.red, fontSize:13, fontWeight:700, marginBottom:12 };
const primaryBtnStyle: CSSProperties = { width:'100%', background:`linear-gradient(135deg,${BRAND.orange},${BRAND.red})`, color:'#fff', border:'none', borderRadius:999, padding:'12px 20px', fontWeight:800, fontSize:14, cursor:'pointer' };
const ghostBtnStyle: CSSProperties = { background:'transparent', border:`2px solid ${BRAND.navy}`, color:BRAND.navy, borderRadius:999, padding:'12px 20px', fontWeight:800, fontSize:14, cursor:'pointer' };

function Modal({ title, onClose, children, width=420 }:any) {
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.8)', display:'flex', alignItems:'flex-start', justifyContent:'center', zIndex:300, overflowY:'auto', padding:'24px 16px' }}
      onClick={e=>{ if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:width, maxHeight:'90vh', overflowY:'auto', boxShadow:'0 12px 40px rgba(0,0,0,.4)', margin:'auto 0' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'16px 20px', borderBottom:'1px solid #eee' }}>
          <div style={{ fontWeight:900, fontSize:16, color:BRAND.navy }}>{title}</div>
          <button onClick={onClose} style={{ background:'none', border:'none', fontSize:20, cursor:'pointer', color:BRAND.navy }}>✕</button>
        </div>
        <div style={{ padding:20 }}>{children}</div>
      </div>
    </div>
  );
}

const fmtDateTime = (v: string) =>
  new Date(v).toLocaleString('pt-BR', { timeZone:'America/Sao_Paulo', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });

const linkStyle: CSSProperties = { background:'none', border:'none', padding:0, color:'#1e88e5', fontWeight:700, fontSize:12, cursor:'pointer', fontFamily:'inherit' };
const cell: CSSProperties = { padding:'8px 4px', textAlign:'right', whiteSpace:'nowrap' };

/** Em caixa sugerido: o dinheiro é contado (vazio); as demais formas já vêm com o esperado. */
const countValue = (m: CashMethod, counts: Record<string,string>) =>
  counts[m.method] ?? (m.method === 'CASH' ? '' : m.esperado.toFixed(2));

/**
 * Valores do caixa por forma de pagamento. Com `counts` é a tela de fechamento (Esperado / Em caixa / Saldo);
 * sem, é o resumo parcial. "Ver" abre os lançamentos que compõem cada linha.
 */
function CashTable({ summary, counts, onChange, onInclude }: {
  summary: CashSummary;
  counts?: Record<string,string>;
  onChange?: (method:string, value:string) => void;
  onInclude: (type: MovementType) => void;
}) {
  const { labelOf } = usePaymentMethods();
  const [open, setOpen]     = useState<string | null>(null);
  const [others, setOthers] = useState(true);
  const closing = !!counts;
  const columns = closing ? 4 : 2;
  const toggle = (key: string) => setOpen((o) => (o === key ? null : key));

  const { methods, movements } = summary;
  const cash = methods.find((m) => m.method === 'CASH');
  const rest = methods.filter((m) => m.method !== 'CASH');
  const emCaixaOf = (m: CashMethod) => (m.online ? m.esperado : parseFloat(countValue(m, counts ?? {})) || 0);
  const totalEmCaixa = methods.reduce((s, m) => s + emCaixaOf(m), 0);
  const balanceColor = (v: number) => (Math.abs(v) < 0.01 ? BRAND.green : BRAND.red);

  const detail = (rows: ReactNode, empty: boolean) => (
    <tr>
      <td colSpan={columns} style={{ padding:'0 4px 8px 16px' }}>
        <div style={{ maxHeight:180, overflowY:'auto', background:'#f8f9fa', borderRadius:8, padding:'6px 10px', fontSize:12 }}>
          {empty ? <span style={{ color:'#aaa' }}>Nenhum lançamento</span> : rows}
        </div>
      </td>
    </tr>
  );
  const line = (key: number, left: string, right: string) => (
    <div key={key} style={{ display:'flex', justifyContent:'space-between', gap:10, padding:'3px 0', borderBottom:'1px solid #eee' }}>
      <span style={{ color:'#555' }}>{left}</span><span style={{ fontWeight:700 }}>{right}</span>
    </div>
  );
  const sales = (m: CashMethod) => detail(
    m.entries.map((e, i) => line(i,
      [fmtDateTime(e.at), e.comanda ? `#${e.comanda}` : '', e.table, e.customer, e.online ? 'online' : ''].filter(Boolean).join(' · '),
      fmtBRL(e.amount))),
    m.entries.length === 0,
  );
  const moves = (type: MovementType) => {
    const list = movements.filter((x) => x.type === type);
    return detail(list.map((x, i) => line(i, [fmtDateTime(x.createdAt), x.notes].filter(Boolean).join(' · '), fmtBRL(x.amount))), !list.length);
  };

  const methodRow = (m: CashMethod) => {
    const emCaixa = emCaixaOf(m);
    const saldo = emCaixa - m.esperado;
    return (
      <tr style={{ borderTop:'1px solid #eee' }}>
        <td style={{ padding:'8px 4px', fontWeight:700, color:BRAND.navy }}>
          {labelOf(m.method)}
          {m.online && <div style={{ fontSize:11, color:'#635BFF', fontWeight:700 }}>pago online, já confirmado</div>}
        </td>
        <td style={cell}>
          {fmtBRL(m.esperado)}
          {!closing && m.method !== 'CASH' && <> <button style={linkStyle} onClick={()=>toggle(m.method)}>Ver</button></>}
        </td>
        {closing && (
          <>
            <td style={cell}>
              {m.online
                ? <span style={{ fontWeight:700, color:'#888' }}>{fmtBRL(m.esperado)}</span>
                : <CurrencyInput value={countValue(m, counts!)} onChange={v=>onChange!(m.method, v)} placeholder="0,00"
                    style={{ width:90, textAlign:'right', border:`1.5px solid ${BRAND.navy}`, borderRadius:6, padding:'4px 6px', fontSize:13, fontWeight:700, outline:'none' }} />}
            </td>
            <td style={{ ...cell, fontWeight:700, color:balanceColor(saldo) }}>
              {Math.abs(saldo) < 0.01 ? '✔' : fmtBRL(saldo)}
              {m.method !== 'CASH' && <> <button style={linkStyle} onClick={()=>toggle(m.method)}>Ver</button></>}
            </td>
          </>
        )}
      </tr>
    );
  };

  const cashLine = (label: string, value: number, color: string, key?: string, type?: MovementType) => {
    const links = key && (
      <span style={{ marginLeft:8 }}>
        <button style={linkStyle} onClick={()=>toggle(key)}>Ver</button>
        {type && <> - <button style={linkStyle} onClick={()=>onInclude(type)}>Incluir</button></>}
      </span>
    );
    // No fechamento os links vão nas colunas livres; no resumo parcial, ao lado do nome
    return (
      <tr style={{ fontSize:12 }}>
        <td style={{ padding:'2px 4px 2px 16px', color:'#777' }}>{label}{!closing && links}</td>
        <td style={{ ...cell, padding:'2px 4px', color, fontWeight:700 }}>{fmtBRL(value)}</td>
        {closing && <td colSpan={2} style={{ padding:'2px 4px' }}>{links}</td>}
      </tr>
    );
  };

  return (
    <div style={{ overflowX:'auto' }}>
      <table style={{ width:'100%', borderCollapse:'collapse', fontSize:13, minWidth: closing ? 440 : 0 }}>
        <thead>
          <tr style={{ textAlign:'left', color:'#888', fontSize:11, textTransform:'uppercase' }}>
            <th style={{ padding:'6px 4px' }}>Forma Pgto.</th>
            <th style={cell}>{closing ? 'Esperado' : 'Valor'}</th>
            {closing && <><th style={cell}>Em Caixa</th><th style={cell}>Saldo</th></>}
          </tr>
        </thead>
        <tbody>
          {cash && (
            <>
              {methodRow(cash)}
              {cashLine('Abertura de caixa(+)', cash.opening, BRAND.green)}
              {cashLine('Vendas(+)', cash.sales, BRAND.green, 'CASH')}
              {open === 'CASH' && sales(cash)}
              {cashLine('Retiradas(-)', cash.withdrawals, BRAND.red, 'WITHDRAWAL', 'WITHDRAWAL')}
              {open === 'WITHDRAWAL' && moves('WITHDRAWAL')}
              {cashLine('Reforços(+)', cash.reinforcements, BRAND.green, 'REINFORCEMENT', 'REINFORCEMENT')}
              {open === 'REINFORCEMENT' && moves('REINFORCEMENT')}
            </>
          )}
          {rest.length > 0 && (
            <tr>
              <td colSpan={columns} style={{ padding:'12px 4px 4px' }}>
                <button style={{ ...linkStyle, color:BRAND.navy }} onClick={()=>setOthers(o=>!o)}>
                  {others ? '▼' : '▶'} Ver outras formas de pagamento
                </button>
              </td>
            </tr>
          )}
          {others && rest.map((m) => (
            <Fragment key={m.method}>
              {methodRow(m)}
              {open === m.method && sales(m)}
            </Fragment>
          ))}
          <tr style={{ borderTop:`2px solid ${BRAND.navy}`, fontWeight:900 }}>
            <td style={{ padding:'8px 4px' }}>TOTAL</td>
            <td style={cell}>{fmtBRL(summary.totalEsperado)}</td>
            {closing && (
              <>
                <td style={cell}>{fmtBRL(totalEmCaixa)}</td>
                <td style={{ ...cell, color:balanceColor(totalEmCaixa - summary.totalEsperado) }}>{fmtBRL(totalEmCaixa - summary.totalEsperado)}</td>
              </>
            )}
          </tr>
        </tbody>
      </table>
      <div style={{ display:'flex', justifyContent:'space-between', marginTop:8, padding:'8px 10px', background:`${BRAND.navy}0d`, borderRadius:8, fontSize:13, fontWeight:800, color:BRAND.navy }}>
        <span>Total vendido (todas as formas)</span>
        <span>{fmtBRL(summary.totalVendas)}</span>
      </div>
    </div>
  );
}

export default function CashRegisterMenu({ onSummary }: { onSummary?: (s: CashSummary | null) => void }) {
  const [summary, setSummary] = useState<CashSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const [showOpen, setShowOpen]   = useState(false);
  const [openAmount, setOpenAmount] = useState('');
  const [openNotes, setOpenNotes] = useState('');
  const [opening, setOpening]     = useState(false);
  const [openError, setOpenError] = useState('');

  const [movementType, setMovementType]     = useState<'WITHDRAWAL'|'REINFORCEMENT'|null>(null);
  const [movementAmount, setMovementAmount] = useState('');
  const [movementNotes, setMovementNotes]   = useState('');
  const [savingMovement, setSavingMovement] = useState(false);
  const [movementError, setMovementError]   = useState('');

  const [showResumo, setShowResumo] = useState(false);

  const [showClose, setShowClose]         = useState(false);
  const [closingCounts, setClosingCounts] = useState<Record<string,string>>({});
  const [closingNotes, setClosingNotes]   = useState('');
  const [closing, setClosing]             = useState(false);
  const [closeError, setCloseError]       = useState('');

  const load = useCallback(async () => {
    try {
      // Sem caixa aberto a resposta vem vazia
      const s = ((await cashApi.current()) || null) as unknown as CashSummary | null;
      setSummary(s);
      onSummary?.(s);
    } catch { /* erro de rede: mantém o que já estava na tela */ }
    finally { setLoading(false); }
  }, [onSummary]);

  // Venda fechada ou alterada em qualquer terminal atualiza os valores na hora
  useSocketEvent(WS_EVENTS.COMANDA_CLOSED,  () => load());
  useSocketEvent(WS_EVENTS.COMANDA_UPDATED, () => load());

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const session = summary?.session;

  async function handleOpen() {
    setOpening(true); setOpenError('');
    try {
      await cashApi.open({ openingAmount: parseFloat(openAmount) || 0, notes: openNotes || undefined });
      setShowOpen(false); setOpenAmount(''); setOpenNotes('');
      await load();
    } catch(e:any) { setOpenError(e.message); }
    finally { setOpening(false); }
  }

  function openMovement(type: 'WITHDRAWAL'|'REINFORCEMENT') {
    setMenuOpen(false);
    setMovementType(type); setMovementAmount(''); setMovementNotes(''); setMovementError('');
  }

  async function handleMovement() {
    if (!session || !movementType) return;
    const amount = parseFloat(movementAmount);
    if (!amount || amount <= 0) { setMovementError('Informe um valor válido.'); return; }
    setSavingMovement(true); setMovementError('');
    try {
      await cashApi.addMovement(session.id, { type: movementType, amount, notes: movementNotes || undefined });
      setMovementType(null);
      await load();
    } catch(e:any) { setMovementError(e.message); }
    finally { setSavingMovement(false); }
  }

  function openCloseModal() {
    setMenuOpen(false);
    setClosingCounts({});
    load();
    setClosingNotes('');
    setCloseError('');
    setShowClose(true);
  }

  async function handleClose() {
    if (!session) return;
    setClosing(true); setCloseError('');
    try {
      const counts: Record<string, number> = {};
      for (const m of summary?.methods ?? []) {
        if (!m.online) counts[m.method] = parseFloat(countValue(m, closingCounts)) || 0;
      }
      await cashApi.close(session.id, { closingCounts: counts, notes: closingNotes || undefined });
      setShowClose(false);
      await load();
    } catch(e:any) { setCloseError(e.message); }
    finally { setClosing(false); }
  }

  if (loading) return null;

  // ── Sem caixa aberto ──────────────────────────────────────────────────────
  if (!summary || !session) {
    return (
      <>
        <button onClick={()=>setShowOpen(true)} style={navBtnStyle}>🧾 Abrir Caixa</button>
        {showOpen && (
          <Modal title="Abertura de Frente de Caixa" onClose={()=>setShowOpen(false)}>
            <div style={fieldWrap}>
              <label style={labelStyle}>Valor em dinheiro (R$)</label>
              <CurrencyInput value={openAmount} onChange={setOpenAmount} autoFocus placeholder="0,00" style={inputStyle} />
            </div>
            <div style={fieldWrap}>
              <label style={labelStyle}>Observações <span style={{ fontWeight:400, textTransform:'none', opacity:.6 }}>(opcional)</span></label>
              <textarea value={openNotes} onChange={e=>setOpenNotes(e.target.value)} rows={3} style={{ ...inputStyle, resize:'none' }} />
            </div>
            {openError && <p style={errStyle}>{openError}</p>}
            <button onClick={handleOpen} disabled={opening} style={{ ...primaryBtnStyle, opacity: opening ? .6 : 1 }}>
              {opening ? 'Abrindo…' : '✓ Abrir Caixa'}
            </button>
          </Modal>
        )}
      </>
    );
  }

  // ── Caixa aberto ──────────────────────────────────────────────────────────
  const cashMethod = summary.methods.find((m) => m.method === 'CASH');

  return (
    <div style={{ position:'relative' }}>
      <button onClick={()=>setMenuOpen(o=>!o)} style={navBtnStyle}>
        <span style={{ width:8, height:8, borderRadius:'50%', background:BRAND.green, boxShadow:`0 0 6px ${BRAND.green}`, display:'inline-block' }} />
        🧾 CAIXA — BODOGAMI
      </button>

      {menuOpen && (
        <>
          <div style={{ position:'fixed', inset:0, zIndex:150 }} onClick={()=>setMenuOpen(false)} />
          <div style={dropdownStyle}>
            <div style={{ padding:'12px 16px', borderBottom:'1px solid #eee' }}>
              <div style={{ fontSize:13, color:'#666' }}>Aberto há {fmtElapsed(summary.elapsedMinutes)}</div>
              <div style={{ fontWeight:800, color:BRAND.navy, fontSize:14, marginTop:2 }}>
                Valor em dinheiro: {fmtBRL(cashMethod?.esperado ?? 0)}
              </div>
            </div>
            <button style={menuItemStyle} onClick={()=>openMovement('WITHDRAWAL')}>⊖ Retirada de frente de caixa</button>
            <button style={menuItemStyle} onClick={()=>openMovement('REINFORCEMENT')}>⊕ Reforço de frente de caixa</button>
            <button style={menuItemStyle} onClick={()=>{ setMenuOpen(false); setShowResumo(true); }}>▤ Resumo parcial</button>
            <button style={{ ...menuItemStyle, color:BRAND.red, borderBottom:'none' }} onClick={openCloseModal}>✕ Fechar frente de caixa</button>
          </div>
        </>
      )}

      {showResumo && (
        <Modal title="Resumo Parcial de Frente de Caixa" onClose={()=>setShowResumo(false)} width={520}>
          <CashTable summary={summary} onInclude={openMovement} />
        </Modal>
      )}

      {showClose && (
        <Modal title="Fechamento de Frente de Caixa - BODOGAMI" onClose={()=>setShowClose(false)} width={600}>
          <div style={{ fontSize:12, color:'#888', marginBottom:16 }}>
            Abertura: {new Date(session.openedAt).toLocaleString('pt-BR', { timeZone:'America/Sao_Paulo' })}
          </div>
          <CashTable summary={summary} counts={closingCounts} onInclude={openMovement}
            onChange={(m,v)=>setClosingCounts(p=>({ ...p, [m]:v }))} />
          <div style={{ marginTop:16 }}>
            <label style={labelStyle}>Obs. Fechamento</label>
            <textarea value={closingNotes} onChange={e=>setClosingNotes(e.target.value)} rows={3} style={{ ...inputStyle, resize:'none' }} />
          </div>
          {closeError && <p style={errStyle}>{closeError}</p>}
          <div style={{ display:'flex', gap:12, marginTop:16, justifyContent:'flex-end' }}>
            <button onClick={()=>setShowClose(false)} style={ghostBtnStyle}>Cancelar</button>
            <button onClick={handleClose} disabled={closing} style={{ ...primaryBtnStyle, width:'auto', opacity: closing ? .6 : 1 }}>
              {closing ? 'Fechando…' : 'Fechar Frente de Caixa'}
            </button>
          </div>
        </Modal>
      )}

      {movementType && (
        <Modal title={movementType === 'WITHDRAWAL' ? 'Retirada de Frente de Caixa' : 'Reforço de Frente de Caixa'} onClose={()=>setMovementType(null)}>
          <div style={fieldWrap}>
            <label style={labelStyle}>Valor (R$)</label>
            <CurrencyInput value={movementAmount} onChange={setMovementAmount} autoFocus placeholder="0,00" style={inputStyle} />
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Observações <span style={{ fontWeight:400, textTransform:'none', opacity:.6 }}>(opcional)</span></label>
            <textarea value={movementNotes} onChange={e=>setMovementNotes(e.target.value)} rows={3} style={{ ...inputStyle, resize:'none' }} />
          </div>
          {movementError && <p style={errStyle}>{movementError}</p>}
          <button onClick={handleMovement} disabled={savingMovement} style={{ ...primaryBtnStyle, opacity: savingMovement ? .6 : 1 }}>
            {savingMovement ? 'Salvando…' : '✓ Confirmar'}
          </button>
        </Modal>
      )}
    </div>
  );
}
