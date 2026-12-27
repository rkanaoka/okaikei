import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Adjustments, api, ApiError, Comanda, Partnership, PaymentMethod, Preview, Voucher } from '../lib/api';
import DiscountSection, { AppliedDiscount } from '../components/DiscountSection';
import { fromCents, toCents } from '../lib/format';
import { useWide } from '../lib/useWide';
import { APP_MAX_WIDTH, C, money, RADIUS } from '../theme';
import TopBar from '../components/TopBar';
import GarcomSheet from '../components/GarcomSheet';
import { Button, card, Empty, ErrorBox, inputStyle } from '../components/ui';

interface Line { key: number; method: string; amount: string }
interface Applied { code: string; garcomCode: string; garcomName: string; password?: string; name?: string }
type Asking = 'fee' | 'voucher' | 'partnership' | 'close' | null;

export default function CheckoutPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const wide = useWide();

  const [comanda, setComanda] = useState<Comanda | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');

  // Ajustes — cada um só vale depois de autorizado com o código de um garçom
  const [feeRemoved, setFeeRemoved] = useState<{ garcomCode: string; garcomName: string } | null>(null);
  const [discount, setDiscount] = useState<AppliedDiscount | null>(null);
  const [voucher, setVoucher] = useState<Applied | null>(null);
  const [partnership, setPartnership] = useState<Applied | null>(null);

  const [vCode, setVCode] = useState('');
  const [vFound, setVFound] = useState<Voucher | null>(null);
  const [vPass, setVPass] = useState('');
  const [vError, setVError] = useState('');
  const [pCode, setPCode] = useState('');
  const [pFound, setPFound] = useState<Partnership | null>(null);
  const [pError, setPError] = useState('');

  const [lines, setLines] = useState<Line[]>([{ key: 1, method: 'CASH', amount: '' }]);
  const [touched, setTouched] = useState(false);
  const [printReceipt, setPrintReceipt] = useState(true);
  const [asking, setAsking] = useState<Asking>(null);
  const [result, setResult] = useState<{ number: number; total: number; change: number; paidOnline: number } | null>(null);

  const nextKey = useRef(2);
  const seq = useRef(0);
  const closed = useRef(false); // conta já fechada: para de recalcular

  const adjustments: Adjustments = {
    serviceFee: !feeRemoved, discount: discount?.discount ?? null,
    voucherCode: voucher?.code ?? null, partnershipCode: partnership?.code ?? null,
  };
  const adjKey = JSON.stringify(adjustments);

  // O total vem sempre do servidor (mesmas regras do fechamento) — o app não recalcula descontos.
  const refresh = useCallback(async () => {
    if (closed.current) return;
    const mine = ++seq.current;
    try {
      const [c, p] = await Promise.all([api.comanda(id), api.preview(id, JSON.parse(adjKey))]);
      if (mine === seq.current) { setComanda(c); setPreview(p); setError(''); }
    } catch (e: any) {
      if (mine !== seq.current) return;
      setError(e.message);
      setPreview(null);
      api.comanda(id).then(setComanda).catch(() => {});
    }
  }, [id, adjKey]);

  useEffect(() => {
    setPreview(null);
    void refresh();
    // Itens podem ser lançados enquanto a conta está na tela
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => { api.paymentMethods().then(setMethods).catch((e) => setError(e.message)); }, []);

  const dueC = preview ? toCents(preview.due ?? preview.total) : 0;
  const paidOnline = preview?.alreadyPaid ?? 0;

  // Enquanto o operador não mexe nos valores, a 1ª forma acompanha o que falta pagar
  useEffect(() => {
    if (!preview || touched) return;
    setLines((l) => [{ ...l[0], amount: dueC > 0 ? fromCents(dueC) : '' }]);
  }, [preview, touched, dueC]);

  const paidC = lines.reduce((s, l) => s + toCents(l.amount), 0);
  const remainingC = Math.max(0, dueC - paidC);
  const cashC = lines.filter((l) => l.method === 'CASH').reduce((s, l) => s + toCents(l.amount), 0);
  const overC = Math.max(0, paidC - dueC);
  const overOk = overC === 0 || cashC >= overC; // só dinheiro gera troco
  const open = comanda?.status === 'OPEN' || comanda?.status === 'PREPARING';
  const canClose = !!preview && open && (dueC === 0 || (remainingC === 0 && overOk));

  /** Pagamentos enviados: o troco é descontado do dinheiro; linhas zeradas saem. */
  function paymentsToSend() {
    if (dueC === 0) return [];
    let change = overC;
    return lines.map((l) => {
      let c = toCents(l.amount);
      if (l.method === 'CASH' && change > 0) { const cut = Math.min(change, c); c -= cut; change -= cut; }
      return { method: l.method, amount: c / 100 };
    }).filter((p) => p.amount > 0);
  }

  const patchLine = (key: number, p: Partial<Line>) => {
    if (p.amount !== undefined) setTouched(true);
    setLines((l) => l.map((x) => (x.key === key ? { ...x, ...p } : x)));
  };
  const addLine = () => {
    setTouched(true);
    setLines((l) => [...l, { key: nextKey.current++, method: methods[0]?.code ?? 'CASH', amount: remainingC > 0 ? fromCents(remainingC) : '' }]);
  };
  function split(n: number) {
    setTouched(true);
    const each = Math.floor(dueC / n);
    setLines((l) => Array.from({ length: n }, (_, i) => ({
      key: l[i]?.key ?? nextKey.current++, method: l[i]?.method ?? l[0].method, amount: fromCents(i === n - 1 ? dueC - each * (n - 1) : each),
    })));
  }
  const resetLines = () => { setTouched(false); setLines((l) => [{ ...l[0], amount: dueC > 0 ? fromCents(dueC) : '' }]); };
  /** Mudou um ajuste: o total muda, então os valores voltam a acompanhá-lo. */
  const followTotal = () => { setTouched(false); setLines((l) => [l[0]]); };

  async function searchVoucher() {
    setVError(''); setVFound(null); setVPass('');
    try { setVFound(await api.voucher(vCode.trim().toUpperCase())); } catch (e: any) { setVError(e.message); }
  }
  async function searchPartnership() {
    setPError(''); setPFound(null);
    try { setPFound(await api.partnership(pCode.trim().toUpperCase())); } catch (e: any) { setPError(e.message); }
  }

  async function close(code: string) {
    const change = overC / 100;
    const total = preview!.total;
    try {
      const r = await api.close(id, {
        ...adjustments, garcomCode: code, payments: paymentsToSend(), printReceipt,
        serviceFeeGarcomCode: feeRemoved?.garcomCode,
        discountGarcomCode: discount?.garcomCode,
        voucherPassword: voucher?.password, voucherGarcomCode: voucher?.garcomCode,
        partnershipGarcomCode: partnership?.garcomCode,
      });
      closed.current = true; seq.current++;
      setAsking(null); setResult({ number: r.number, total: r.total, change, paidOnline });
    } catch (e: any) {
      const err = e as ApiError;
      if (err.status === null || err.status >= 500) {
        // Sem resposta: confere se a conta chegou a fechar antes de deixar tentar de novo
        const now = await api.comanda(id).catch(() => null);
        if (now?.status === 'CLOSED') { closed.current = true; seq.current++; setAsking(null); setResult({ number: now.number, total, change, paidOnline }); return; }
        if (!now) throw new Error('Sem resposta do servidor. Verifique a conexão e confira a comanda antes de tentar de novo.');
      }
      void refresh(); // o total pode ter mudado (item novo, voucher usado…)
      throw err;
    }
  }

  if (result) {
    return (
      <main style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <div style={{ ...card, width: '100%', maxWidth: 400, textAlign: 'center', padding: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 56 }} aria-hidden="true">✅</div>
          <h1 style={{ fontSize: 22 }}>Comanda #{result.number} fechada</h1>
          <div style={{ fontSize: 30, fontWeight: 700, color: C.primaryDark }}>{money(result.total)}</div>
          {result.paidOnline > 0 && <div style={{ fontSize: 14, color: C.textMuted }}>{money(result.paidOnline)} já tinham sido pagos online</div>}
          {result.change > 0.004 && <div style={{ background: '#FFF4E5', color: '#8A5300', borderRadius: RADIUS.md, padding: 14, fontSize: 20, fontWeight: 700 }}>Troco: {money(result.change)}</div>}
          <Button full onClick={() => navigate('/', { replace: true })}>Voltar às comandas</Button>
        </div>
      </main>
    );
  }

  const section: React.CSSProperties = { ...card, display: 'flex', flexDirection: 'column', gap: 10 };
  const line = (label: React.ReactNode, value: string, color = C.text) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}><span style={{ color: C.textMuted }}>{label}</span><span style={{ color }}>{value}</span></div>
  );
  const appliedBox = (text: React.ReactNode, onRemove: () => void) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, background: '#DCFCE7', borderRadius: RADIUS.md, padding: '10px 14px', fontSize: 13, color: '#15803D' }}>
      <span>{text}</span><Button small variant="ghost" onClick={onRemove}>Remover</Button>
    </div>
  );

  return (
    <>
      <TopBar title="Fechar conta" back={`/comanda/${id}`} subtitle={comanda ? `${comanda.table?.label ?? 'Sem mesa'} · #${comanda.number}` : undefined} />
      <main style={{ maxWidth: APP_MAX_WIDTH, margin: '0 auto', padding: '8px 16px 40px', display: 'grid', gap: 12,
        gridTemplateColumns: wide ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)', alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <ErrorBox>{error}</ErrorBox>
          {comanda && !open && <ErrorBox>Esta comanda não está mais aberta.</ErrorBox>}

          <section style={section}>
            <h2 style={{ fontSize: 15 }}>Resumo</h2>
            {!preview && !error && <Empty>Calculando…</Empty>}
            {preview && (
              <>
                {line('Subtotal', money(preview.subtotal))}
                {(preview.loyalty?.addedItems ?? []).map((i) => (
                  <div key={i.menuItemId} style={{ fontSize: 13, color: C.textMuted }}>Inclui {i.menuItem.name} ({money(i.unitPrice)}), isento pela fidelidade</div>
                ))}
                {line('Taxa de serviço', feeRemoved ? 'removida' : money(preview.serviceFee), feeRemoved ? C.danger : C.text)}
                {preview.discount > 0 && line(`Desconto${discount?.reasonLabel ? ` (${discount.reasonLabel})` : ''}`, `− ${money(preview.discount)}`, C.success)}
                {preview.voucherDiscount > 0 && line(`Voucher ${preview.voucherCode}`, `− ${money(preview.voucherDiscount)}`, C.success)}
                {preview.partnershipDiscount > 0 && line(`Cupom ${preview.partnershipCode}`, `− ${money(preview.partnershipDiscount)}`, C.success)}
                {(preview.loyaltyDiscount ?? 0) > 0 && line('Fidelidade', `− ${money(preview.loyaltyDiscount ?? 0)}`, C.success)}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 24, fontWeight: 700, borderTop: `1px solid ${C.border}`, paddingTop: 10 }}>
                  <span>Total</span><span style={{ color: C.primaryDark }}>{money(preview.total)}</span>
                </div>
                {paidOnline > 0 && (
                  <>
                    {line('Já pago online', `− ${money(paidOnline)}`, C.success)}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 20, fontWeight: 700 }}>
                      <span>Falta pagar</span><span>{money(dueC / 100)}</span>
                    </div>
                    {(preview.overpaid ?? 0) > 0.009 && <ErrorBox>Pago a mais online: {money(preview.overpaid!)}. Conferir o estorno.</ErrorBox>}
                  </>
                )}
              </>
            )}
          </section>

          <section style={section}>
            <h2 style={{ fontSize: 15 }}>Taxa de serviço</h2>
            {feeRemoved ? (
              <>
                <div style={{ fontSize: 13, color: C.textMuted }}>Removida com autorização de <b>{feeRemoved.garcomName}</b>.</div>
                <Button variant="secondary" onClick={() => { setFeeRemoved(null); followTotal(); }}>Recolocar taxa de serviço</Button>
              </>
            ) : <Button variant="danger" onClick={() => setAsking('fee')}>Remover taxa de serviço</Button>}
          </section>

          <DiscountSection comandaId={id} adjustments={adjustments} applied={discount}
            onApply={(d) => { setDiscount(d); followTotal(); }} onRemove={() => { setDiscount(null); followTotal(); }} />

          <section style={section}>
            <h2 style={{ fontSize: 15 }}>Voucher</h2>
            {voucher ? appliedBox(<>Voucher <b>{voucher.code}</b> · autorizado por {voucher.garcomName}</>, () => { setVoucher(null); followTotal(); }) : (
              <>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input style={{ ...inputStyle, textTransform: 'uppercase' }} placeholder="Código do voucher" aria-label="Código do voucher" autoCapitalize="characters"
                    value={vCode} maxLength={20} onChange={(e) => { setVCode(e.target.value); setVFound(null); setVError(''); }} />
                  <Button variant="secondary" disabled={!vCode.trim()} onClick={searchVoucher}>Buscar</Button>
                </div>
                {vFound && (
                  <>
                    {vFound.status !== 'RECURRING' && (
                      <input style={inputStyle} type="password" inputMode="numeric" autoComplete="off" placeholder="Senha de confirmação do voucher" aria-label="Senha do voucher"
                        value={vPass} onChange={(e) => setVPass(e.target.value)} />
                    )}
                    <Button disabled={vFound.status !== 'RECURRING' && !vPass} onClick={() => setAsking('voucher')}>Aplicar voucher {vFound.code}</Button>
                  </>
                )}
                <ErrorBox>{vError}</ErrorBox>
              </>
            )}
          </section>

          <section style={section}>
            <h2 style={{ fontSize: 15 }}>Cupom de parceria</h2>
            {partnership ? appliedBox(<>{partnership.name} (<b>{partnership.code}</b>) · autorizado por {partnership.garcomName}</>, () => { setPartnership(null); followTotal(); }) : (
              <>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input style={{ ...inputStyle, textTransform: 'uppercase' }} placeholder="Código do cupom" aria-label="Código do cupom" autoCapitalize="characters"
                    value={pCode} maxLength={20} onChange={(e) => { setPCode(e.target.value); setPFound(null); setPError(''); }} />
                  <Button variant="secondary" disabled={!pCode.trim()} onClick={searchPartnership}>Buscar</Button>
                </div>
                {pFound && <Button onClick={() => setAsking('partnership')}>Aplicar {pFound.name}</Button>}
                <ErrorBox>{pError}</ErrorBox>
              </>
            )}
          </section>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, position: wide ? 'sticky' : 'static', top: 12 }}>
          <section style={section}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ fontSize: 15 }}>Pagamento</h2>
              {touched && <button type="button" onClick={resetLines} style={{ background: 'none', border: 'none', color: C.primaryDark, fontWeight: 600, cursor: 'pointer', minHeight: 32 }}>Pagar tudo de uma vez</button>}
            </div>
            {dueC === 0 && preview ? <div style={{ fontSize: 14, color: C.success, fontWeight: 600 }}>{paidOnline > 0 ? 'Nada a cobrar — o valor já foi pago online.' : 'Nada a pagar — os descontos cobrem o total.'}</div> : (
              <>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: C.textMuted, flexWrap: 'wrap' }}>
                  Dividir em {[2, 3, 4, 5].map((n) => <Button key={n} small variant="ghost" disabled={!dueC} onClick={() => split(n)}>{n}</Button>)}
                </div>
                {lines.map((l, i) => (
                  <div key={l.key} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <select style={{ ...inputStyle, flex: 1.2, minWidth: 0 }} aria-label={`Forma de pagamento ${i + 1}`} value={l.method} onChange={(e) => patchLine(l.key, { method: e.target.value })}>
                      {(methods.length ? methods : [{ code: 'CASH', label: 'Dinheiro' } as PaymentMethod]).map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                    </select>
                    <input style={{ ...inputStyle, flex: 1, minWidth: 0, textAlign: 'right', fontWeight: 600 }} inputMode="decimal" aria-label={`Valor ${i + 1}`} value={l.amount}
                      onFocus={(e) => e.target.select()} onChange={(e) => patchLine(l.key, { amount: e.target.value.replace(/[^\d.,]/g, '') })} />
                    {lines.length > 1 && (
                      <button type="button" aria-label={`Remover pagamento ${i + 1}`} onClick={() => { setTouched(true); setLines((x) => x.filter((y) => y.key !== l.key)); }}
                        style={{ width: 40, height: 44, border: 'none', background: 'none', color: C.danger, fontSize: 22, cursor: 'pointer', flexShrink: 0 }}>×</button>
                    )}
                  </div>
                ))}
                <Button variant="ghost" onClick={addLine}>+ Outra forma de pagamento</Button>
                {remainingC > 0 && line('Falta pagar', money(remainingC / 100), C.danger)}
                {overC > 0 && overOk && line('Troco', money(overC / 100), C.success)}
                {overC > 0 && !overOk && <ErrorBox>O valor passa do que falta pagar em {money(overC / 100)}. Só dinheiro gera troco.</ErrorBox>}
              </>
            )}
          </section>
          <label style={{ ...card, display: 'flex', gap: 12, alignItems: 'center', cursor: 'pointer', fontSize: 14 }}>
            <input type="checkbox" checked={printReceipt} onChange={(e) => setPrintReceipt(e.target.checked)} style={{ width: 22, height: 22, accentColor: C.primary }} /> Imprimir recibo no caixa
          </label>
          <Button full disabled={!canClose} onClick={() => setAsking('close')}>Fechar conta{preview ? ` · ${money(dueC / 100)}` : ''}</Button>
        </div>
      </main>

      {asking === 'fee' && (
        <GarcomSheet title="Remover taxa de serviço" confirmLabel="Remover taxa" onClose={() => setAsking(null)}
          description={<>A taxa de <b>{money(preview?.serviceFee ?? 0)}</b> deixa de ser cobrada nesta conta.</>}
          onConfirm={async (code) => {
            const r = await api.authorize(id, { ...adjustments, serviceFee: false, garcomCode: code, action: 'remove_service_fee' });
            setFeeRemoved({ garcomCode: code, garcomName: r.garcom.name }); followTotal(); setAsking(null);
          }} />
      )}
      {asking === 'voucher' && vFound && (
        <GarcomSheet title="Aplicar voucher" confirmLabel="Aplicar" onClose={() => setAsking(null)}
          description={<>Voucher <b>{vFound.code}</b>.</>}
          onConfirm={async (code) => {
            const r = await api.authorize(id, { ...adjustments, voucherCode: vFound.code, voucherPassword: vPass || undefined, garcomCode: code, action: 'apply_voucher' });
            setVoucher({ code: vFound.code, password: vPass || undefined, garcomCode: code, garcomName: r.garcom.name });
            setVFound(null); setVCode(''); setVPass(''); followTotal(); setAsking(null);
          }} />
      )}
      {asking === 'partnership' && pFound && (
        <GarcomSheet title="Aplicar cupom" confirmLabel="Aplicar" onClose={() => setAsking(null)}
          description={<>Cupom de parceria <b>{pFound.name}</b>.</>}
          onConfirm={async (code) => {
            const r = await api.authorize(id, { ...adjustments, partnershipCode: pFound.code, garcomCode: code, action: 'apply_partnership' });
            setPartnership({ code: pFound.code, name: pFound.name, garcomCode: code, garcomName: r.garcom.name });
            setPFound(null); setPCode(''); followTotal(); setAsking(null);
          }} />
      )}
      {asking === 'close' && preview && (
        <GarcomSheet title="Confirmar fechamento" confirmLabel={`Fechar ${money(dueC / 100)}`} onClose={() => setAsking(null)}
          description={<>Comanda <b>#{comanda?.number}</b> · {comanda?.table?.label ?? 'sem mesa'}.{overC > 0 && overOk && <> Troco: <b>{money(overC / 100)}</b>.</>}</>}
          onConfirm={close} />
      )}
    </>
  );
}
