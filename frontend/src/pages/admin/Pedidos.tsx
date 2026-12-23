import { useState, useEffect, useMemo, Fragment, useRef } from 'react';
import { comandasApi, digitalPaymentApi, UnfinishedOnlineOrder } from '@/services/api';
import { usePaymentMethods } from '@/hooks/usePaymentMethods';
import FiscalOrderActions from '@/components/FiscalOrderActions';
import SaleDetailModal from '@/components/SaleDetailModal';
import {
  BRAND, fmtBRL, fmtDate, getSubtotal, getTotal, getSurcharge, getDiscount, hasNoItems,
  Card, PageHeader, TableHead, Btn,
  toSPDateStr, inDateRange, DateRangeFilter, getShiftLabel, peekAdminFocus, clearAdminFocus,
} from './shared';

const SITUATION: Record<string, { label: string; color: string }> = {
  CLOSED:      { label: 'Fechada',               color: BRAND.green },
  OPEN:        { label: 'Aberta',                color: '#2563eb' },
  PREPARING:   { label: 'Em andamento',          color: BRAND.orange },
  CANCELLED:   { label: 'Cancelada',             color: BRAND.red },
  PENDING:     { label: 'Aguardando pagamento',  color: '#b7791f' },
  FAILED:      { label: 'Recusado / erro',       color: BRAND.red },
  ERROR:       { label: 'Pago, mas sem pedido',  color: BRAND.red },
  UNCONFIRMED: { label: 'Sem confirmação',       color: '#b7791f' },
  CANCELED:    { label: 'Cancelado',             color: '#888' },
  EXPIRED:     { label: 'Expirado',              color: '#888' },
};
const isOpenComanda = (c: any) => c.status === 'OPEN' || c.status === 'PREPARING';
const paidOf = (c: any) => (c.payments ?? []).reduce((s: number, p: any) => s + parseFloat(p.amount), 0);
/** Valor do pedido: fechada = o que foi pago; em aberto = o que a comanda soma hoje; cancelada = nada. */
const valueOf = (c: any) => c.status === 'CLOSED' ? getTotal(c) : hasNoItems(c) || !isOpenComanda(c) ? 0 : Number(c.total);
/** Só dinheiro confirmado: fechadas + o já pago online em comandas ainda abertas. */
const confirmedOf = (c: any) => c.status === 'CLOSED' ? getTotal(c) : hasNoItems(c) || !isOpenComanda(c) ? 0 : paidOf(c);
const pendingOf = (c: any) => isOpenComanda(c) ? Math.max(0, valueOf(c) - paidOf(c)) : 0;
/** Data do pedido: fechada = fechamento (venda); demais = abertura. */
const dateOf = (c: any): string => (c.status === 'CLOSED' && c.closedAt) || c.openedAt;

function Situation({ status, note }: { status: string; note?: string | null }) {
  const s = SITUATION[status] ?? { label: status, color: '#888' };
  return (
    <>
      <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:999, whiteSpace:'nowrap', background:`${s.color}18`, color:s.color }}>{s.label}</span>
      {note && <div style={{ fontSize:11, color:'#888', marginTop:4, maxWidth:220 }}>{note}</div>}
    </>
  );
}

const itemCell: React.CSSProperties = { padding:'8px 14px' };
const ignored: React.CSSProperties = { color:'#bbb', textDecoration:'line-through' };

