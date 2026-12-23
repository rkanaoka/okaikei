import { useEffect, useState } from 'react';
import { comandasApi, ComandaHistory } from '@/services/api';
import { usePaymentMethods } from '@/hooks/usePaymentMethods';
import { BRAND, ModalShell, TableHead, fmtBRL } from '@/pages/admin/shared';

type Tab = 'items' | 'payments' | 'timeline';

const dateTime = (v?: string | null) =>
  v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' }) : '—';
const cell: React.CSSProperties = { padding: '8px 16px', verticalAlign: 'top' };

/** Detalhamento da venda: itens (inclusive cancelados), pagamentos/estornos e todas as alterações com horário. */
export default function SaleDetailModal({ comandaId, onClose }: { comandaId: string; onClose: () => void }) {
  const { labelOf } = usePaymentMethods();
  const [data, setData]   = useState<ComandaHistory | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab]     = useState<Tab>('items');

  useEffect(() => {
    let alive = true;
    comandasApi.history(comandaId)
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [comandaId]);

  const info = (label: string, value: React.ReactNode, color?: string) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, padding: '3px 0' }}>
      <span style={{ color: '#888', fontWeight: 700 }}>{label}</span>
      <span style={{ color: color ?? BRAND.navy, fontWeight: 600, textAlign: 'right' }}>{value}</span>
    </div>
  );
  const table = (cols: string[], rows: React.ReactNode, empty: boolean) => (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <TableHead cols={cols} />
        <tbody>
          {empty ? <tr><td colSpan={cols.length} style={{ padding: 20, textAlign: 'center', color: '#bbb' }}>Nada registrado</td></tr> : rows}
        </tbody>
      </table>
    </div>
  );

  return (
    <ModalShell title={data ? `Detalhamento da venda · comanda #${data.comanda.number}` : 'Detalhamento da venda'} width={1100} onClose={onClose}>
      {error && <p style={{ color: BRAND.red, fontSize: 13 }}>{error}</p>}
      {!data && !error && <p style={{ color: '#aaa', fontSize: 13 }}>Carregando...</p>}
      {data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 32, marginBottom: 18 }}>
            <div>
              {info('Cliente', data.comanda.customerName || 'Consumidor não identificado')}
              {info('Mesa', data.comanda.table ?? '—')}
              {info('Aberta em', dateTime(data.comanda.openedAt))}
              {info('Fechada em', dateTime(data.comanda.closedAt))}
              {info('Fechada por', data.comanda.closedBy ?? '—')}
              {data.comanda.notes && info('Observações', data.comanda.notes)}
            </div>
            <div>
              {info('Total da venda', fmtBRL(data.totals.total))}
              {info('Total dos itens', fmtBRL(data.totals.itemsTotal))}
              {info('Total de desconto', fmtBRL(data.totals.discount))}
              {info('Total de acréscimo', fmtBRL(data.totals.surcharge))}
              {info('Pago (já descontados estornos)', fmtBRL(data.totals.paid))}
              {info('Itens cancelados', fmtBRL(data.totals.cancelled), data.totals.cancelled > 0 ? BRAND.red : undefined)}
              {data.totals.overpaid > 0.009 && info('Pago a mais: falta estornar', fmtBRL(data.totals.overpaid), BRAND.red)}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid #eee', marginBottom: 8 }}>
            {([['items', 'Itens da venda'], ['payments', 'Pagamentos'], ['timeline', 'Alterações']] as const).map(([id, label]) => (
              <button key={id} onClick={() => setTab(id)} style={{
                background: 'none', border: 'none', borderBottom: `3px solid ${tab === id ? BRAND.orange : 'transparent'}`,
                padding: '8px 14px', cursor: 'pointer', fontWeight: 800, fontSize: 13, fontFamily: 'inherit',
                color: tab === id ? BRAND.navy : '#999',
              }}>{label}</button>
            ))}
          </div>

          {tab === 'items' && table(
            ['Item', 'Qtd.', 'Valor unit.', 'Lançado por', 'Pedido em', 'Produção', 'Cancelado em', 'Cancelado por', 'Motivo / estorno'],
            data.items.map((i) => (
              <tr key={i.id} style={{ borderBottom: '1px solid #f5f5f5', background: i.cancelled ? '#E6394608' : 'transparent' }}>
                <td style={{ ...cell, fontWeight: 700, color: BRAND.navy }}>
                  <span style={{ textDecoration: i.cancelled ? 'line-through' : 'none' }}>{i.name}</span>
                  {i.notes && <div style={{ fontSize: 11, color: BRAND.orange }}>📝 {i.notes}</div>}
                  {i.paidOnline && <div style={{ fontSize: 10, color: '#635BFF' }}>Pago online</div>}
                </td>
                <td style={cell}>{i.quantity}</td>
                <td style={cell}>{fmtBRL(i.unitPrice)}</td>
                <td style={cell}>{i.origin ?? '—'}</td>
                <td style={cell}>{i.orderedAt ? dateTime(i.orderedAt) : 'não registrado'}</td>
                <td style={cell}>{dateTime(i.sentAt)}</td>
                <td style={{ ...cell, color: BRAND.red }}>{i.cancelled ? dateTime(i.cancelledAt) : '—'}</td>
                <td style={cell}>
                  {i.cancelledBy ?? '—'}
                  {i.authorizedBy && <div style={{ fontSize: 10, color: '#888' }}>autorizado: {i.authorizedBy}</div>}
                </td>
                <td style={cell}>
                  {i.reason ?? '—'}
                  {i.refundedAmount != null && <div style={{ fontSize: 11, color: BRAND.green, fontWeight: 700 }}>Estornado {fmtBRL(i.refundedAmount)}</div>}
                </td>
              </tr>
            )),
            data.items.length === 0,
          )}

          {tab === 'payments' && table(
            ['Data/Hora', 'Forma', 'Valor', 'Referência'],
            data.payments.map((p, n) => (
              <tr key={n} style={{ borderBottom: '1px solid #f5f5f5' }}>
                <td style={cell}>{dateTime(p.at)}</td>
                <td style={{ ...cell, fontWeight: 700, color: BRAND.navy }}>{p.refund ? 'Estorno' : labelOf(p.method)}</td>
                <td style={{ ...cell, fontWeight: 800, color: p.refund ? BRAND.red : BRAND.navy }}>{p.refund ? `-${fmtBRL(-p.amount)}` : fmtBRL(p.amount)}</td>
                <td style={{ ...cell, color: '#888', wordBreak: 'break-all' }}>{p.notes ?? '—'}</td>
              </tr>
            )),
            data.payments.length === 0,
          )}

          {tab === 'timeline' && (
            <>
              {table(
                ['Data/Hora', 'O que aconteceu', 'Por'],
                data.timeline.map((e, n) => (
                  <tr key={n} style={{ borderBottom: '1px solid #f5f5f5' }}>
                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>{dateTime(e.at)}</td>
                    <td style={{ ...cell, color: e.type === 'ITEM_CANCELLED' ? BRAND.red : BRAND.navy, fontWeight: 600 }}>{e.description}</td>
                    <td style={cell}>{e.actor ?? '—'}</td>
                  </tr>
                )),
                data.timeline.length === 0,
              )}
              <p style={{ fontSize: 11, color: '#999', margin: '10px 0 0' }}>
                Transferências de itens, trocas de mesa e junções passaram a ser registradas em 22/12/2026.
              </p>
            </>
          )}
        </>
      )}
    </ModalShell>
  );
}
