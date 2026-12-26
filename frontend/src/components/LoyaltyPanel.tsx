import { useState } from 'react';
import { comandasApi, customersApi, IdentifiedCustomer, LoyaltyPreview, LoyaltyChoices } from '@/services/api';
import { BRAND, fmtBRL } from '@/pages/admin/shared';

const smallBtn: React.CSSProperties = {
  background: `${BRAND.navy}15`, border: 'none', borderRadius: 8, padding: '6px 12px', cursor: 'pointer',
  fontWeight: 700, fontSize: 12, color: BRAND.navy, fontFamily: 'inherit',
};
const fmtDay = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/');

type Weekly = NonNullable<LoyaltyPreview['programs'][number]['weekly']>;
function weeklyText(w: Weekly): string {
  switch (w.status) {
    case 'APPLIED':           return w.minConsumption != null
      ? `✓ ${fmtBRL(w.amount)} isentos por consumo mínimo (${w.weeks}ª semana seguida)`
      : `✓ ${fmtBRL(w.amount)} convertidos em consumação (${w.weeks}ª semana seguida)`;
    case 'NO_PREVIOUS_VISIT': return 'Não veio na semana passada. A visita de hoje conta para a próxima.';
    case 'ALREADY_USED':      return 'Benefício de hoje já usado em outra comanda.';
    case 'BELOW_MINIMUM':     return `Tem direito hoje. Faltam ${fmtBRL(w.missing)} para o consumo mínimo de ${fmtBRL(w.minConsumption ?? 0)}.`;
    case 'NO_ITEM':           return w.minConsumption != null
      ? 'Tem direito hoje, mas o item do benefício está indisponível no cardápio.'
      : 'Tem direito hoje, mas o item do benefício não está na comanda.';
    case 'NO_CONSUMPTION':    return 'Tem direito hoje, mas falta outro consumo para abater.';
    default:                  return w.next
      ? `Vale a partir das ${w.startTime} de ${fmtDay(w.next.date)}${w.next.eligible ? ' (cliente com direito)' : ''}.` : '';
  }
}

/**
 * Cliente e fidelidade na conta do Caixa. Os valores vêm prontos da prévia do servidor
 * (`comandasApi.previewClose`); aqui só se identifica o cliente e se escolhem os resgates.
 */