export default function Pedidos() {
  const { labelOf, colorOf } = usePaymentMethods();
  const [loading, setLoading]     = useState(true);
  const [comandas, setComandas]   = useState<any[]>([]);
  // Vindo de outra página (ex.: Notas fiscais → "Abrir em Pedidos"): abre no dia e na comanda pedidos
  const focus = useRef(peekAdminFocus('rel-pedidos'));
  const [expandedId, setExpanded] = useState<string | null>(() => peekAdminFocus('rel-pedidos')?.comandaId ?? null);

  const [dateFrom, setDateFrom] = useState(() => peekAdminFocus('rel-pedidos')?.date ?? toSPDateStr(new Date()));
  const [dateTo, setDateTo]     = useState(() => peekAdminFocus('rel-pedidos')?.date ?? toSPDateStr(new Date()));

  useEffect(() => { clearAdminFocus(); }, []);

  useEffect(() => {
    if (loading || !focus.current?.comandaId) return;
    document.getElementById(`comanda-${focus.current.comandaId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    focus.current = null;
  }, [loading]);

  const [detailId, setDetailId]   = useState<string | null>(null);
  const [online, setOnline]       = useState<UnfinishedOnlineOrder[]>([]);
  const [error, setError]         = useState('');
  const [reload, setReload]       = useState(0);

  useEffect(() => {
    let alive = true;
    setError('');
    Promise.all([
      comandasApi.list()
        .then((all:any) => { if (alive) setComandas(all as any[]); })
        .catch(() => { if (alive) setError('Não foi possível carregar as comandas.'); }),
      digitalPaymentApi.unfinished(dateFrom, dateTo)
        .then((rows) => { if (alive) setOnline(rows); })
        .catch(() => { if (alive) { setOnline([]); setError('Não foi possível carregar os pedidos online não concluídos.'); } }),
    ]).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [dateFrom, dateTo, reload]);

  // Comanda fechada entra pela data do fechamento (quando o pagamento aconteceu); as demais, pela abertura.
  const filtered = useMemo(() => comandas.filter((c:any) => inDateRange(dateOf(c), dateFrom, dateTo)),
    [comandas, dateFrom, dateTo]);
  // Comandas e pedidos online não concluídos numa lista só, do mais recente ao mais antigo
  const rows = useMemo(() => [
    ...filtered.map((c:any) => ({ date: dateOf(c), c, o: null as UnfinishedOnlineOrder | null })),
    ...online.filter((o) => inDateRange(o.createdAt, dateFrom, dateTo)).map((o) => ({ date: o.createdAt, c: null as any, o })),
  ].sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()), [filtered, online, dateFrom, dateTo]);

  const totalFaturamento = filtered.reduce((s,c) => s + confirmedOf(c), 0);
  const totalEmAberto    = filtered.reduce((s,c) => s + pendingOf(c), 0);
  const paidCount        = filtered.filter((c) => confirmedOf(c) > 0).length;
  const closedCount      = filtered.filter((c) => c.status === 'CLOSED').length;
  const openCount        = filtered.filter(isOpenComanda).length;
  const notCounted       = rows.length - closedCount - openCount;

  const metric = (label: string, value: string | number, color: string, hint: string) => (
    <Card>
      <div style={{ fontSize:11, color:'#999', fontWeight:700, textTransform:'uppercase' }}>{label}</div>
      <div style={{ fontSize:24, fontWeight:900, color, marginTop:6 }}>{value}</div>
      <div style={{ fontSize:11, color:'#aaa', marginTop:4 }}>{hint}</div>
    </Card>
  );

  return (
    <div>
      <PageHeader title="Pedidos" subtitle="Comandas fechadas, em andamento e pedidos não concluídos"
        action={<Btn variant="ghost" small onClick={() => setReload((n) => n + 1)}>↻ Atualizar</Btn>} />

      <Card style={{ marginBottom:20 }}>
        <DateRangeFilter from={dateFrom} to={dateTo} onFrom={setDateFrom} onTo={setDateTo} />
      </Card>

      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(180px, 1fr))', gap:16, marginBottom:24 }}>
        {metric('Pedidos no Período', closedCount + openCount, BRAND.navy,
          `${closedCount} fechado(s) · ${openCount} em aberto · ${notCounted} fora da soma`)}
        {metric('Faturamento', fmtBRL(totalFaturamento), BRAND.green, 'Somente pagamentos confirmados')}
        {metric('Em Aberto', fmtBRL(totalEmAberto), '#2563eb', 'A receber, sem a taxa ainda não lançada')}
        {metric('Ticket Médio', fmtBRL(paidCount ? totalFaturamento/paidCount : 0), BRAND.orange, 'Por pedido com pagamento')}
      </div>
      {error && <p style={{ color:BRAND.red, fontSize:13 }}>{error}</p>}

      {loading ? <p style={{ color:'#aaa', fontSize:13 }}>Carregando...</p> : (
        <Card style={{ padding:0 }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:13 }}>
            <TableHead cols={['Data/Hora','Comanda','Mesa','Situação','Pagamento','Garçom','Turno','Subtotal','Taxa/Acréscimo','Desconto','Total']} />
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={11} style={{ padding:'40px', textAlign:'center', color:'#ccc' }}>
                  Nenhum pedido no período selecionado
                </td></tr>
              )}
              {rows.map(({ c, o }) => {
                if (o) return <OnlineRow key={o.id} o={o} isOpen={expandedId === o.id} onToggle={() => setExpanded(expandedId === o.id ? null : o.id)} />;
                const isOpen    = expandedId === c.id;
                const subtotal  = getSubtotal(c);
                const surcharge = getSurcharge(c);
                const discount  = getDiscount(c);
                const total     = valueOf(c);
                const pending   = pendingOf(c);
                const saleDate  = dateOf(c);
                const cancelled = c.status === 'CANCELLED';
                return (
                  <Fragment key={c.id}>
                    <tr
                      id={`comanda-${c.id}`}
                      onClick={() => setExpanded(isOpen ? null : c.id)}
                      style={{ borderBottom: isOpen ? 'none' : '1px solid #f0f0f0', cursor:'pointer', background: isOpen ? '#FF6B2B08' : 'transparent' }}>
                      <td style={{ padding:'10px 16px', color:'#888' }}>{fmtDate(saleDate)}</td>
                      <td style={{ padding:'10px 16px', fontWeight:700, color:BRAND.navy }}>
                        #{c.number} {c.customerName ? `— ${c.customerName}` : ''}
                      </td>
                      <td style={{ padding:'10px 16px' }}>{c.table?.label ?? '—'}</td>
                      <td style={{ padding:'10px 16px' }}><Situation status={c.status} note={cancelled ? c.notes : null} /></td>
                      <td style={{ padding:'10px 16px' }}>
                        <div style={{ display:'flex', flexWrap:'wrap', gap:4 }}>
                          {(c.payments ?? []).map((p:any, i:number) => (
                            <span key={i} style={{
                              fontSize:10, fontWeight:700, padding:'2px 7px', borderRadius:999,
                              background:`${colorOf(p.method)}18`, color: colorOf(p.method),
                            }}>
                              {labelOf(p.method)} {fmtBRL(p.amount)}
                            </span>
                          ))}
                          {!(c.payments?.length) && <span style={{ color:'#ccc' }}>—</span>}
                        </div>
                        {(c.status === 'CLOSED' || cancelled) && hasNoItems(c) && !!c.payments?.length && (
                          <div style={{ fontSize:10, fontWeight:700, color:BRAND.red, marginTop:4 }}>⚠ Pago sem itens — conferir estorno</div>
                        )}
                      </td>
                      <td style={{ padding:'10px 16px' }}>{c.closedByGarcom?.name ?? '—'}</td>
                      <td style={{ padding:'10px 16px', color:'#666' }}>{getShiftLabel(saleDate)}</td>
                      <td style={{ padding:'10px 16px' }}>{fmtBRL(subtotal)}</td>
                      <td style={{ padding:'10px 16px', color: surcharge > 0 ? BRAND.green : '#ccc' }}>{surcharge > 0 ? fmtBRL(surcharge) : '—'}</td>
                      <td style={{ padding:'10px 16px', color: discount > 0 ? BRAND.red : '#ccc' }}>{discount > 0 ? `-${fmtBRL(discount)}` : '—'}</td>
                      <td style={{ padding:'10px 16px', fontWeight:900, color:BRAND.navy, whiteSpace:'nowrap' }}>
                        {cancelled ? <span style={{ color:'#bbb' }}>—</span> : fmtBRL(total)}
                        {isOpenComanda(c) && (
                          <div style={{ fontSize:10, color: pending > 0 ? '#2563eb' : BRAND.green }}>
                            {pending > 0 ? `falta ${fmtBRL(pending)}` : 'já pago'}
                          </div>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr key={`${c.id}-detail`} style={{ borderBottom:'1px solid #f0f0f0' }}>
                        <td colSpan={11} style={{ padding:'0 16px 16px', background:'#FF6B2B08' }}>
                          <div style={{ padding:'0 0 8px' }}>
                            <Btn variant="ghost" small onClick={() => setDetailId(c.id)}>🔎 Detalhamento da venda</Btn>
                          </div>
                          {c.status === 'CLOSED' && <FiscalOrderActions comandaId={c.id} hasItems={!hasNoItems(c)} />}
                          <div style={{ background:'#fff', borderRadius:10, border:'1px solid #eee', overflow:'hidden' }}>
                            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                              <TableHead cols={['Item','Qtd.','Preço Unit.','Subtotal','Status']} />
                              <tbody>
                                {(c.items ?? []).map((item:any) => (
                                  <tr key={item.id} style={{ borderBottom:'1px solid #f5f5f5' }}>
                                    <td style={{ padding:'8px 14px', fontWeight:600, color:BRAND.navy }}>
                                      {item.menuItem?.name ?? '?'}
                                      {item.notes && <div style={{ fontSize:11, color:BRAND.orange, marginTop:2 }}>📝 {item.notes}</div>}
                                    </td>
                                    <td style={{ padding:'8px 14px' }}>{item.quantity}</td>
                                    <td style={{ padding:'8px 14px' }}>{fmtBRL(item.unitPrice)}</td>
                                    <td style={{ padding:'8px 14px', fontWeight:700 }}>{fmtBRL(item.quantity * parseFloat(item.unitPrice))}</td>
                                    <td style={{ padding:'8px 14px' }}>
                                      <span style={{
                                        fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:999,
                                        background: item.status === 'CANCELLED' ? '#E6394618' : '#2DC65318',
                                        color:       item.status === 'CANCELLED' ? BRAND.red    : BRAND.green,
                                      }}>
                                        {item.status === 'CANCELLED' ? 'Cancelado' : item.status}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                                {(c.cancelledItems ?? []).map((x:any) => (
                                  <tr key={x.id} style={{ borderBottom:'1px solid #f5f5f5', background:'#E6394608' }}>
                                    <td style={{ padding:'8px 14px', fontWeight:600 }}>
                                      <span style={ignored}>{x.itemName}</span>
                                      <div style={{ fontSize:11, color:BRAND.red, marginTop:2 }}>
                                        Cancelado em {fmtDate(x.createdAt)} · {x.reason?.label ?? 'sem motivo'}{x.garcom?.name ? ` · ${x.garcom.name}` : ''}
                                        {x.refundedAmount != null && ` · estornado ${fmtBRL(x.refundedAmount)}`}
                                      </div>
                                    </td>
                                    <td style={{ padding:'8px 14px', ...ignored }}>{x.quantity}</td>
                                    <td style={{ padding:'8px 14px', ...ignored }}>{fmtBRL(parseFloat(x.amount) / (x.quantity || 1))}</td>
                                    <td style={{ padding:'8px 14px', ...ignored }}>{fmtBRL(x.amount)}</td>
                                    <td style={{ padding:'8px 14px' }}>
                                      <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:999, background:'#E6394618', color:BRAND.red }}>Cancelado</span>
                                    </td>
                                  </tr>
                                ))}
                                {!(c.items?.length) && !(c.cancelledItems?.length) && (
                                  <tr><td colSpan={5} style={{ padding:'16px', textAlign:'center', color:'#ccc' }}>Sem itens</td></tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {detailId && <SaleDetailModal comandaId={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}

/** Pedido do cardápio digital que não virou comanda: aparece para conferência e nunca entra nas somas. */
function OnlineRow({ o, isOpen, onToggle }: { o: UnfinishedOnlineOrder; isOpen: boolean; onToggle: () => void }) {
  const cell: React.CSSProperties = { padding:'10px 16px' };
  const dash = <span style={{ color:'#ccc' }}>—</span>;
  return (
    <Fragment>
      <tr onClick={onToggle} style={{ borderBottom: isOpen ? 'none' : '1px solid #f0f0f0', cursor:'pointer', background: isOpen ? '#E6394608' : '#fafafa' }}>
        <td style={{ ...cell, color:'#888' }}>{fmtDate(o.createdAt)}</td>
        <td style={{ ...cell, fontWeight:700, color:'#888' }}>
          Online {o.customerName ? `— ${o.customerName}` : ''}
          {o.kind === 'ADD' && <div style={{ fontSize:10 }}>itens extras</div>}
        </td>
        <td style={cell}>{o.table ?? '—'}</td>
        <td style={cell}><Situation status={o.status} note={o.failureReason} /></td>
        <td style={cell}>{dash}</td>
        <td style={cell}>{dash}</td>
        <td style={{ ...cell, color:'#666' }}>{getShiftLabel(o.createdAt)}</td>
        <td style={{ ...cell, ...ignored }}>{fmtBRL(o.amount - o.serviceFee)}</td>
        <td style={{ ...cell, ...ignored }}>{o.serviceFee > 0 ? fmtBRL(o.serviceFee) : '—'}</td>
        <td style={cell}>{dash}</td>
        <td style={{ ...cell, ...ignored, fontWeight:900, whiteSpace:'nowrap' }}>{fmtBRL(o.amount)}</td>
      </tr>
      {isOpen && (
        <tr style={{ borderBottom:'1px solid #f0f0f0' }}>
          <td colSpan={11} style={{ padding:'0 16px 16px', background:'#E6394608' }}>
            <p style={{ fontSize:12, color:'#666', margin:'0 0 8px' }}>
              Pedido não enviado à produção e fora das somas.
              {o.providerPaymentId && <> Pagamento no Stripe: <span style={{ fontFamily:'monospace' }}>{o.providerPaymentId}</span></>}
            </p>
            <div style={{ background:'#fff', borderRadius:10, border:'1px solid #eee', overflow:'hidden' }}>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                <TableHead cols={['Item','Qtd.','Preço Unit.','Subtotal']} />
                <tbody>
                  {(o.items ?? []).map((item, i) => (
                    <tr key={i} style={{ borderBottom:'1px solid #f5f5f5' }}>
                      <td style={{ ...itemCell, fontWeight:600, color:BRAND.navy }}>
                        {item.name ?? '?'}
                        {item.notes && <div style={{ fontSize:11, color:BRAND.orange, marginTop:2 }}>📝 {item.notes}</div>}
                      </td>
                      <td style={itemCell}>{item.quantity}</td>
                      <td style={itemCell}>{fmtBRL(item.unitPrice)}</td>
                      <td style={{ ...itemCell, fontWeight:700 }}>{fmtBRL(item.quantity * item.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}
