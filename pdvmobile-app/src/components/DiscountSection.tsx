import React, { useEffect, useState } from 'react';
import { Adjustments, api, Discount, DiscountReason, DiscountType } from '../lib/api';
import { fromCents, toCents } from '../lib/format';
import { C, money, RADIUS } from '../theme';
import GarcomSheet from './GarcomSheet';
import { Button, card, ErrorBox, inputStyle } from './ui';

export interface AppliedDiscount { discount: Discount; reasonLabel: string | null; garcomCode: string; garcomName: string }

const describe = (type: DiscountType, value: number) => (type === 'percent' ? `${String(value).replace('.', ',')}%` : money(value));

interface Props {
  comandaId: string;
  adjustments: Adjustments;
  applied: AppliedDiscount | null;
  onApply: (d: AppliedDiscount) => void;
  onRemove: () => void;
}

/** Desconto manual ou por motivo cadastrado. Como no Caixa: escolher o motivo preenche o valor; alterar o valor limpa o motivo. */
export default function DiscountSection({ comandaId, adjustments, applied, onApply, onRemove }: Props) {
  const [reasons, setReasons] = useState<DiscountReason[]>([]);
  const [reasonsError, setReasonsError] = useState('');
  const [reasonId, setReasonId] = useState('');
  const [type, setType] = useState<DiscountType>('fixed');
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    api.discountReasons().then(setReasons).catch((e) => setReasonsError(`Motivos de desconto indisponíveis: ${e.message}`));
  }, []);

  const value = toCents(text) / 100;
  const reason = reasons.find((r) => r.id === reasonId) ?? null;
  const tooHigh = type === 'percent' && value > 100;
  const valid = value > 0 && !tooHigh;

  function selectReason(id: string) {
    setReasonId(id);
    const r = reasons.find((x) => x.id === id);
    if (r) { setType(r.type); setText(r.type === 'percent' ? String(r.value).replace('.', ',') : fromCents(toCents(r.value))); }
    else setText('');
  }
  const changeType = (t: DiscountType) => { setType(t); setReasonId(''); };
  const changeText = (v: string) => { setText(v.replace(/[^\d.,]/g, '')); setReasonId(''); };

  return (
    <section style={{ ...card, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 15 }}>Desconto</h2>
      {applied ? (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, background: '#DCFCE7', borderRadius: RADIUS.md, padding: '10px 14px', fontSize: 13, color: '#15803D' }}>
          <span><b>{describe(applied.discount.type, applied.discount.value)}</b>{applied.reasonLabel && <> · {applied.reasonLabel}</>} · autorizado por {applied.garcomName}</span>
          <Button small variant="ghost" onClick={onRemove}>Remover</Button>
        </div>
      ) : (
        <>
          {reasons.length > 0 && (
            <select style={inputStyle} aria-label="Motivo do desconto" value={reasonId} onChange={(e) => selectReason(e.target.value)}>
              <option value="">Motivo do desconto (opcional)</option>
              {reasons.map((r) => <option key={r.id} value={r.id}>{r.label} ({describe(r.type, r.value)})</option>)}
            </select>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <select style={{ ...inputStyle, width: 84, flexShrink: 0 }} aria-label="Tipo de desconto" value={type} onChange={(e) => changeType(e.target.value as DiscountType)}>
              <option value="fixed">R$</option>
              <option value="percent">%</option>
            </select>
            <input style={{ ...inputStyle, minWidth: 0, textAlign: 'right', fontWeight: 600 }} inputMode="decimal" aria-label="Valor do desconto"
              placeholder={type === 'percent' ? '0' : '0,00'} value={text} onFocus={(e) => e.target.select()} onChange={(e) => changeText(e.target.value)} />
          </div>
          <Button variant="secondary" disabled={!valid} onClick={() => setAsking(true)}>Aplicar desconto</Button>
          <ErrorBox>{tooHigh ? 'O desconto não pode passar de 100%.' : reasonsError}</ErrorBox>
        </>
      )}

      {asking && (
        <GarcomSheet title="Aplicar desconto" confirmLabel="Aplicar" onClose={() => setAsking(false)}
          description={<>Desconto de <b>{describe(type, value)}</b>{reason ? <> · {reason.label}</> : ' · sem motivo'}.</>}
          onConfirm={async (code) => {
            const discount: Discount = { type, value, reasonId: reason?.id ?? null };
            const r = await api.authorize(comandaId, { ...adjustments, discount, garcomCode: code, action: 'apply_discount' });
            onApply({ discount, reasonLabel: reason?.label ?? null, garcomCode: code, garcomName: r.garcom.name });
            setAsking(false); setReasonId(''); setText('');
          }} />
      )}
    </section>
  );
}