export default function LoyaltyPanel({ comanda, preview, busy, error, choices, onChoices, onCustomerChanged }: {
  comanda: any; preview: LoyaltyPreview | null; busy: boolean; error: string;
  choices: LoyaltyChoices; onChoices: (c: LoyaltyChoices) => void; onCustomerChanged: () => Promise<void>;
}) {
  const [query, setQuery]     = useState('');
  const [results, setResults] = useState<IdentifiedCustomer[] | null>(null);
  const [working, setWorking] = useState(false);
  const [err, setErr]         = useState('');

  async function search() {
    if (!query.trim()) return;
    setWorking(true); setErr(''); setResults(null);
    try { setResults(await customersApi.identify(query)); }
    catch (e: any) { setErr(e.message); }
    finally { setWorking(false); }
  }
  async function choose(customerId: string | null) {
    setWorking(true); setErr('');
    try {
      await comandasApi.setCustomer(comanda.id, customerId);
      onChoices({ cashback: [], rewardIds: [] });
      setResults(null); setQuery('');
      await onCustomerChanged();
    } catch (e: any) { setErr(e.message); }
    finally { setWorking(false); }
  }

  const cashbackOf = (id: string) => choices.cashback.find(c => c.enrollmentId === id)?.points ?? 0;
  const setCashback = (id: string, points: number) => onChoices({
    ...choices, cashback: [...choices.cashback.filter(c => c.enrollmentId !== id), ...(points > 0 ? [{ enrollmentId: id, points }] : [])],
  });
  const toggleReward = (id: string) => onChoices({
    ...choices, rewardIds: choices.rewardIds.includes(id) ? choices.rewardIds.filter(r => r !== id) : [...choices.rewardIds, id],
  });

  return (
    <div style={{ marginBottom: 12 }}>
      {!comanda.customer ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ color: '#666', fontSize: 13 }}>Cliente</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={query} onChange={e => { setQuery(e.target.value); setResults(null); setErr(''); }}
                onKeyDown={e => e.key === 'Enter' && search()} placeholder="WhatsApp, CPF ou nome" aria-label="Identificar cliente"
                style={{ width: 180, border: `1.5px solid ${BRAND.navy}`, borderRadius: 8, padding: '5px 10px', fontSize: 13, fontWeight: 700, outline: 'none', fontFamily: 'inherit' }} />
              <button onClick={search} disabled={working || !query.trim()} style={smallBtn}>{working ? '...' : 'Buscar'}</button>
            </div>
          </div>
          {results && (
            <div style={{ border: `1.5px solid ${BRAND.navy}`, borderRadius: 10, marginTop: 8, overflow: 'hidden' }}>
              {results.length === 0 && <p style={{ margin: 0, padding: '10px 12px', fontSize: 13, color: '#666' }}>Nenhum cliente encontrado. O cadastro é feito em Admin › Relacionamentos.</p>}
              {results.map(c => (
                <button key={c.id} onClick={() => choose(c.id)} disabled={working} style={{
                  display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px', background: '#fff', border: 'none',
                  borderBottom: '1px solid #f0ebe5', cursor: 'pointer', fontFamily: 'inherit',
                }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: BRAND.navy }}>{c.name}</div>
                  <div style={{ fontSize: 12, color: '#777' }}>{[c.whatsapp, c.document && `doc. ${c.document}`, ...c.programs].filter(Boolean).join(' · ')}</div>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div style={{ background: `${BRAND.yellow}22`, borderRadius: 10, padding: '10px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 14, fontWeight: 800, color: BRAND.navy }}>👤 {comanda.customer.name}</span>
            <button onClick={() => choose(null)} disabled={working} aria-label="Remover cliente da comanda"
              style={{ background: 'none', border: 'none', color: BRAND.red, cursor: 'pointer', fontSize: 14 }}>✕</button>
          </div>
          {!preview && busy && <p style={{ margin: '6px 0 0', fontSize: 12, color: '#777' }}>Calculando benefícios…</p>}
          {preview && preview.programs.length === 0 && <p style={{ margin: '6px 0 0', fontSize: 12, color: '#777' }}>Não participa de nenhum programa de fidelidade.</p>}
          {preview?.programs.map(p => (
            <div key={p.enrollmentId} style={{ marginTop: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: BRAND.navy }}>
                <span>{p.name}</span>{p.points && <span>{p.points.balance} pontos</span>}
              </div>
              {p.weekly && <div style={{ fontSize: 12, marginTop: 2, color: p.weekly.status === 'APPLIED' ? '#1d6b35' : '#666', fontWeight: p.weekly.status === 'APPLIED' ? 700 : 400 }}>{weeklyText(p.weekly)}</div>}
              {p.points?.cashbackPointValue && p.points.balance > 0 && (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}>
                  <span style={{ fontSize: 12, color: '#666' }}>Usar</span>
                  <input type="number" min="0" step="1" max={p.points.balance} aria-label={`Pontos de ${p.name} para cashback`}
                    value={cashbackOf(p.enrollmentId) || ''} placeholder="0"
                    onChange={e => setCashback(p.enrollmentId, Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                    style={{ width: 80, textAlign: 'right', border: `1.5px solid ${BRAND.navy}`, borderRadius: 8, padding: '4px 8px', fontSize: 13, fontWeight: 700 }} />
                  <span style={{ fontSize: 12, color: '#666' }}>pontos</span>
                  <button onClick={() => setCashback(p.enrollmentId, p.points!.balance)} style={smallBtn}>Tudo (até {fmtBRL(p.points.balance * p.points.cashbackPointValue)})</button>
                </div>
              )}
              {p.points && p.points.rewards.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  {p.points.rewards.map(r => {
                    const on = choices.rewardIds.includes(r.id);
                    const missingItem = !!r.menuItemId && !(comanda.items ?? []).some((i: any) => i.menuItemId === r.menuItemId);
                    const blocked = !on && (r.pointsCost > p.points!.balance || missingItem);
                    return (
                      <button key={r.id} onClick={() => toggleReward(r.id)} disabled={blocked} aria-pressed={on}
                        title={blocked ? (missingItem ? 'Lance o item na comanda para trocar' : 'Pontos insuficientes') : undefined}
                        style={{ ...smallBtn, background: on ? BRAND.navy : '#fff', color: on ? BRAND.yellow : BRAND.navy,
                          border: `1.5px solid ${BRAND.navy}`, opacity: blocked ? .4 : 1, cursor: blocked ? 'default' : 'pointer' }}>
                        {on ? '✓ ' : ''}{r.name} · {r.pointsCost} pts
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {preview && (preview.lines.length > 0 || preview.earned.length > 0) && (
            <div style={{ borderTop: `1px solid ${BRAND.navy}22`, marginTop: 10, paddingTop: 8, fontSize: 12 }}>
              {preview.lines.map((l, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: BRAND.navy }}>
                  <span>{l.label}{l.points > 0 && ` (${l.points} pts)`}</span>
                  <b style={{ color: '#1d6b35', whiteSpace: 'nowrap' }}>{l.amount > 0 ? `−${fmtBRL(l.amount)}` : 'brinde'}</b>
                </div>
              ))}
              {preview.earned.map(e => <div key={e.enrollmentId} style={{ color: '#666' }}>Vai ganhar {e.points} pontos em {e.programName}</div>)}
            </div>
          )}
        </div>
      )}
      {(err || error) && <p role="alert" style={{ color: BRAND.red, fontSize: 12, fontWeight: 700, margin: '6px 0 0' }}>{err || error}</p>}
    </div>
  );
}
