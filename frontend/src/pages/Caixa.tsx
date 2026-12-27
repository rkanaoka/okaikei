import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { comandasApi, authApi, AUTH_TOKEN_KEY, reasonsApi, menuApi, tablesApi, vouchersApi, garconsApi, partnershipsApi, printApi, LoyaltyChoices, LoyaltyPreview } from '@/services/api';
import CurrencyInput from '@/components/CurrencyInput';
import MenuItemPicker from '@/components/MenuItemPicker';
import { usePaymentMethods } from '@/hooks/usePaymentMethods';
import FiscalNfcePanel from '@/components/FiscalNfcePanel';
import LoyaltyPanel from '@/components/LoyaltyPanel';

const BRAND = { navy:'#0D1B2A', yellow:'#FFD60A', orange:'#FF6B2B', red:'#E63946', green:'#2DC653', navyLight:'#1A2E44', cream:'#FFF8F0' };
const fmtBRL = (v:any) => `R$ ${parseFloat(v||0).toFixed(2).replace('.',',')}`;

type Payment   = { method: string; amount: string };

// Ícones das formas padrão; formas cadastradas depois aparecem sem ícone.
const PAY_ICONS: Record<string,string> = { CASH:'💵', CARD:'💳', PIX:'🟢', VOUCHER:'🎟️' };

function PillBtn({ children, onClick, variant='primary', disabled=false, small=false }:any) {
  const styles: Record<string,any> = {
    primary:   { background:`linear-gradient(135deg,${BRAND.orange},${BRAND.red})`, color:'#fff' },
    secondary: { background:BRAND.yellow, color:BRAND.navy },
    ghost:     { background:'transparent', border:`2px solid ${BRAND.navy}`, color:BRAND.navy },
    danger:    { background:BRAND.red, color:'#fff' },
  };
  return (
    <button onClick={onClick} disabled={disabled} style={{
      ...styles[variant], display:'inline-flex', alignItems:'center', justifyContent:'center',
      border:'none', borderRadius:'999px', cursor:'pointer', fontWeight:800, fontFamily:'inherit',
      padding: small ? '8px 18px' : '14px 28px', fontSize: small ? 13 : 16,
      opacity: disabled ? .45 : 1, transition:'transform .1s',
    }}>
      {children}
    </button>
  );
}

function GratuityControl({ surcharge, onChange }: { surcharge: { type:'percent'|'fixed'|''; value:string }; onChange:(s:{type:'percent'|'fixed'|'';value:string})=>void }) {
  const active = !!surcharge.type && parseFloat(surcharge.value) > 0;
  const [editing, setEditing] = useState(false);

  function toggle() {
    if (active) { onChange({ type:'', value:'' }); setEditing(false); }
    else        { onChange({ type:'percent', value:'10' }); }
  }

  return (
    <div style={{ marginBottom:14 }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
        <label style={{ display:'flex', alignItems:'center', gap:8, fontSize:13, color:'#666', cursor:'pointer' }}>
          <input type="checkbox" checked={active} onChange={toggle} style={{ width:16, height:16, accentColor:BRAND.orange, cursor:'pointer' }} />
          <span>
            Gorjeta compulsória
            {active && (
              <span style={{ color:BRAND.orange, fontWeight:700 }}>
                {' '}({surcharge.type === 'percent' ? `${surcharge.value}%` : fmtBRL(surcharge.value)})
              </span>
            )}
          </span>
        </label>
        {active && (
          <button onClick={()=>setEditing(e=>!e)} style={{ background:'none', border:'none', color:BRAND.navy, fontWeight:700, fontSize:12, textDecoration:'underline', cursor:'pointer' }}>
            {editing ? 'ok' : 'editar'}
          </button>
        )}
      </div>
      {active && editing && (
        <div style={{ display:'flex', gap:8, marginTop:8 }}>
          <select value={surcharge.type} onChange={e=>onChange({ type:e.target.value as 'percent'|'fixed', value:surcharge.value })}
            style={{ border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 8px', fontSize:13, fontWeight:700, outline:'none' }}>
            <option value="percent">%</option>
            <option value="fixed">R$ fixo</option>
          </select>
          {surcharge.type === 'fixed' ? (
            <CurrencyInput value={surcharge.value}
              onChange={v=>onChange({ type:surcharge.type, value:v })}
              style={{ width:90, textAlign:'right', border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 10px', fontSize:14, fontWeight:700, outline:'none' }} />
          ) : (
            <input type="number" min="0" step="0.01" value={surcharge.value}
              onChange={e=>onChange({ type:surcharge.type, value:e.target.value })}
              style={{ width:90, textAlign:'right', border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 10px', fontSize:14, fontWeight:700, outline:'none' }} />
          )}
        </div>
      )}
    </div>
  );
}

const STATUS_CFG: Record<string,{label:string;color:string;bg:string}> = {
  OPEN:      { label:'Aberta',    color:BRAND.orange, bg:'#FF6B2B18' },
  PREPARING: { label:'Em Preparo',color:'#b38600',   bg:'#FFD60A22' },
  CLOSED:    { label:'Fechada',   color:BRAND.green,  bg:'#2DC65318' },
  CANCELLED: { label:'Cancelada', color:BRAND.red,    bg:'#E6394618' },
};

const VOUCHER_STATUS_LABELS: Record<string,string> = {
  NEGOTIATION:'Negociação', PAID:'Pago', USED:'Usado', RECURRING:'Recorrente', CANCELLED:'Cancelado', EXPIRED:'Vencido',
};

/** Limite da observação livre de um item ao lançar no Caixa. */
const OBS_MAX = 50;

const ITEM_STATUS_CFG: Record<string,{label:string;color:string}> = {
  PENDING:   { label:'Pendente',  color:'#aaa' },
  SENT:      { label:'Enviado',   color:BRAND.orange },
  PREPARING: { label:'Preparo',   color:'#b38600' },
  READY:     { label:'Pronto',    color:BRAND.green },
  DELIVERED: { label:'Entregue',  color:'#555' },
  CANCELLED: { label:'Cancelado', color:BRAND.red },
};

export default function Caixa() {
  const { id }     = useParams<{ id: string }>();
  const navigate   = useNavigate();

  const [comanda, setComanda] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');

  const [discount,  setDiscount]  = useState<{ type: 'percent'|'fixed'; value: string }>({ type:'fixed', value:'0' });
  const [discountReasonId, setDiscountReasonId] = useState('');
  const [discountReasons,  setDiscountReasons]  = useState<any[]>([]);

  // Voucher (cupom de desconto)
  const [voucherCode, setVoucherCode]                 = useState('');
  const [voucherLookup, setVoucherLookup]             = useState<any>(null);
  const [voucherLookupError, setVoucherLookupError]   = useState('');
  const [voucherLookupLoading, setVoucherLookupLoading] = useState(false);
  const [voucherPassword, setVoucherPassword]         = useState('');
  const [voucherConfirmError, setVoucherConfirmError] = useState('');
  const [voucherConfirming, setVoucherConfirming]     = useState(false);
  const [appliedVoucher, setAppliedVoucher]           = useState<any>(null);

  // Parceria (cupons de empresas parceiras) — funciona como voucher recorrente:
  // a busca por código já valida se pode ser usada agora, então aplicar é só
  // um passo local, sem senha nem chamada extra ao backend.
  const [partnershipCode, setPartnershipCode]                 = useState('');
  const [partnershipLookup, setPartnershipLookup]             = useState<any>(null);
  const [partnershipLookupError, setPartnershipLookupError]   = useState('');
  const [partnershipLookupLoading, setPartnershipLookupLoading] = useState(false);
  const [appliedPartnership, setAppliedPartnership]           = useState<any>(null);

  // Fidelidade do cliente identificado: o servidor calcula (prévia do fechamento), a tela só escolhe resgates
  const [loyaltyChoices, setLoyaltyChoices] = useState<LoyaltyChoices>({ cashback: [], rewardIds: [] });
  const [loyaltyPreview, setLoyaltyPreview] = useState<LoyaltyPreview | null>(null);
  const [loyaltyBusy, setLoyaltyBusy]       = useState(false);
  const [loyaltyError, setLoyaltyError]     = useState('');

  // Gorjeta compulsória de 10% aplicada por padrão; caixa pode remover ou editar (% ou R$)
  const [surcharge, setSurcharge] = useState<{ type: 'percent'|'fixed'|''; value: string }>({ type:'percent', value:'10' });
  const [payments,  setPayments]  = useState<Payment[]>([{ method:'CASH', amount:'' }]);
  // Enquanto o operador não mexe nos valores, a 1ª forma de pagamento acompanha o total
  // (gorjeta, desconto, voucher...). Ao digitar, dividir ou adicionar outra forma, deixa de acompanhar.
  const [amountTouched, setAmountTouched] = useState(false);
  const { activeMethods, labelOf } = usePaymentMethods();
  const payLabel = (code: string) => `${PAY_ICONS[code] ? `${PAY_ICONS[code]} ` : ''}${labelOf(code)}`;
  // Enquanto a lista carrega, oferece ao menos Dinheiro (forma padrão das linhas de pagamento)
  const payOptions = activeMethods.length ? activeMethods.map(m => m.code) : ['CASH'];

  // Garçom responsável pelo fechamento (ID de 3 dígitos)
  const [garcomCode, setGarcomCode]               = useState('');
  const [garcomLookup, setGarcomLookup]           = useState<any>(null);
  const [garcomLookupError, setGarcomLookupError] = useState('');
  const [garcomLookupLoading, setGarcomLookupLoading] = useState(false);

  const [paying, setPaying]     = useState(false);
  const [payError, setPayError] = useState('');
  const [showPay,  setShowPay]  = useState(false);

  const [cancelReasons, setCancelReasons] = useState<any[]>([]);
  const [cancelTarget, setCancelTarget]   = useState<any>(null);
  const [cancelReasonId, setCancelReasonId] = useState('');
  // Garçom que confirma o cancelamento (substitui a antiga senha de segurança)
  const [cancelGarcomCode, setCancelGarcomCode]               = useState('');
  const [cancelGarcomLookup, setCancelGarcomLookup]           = useState<any>(null);
  const [cancelGarcomLookupError, setCancelGarcomLookupError] = useState('');
  const [cancelGarcomLookupLoading, setCancelGarcomLookupLoading] = useState(false);
  const [cancelling, setCancelling]         = useState(false);
  const [cancelError, setCancelError]       = useState('');
  // Item pago online: valor a devolver e quem autoriza (administrador)
  const [refundQuote, setRefundQuote]   = useState<{ amount: number; serviceFee: number } | null>(null);
  const [refundAdmin, setRefundAdmin]   = useState<string | null>(null); // nome, se o admin já está logado
  const [adminUser, setAdminUser]       = useState('admin');
  const [adminPass, setAdminPass]       = useState('');
  const [refundNotice, setRefundNotice] = useState('');
  // Reenvio de item para cozinha/bar (ticket sai marcado como REENVIO)
  const [reprintTarget, setReprintTarget] = useState<any>(null);
  const [reprinting, setReprinting]       = useState(false);
  const [reprintError, setReprintError]   = useState('');
  const [reprintNotice, setReprintNotice] = useState('');

  // Adicionar itens pela tela do caixa
  const [showAddItems, setShowAddItems]     = useState(false);
  const [menuItems, setMenuItems]           = useState<any[]>([]);
  // notes = opções escolhidas (ex.: "Caldo: Shoyu"); obs = observação livre do operador (até OBS_MAX)
  const [addCart, setAddCart]               = useState<{ item:any; qty:number; notes:string; obs?:string }[]>([]);
  const [obsTarget, setObsTarget]           = useState<number | null>(null);
  const [obsDraft, setObsDraft]             = useState('');
  const [askPrint, setAskPrint]             = useState(false);
  const [addingItems, setAddingItems]       = useState(false);
  const [addItemsError, setAddItemsError]   = useState('');

  // Opções vinculadas ao item (ex: ponto da carne, adicionais)
  const [optionsTarget, setOptionsTarget]         = useState<any>(null);
  const [optionSelections, setOptionSelections]   = useState<Record<string,string[]>>({});

  // Transferir itens / trocar mesa
  const [showTransfer, setShowTransfer]         = useState(false);
  const [transferMode, setTransferMode]         = useState<'send'|'receive'|'table'>('send');
  const [otherComandas, setOtherComandas]       = useState<any[]>([]);
  const [transferFilter, setTransferFilter]     = useState('');
  const [transferSourceId, setTransferSourceId] = useState('');
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferSelected, setTransferSelected] = useState<Set<string>>(new Set());
  const [tables, setTables]                     = useState<any[]>([]);
  const [transferTableId, setTransferTableId]   = useState('');
  const [transferring, setTransferring]         = useState(false);
  const [transferError, setTransferError]       = useState('');

  // Resumo para conferência
  const [printingSummary, setPrintingSummary] = useState(false);
  const [summaryMsg, setSummaryMsg]           = useState('');
  const [summaryError, setSummaryError]       = useState('');

  const initedSurcharge = useRef(false);

  useEffect(() => {
    reasonsApi.cancellation.list().then((r:any) => setCancelReasons(r)).catch(()=>{});
    reasonsApi.discount.list().then((r:any) => setDiscountReasons(r)).catch(()=>{});
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const c: any = await comandasApi.get(id);
      setComanda(c);
      // Só inicializa/reseta a gorjeta na primeira carga — refresh manual não deve apagar edição do caixa
      if (!initedSurcharge.current) {
        setSurcharge({
          type:  c.surchargeType || 'percent',
          value: c.surchargeType ? String(c.surchargeValue ?? '') : '10',
        });
        initedSurcharge.current = true;
      }
    } catch(e:any) { setError(e.message); }
    finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const addAvailableItems = menuItems.filter((i:any) => i.available);

  // Item isento pela fidelidade que falta na comanda: entra nela no fechamento, então já conta nos totais
  const addedItems = comanda?.customerId ? (loyaltyPreview?.addedItems ?? []) : [];
  const billItems: any[] = [...(comanda?.items ?? []), ...addedItems];
  const subtotal   = billItems.reduce((s:number,i:any) => s + i.quantity * parseFloat(i.unitPrice), 0);
  const discRaw    = discount.type === 'percent' ? subtotal * (parseFloat(discount.value)||0) / 100 : (parseFloat(discount.value)||0);
  const discVal    = Math.min(subtotal, Math.max(0, discRaw));
  // Espelha o calculo de OrdersService.computeVoucherDiscount no backend, só pra
  // pré-visualizar o total corretamente antes de fechar (o backend é quem decide de verdade).
  const voucherVal = (() => {
    if (!appliedVoucher) return 0;
    const items = billItems;
    const base = appliedVoucher.menuItemIds?.length > 0
      ? items.filter((i:any) => appliedVoucher.menuItemIds.includes(i.menuItemId)).reduce((s:number,i:any) => s + i.quantity * parseFloat(i.unitPrice), 0)
      : subtotal;
    const raw = appliedVoucher.discountType === 'percent'
      ? base * (parseFloat(appliedVoucher.amount) || 0) / 100
      : Math.min(base, parseFloat(appliedVoucher.amount) || 0);
    return Math.max(0, Math.min(subtotal, raw));
  })();
  // Espelha o calculo de OrdersService.computeCouponDiscount no backend — cada
  // cupom da parceria é avaliado independentemente e os descontos se somam.
  const partnershipVal = (() => {
    if (!appliedPartnership) return 0;
    const items = billItems;
    let total = 0;
    for (const c of appliedPartnership.coupons ?? []) {
      if (!c.active) continue;
      if (c.type === 'TWO_FOR_ONE_ITEM') {
        const matching = items.filter((i:any) => i.menuItemId === c.menuItemId);
        const qty = matching.reduce((s:number,i:any) => s + i.quantity, 0);
        if (qty >= 2) total += parseFloat(matching[0]?.unitPrice ?? 0);
      } else if (c.type === 'TWO_FOR_ONE_CATEGORY') {
        const matching = items.filter((i:any) => i.menuItem?.categoryId === c.categoryId);
        const qty = matching.reduce((s:number,i:any) => s + i.quantity, 0);
        if (qty >= 2) total += Math.min(...matching.map((i:any) => parseFloat(i.unitPrice)));
      } else if (c.type === 'ITEM_DISCOUNT') {
        const found = items.find((i:any) => i.menuItemId === c.menuItemId);
        if (found) {
          const base = parseFloat(found.unitPrice);
          const raw = c.discountType === 'percent' ? base * (parseFloat(c.amount)||0) / 100 : Math.min(base, parseFloat(c.amount)||0);
          total += Math.max(0, raw);
        }
      } else if (c.type === 'ORDER_DISCOUNT') {
        if (c.minOrderValue == null || subtotal >= parseFloat(c.minOrderValue)) {
          const raw = c.discountType === 'percent' ? subtotal * (parseFloat(c.amount)||0) / 100 : (parseFloat(c.amount)||0);
          total += Math.max(0, raw);
        }
      }
    }
    return Math.max(0, Math.min(subtotal, total));
  })();
  const feeBase    = (comanda?.serviceFeeBase ?? subtotal)
    + addedItems.reduce((s,i) => s + (i.menuItem.chargeServiceFee ? i.quantity * i.unitPrice : 0), 0);
  const surchVal   = surcharge.type && parseFloat(surcharge.value) > 0
    // serviceFeeBase: só os itens que cobram taxa de serviço, como no fechamento
    ? (surcharge.type === 'percent' ? feeBase * parseFloat(surcharge.value) / 100 : parseFloat(surcharge.value))
    : 0;
  const loyaltyVal = comanda?.customerId ? (loyaltyPreview?.discount ?? 0) : 0;
  const total      = Math.max(0, subtotal - discVal - voucherVal - partnershipVal - loyaltyVal + surchVal);
  const paidTotal  = payments.reduce((s,p) => s + (parseFloat(p.amount)||0), 0);
  // Comanda aberta só tem pagamento se o cliente pagou online (cardápio digital): não se cobra de novo
  const paidOnline = comanda?.status === 'CLOSED' ? 0 : (comanda?.payments ?? []).reduce((s:number,p:any) => s + parseFloat(p.amount), 0);
  const due        = Math.max(0, total - paidOnline);
  const overpaid   = Math.max(0, paidOnline - total);
  const remaining  = Math.max(0, due - paidTotal);
  const change     = Math.max(0, paidTotal - due);
  // Só o dinheiro dá troco: passar do valor em cartão/Pix é erro de digitação
  const cashTotal  = payments.reduce((s,p) => s + (p.method === 'CASH' ? parseFloat(p.amount)||0 : 0), 0);
  const changeOk   = due <= 0.009 || change <= 0.009 || cashTotal >= change - 0.009;

  const closingAdjustments = {
    discountType:   discVal > 0 ? discount.type : undefined,
    discountValue:  discVal > 0 ? (parseFloat(discount.value) || 0) : undefined,
    surchargeType:  surcharge.type || undefined,
    surchargeValue: surcharge.type ? (parseFloat(surcharge.value) || 0) : undefined,
    voucherId: appliedVoucher?.id || undefined,
    partnershipId: appliedPartnership?.id || undefined,
    loyalty: comanda?.customerId ? loyaltyChoices : undefined,
  };
  const adjustmentsKey = JSON.stringify(closingAdjustments);
  const isOpen = comanda?.status === 'OPEN' || comanda?.status === 'PREPARING';

  // Recalcula a fidelidade quando muda qualquer coisa que altere a conta
  useEffect(() => {
    if (!comanda?.customerId || !isOpen) { setLoyaltyPreview(null); setLoyaltyBusy(false); setLoyaltyError(''); return; }
    let stale = false;
    setLoyaltyBusy(true);
    const t = window.setTimeout(async () => {
      try {
        const r = await comandasApi.previewClose(comanda.id, JSON.parse(adjustmentsKey));
        if (!stale) { setLoyaltyPreview(r.loyalty); setLoyaltyError(''); }
      } catch (e:any) {
        // Mantém os programas na tela (para desfazer a escolha), mas sem desconto
        if (!stale) { setLoyaltyPreview(p => p && { ...p, discount:0, lines:[], earned:[], addedItems:[] }); setLoyaltyError(e.message); }
      } finally { if (!stale) setLoyaltyBusy(false); }
    }, 250);
    return () => { stale = true; window.clearTimeout(t); };
  }, [comanda, isOpen, adjustmentsKey]);
  const loyaltyPending = !!comanda?.customerId && isOpen && (loyaltyBusy || !!loyaltyError);

  // Pré-preenche com o que falta pagar (atualiza se mudar antes de o operador editar)
  useEffect(() => {
    if (amountTouched) return;
    setPayments((p) => (p.length === 1
      ? [{ ...p[0], amount: due > 0.009 ? due.toFixed(2) : '' }]
      : p));
  }, [due, amountTouched]);

  // Nova forma de pagamento já vem com o que falta pagar
  function addPayment() {
    setAmountTouched(true);
    setPayments(p => [...p, { method:'CASH', amount: remaining > 0.009 ? remaining.toFixed(2) : '' }]);
  }
  function removePayment(idx:number) { setPayments(p => p.filter((_,i)=>i!==idx)); }
  function updatePayment(idx:number, field:'method'|'amount', val:string) {
    setPayments(p => { const n=[...p]; n[idx]={...n[idx],[field]:val}; return n; });
  }
  function splitEqually() {
    setAmountTouched(true);
    const n = payments.length;
    const each = (due/n).toFixed(2);
    setPayments(p => p.map(x => ({ ...x, amount:each })));
  }
  function fillRemaining(idx:number) {
    setAmountTouched(true);
    const othersPaid = payments.reduce((s,p,i) => i===idx?s:s+(parseFloat(p.amount)||0), 0);
    const amt = Math.max(0, due - othersPaid).toFixed(2);
    updatePayment(idx, 'amount', amt);
  }

  function openReprintModal(item: any) {
    setReprintTarget(item); setReprintError('');
  }

  async function confirmReprint() {
    if (!reprintTarget || !comanda) return;
    setReprinting(true); setReprintError('');
    try {
      const r = await printApi.reprintItem(comanda.id, reprintTarget.id);
      if (!r.ok) { setReprintError(r.error ?? 'Não foi possível reenviar.'); return; }
      setReprintTarget(null);
      setReprintNotice(`🔁 ${reprintTarget.menuItem?.name ?? 'Item'}: ${r.message ?? 'reenviado'}`);
      window.setTimeout(() => setReprintNotice(''), 6000);
    } catch (e: any) { setReprintError(e.message); }
    finally { setReprinting(false); }
  }

  function openCancelModal(item: any) {
    setCancelTarget(item);
    setCancelReasonId('');
    setCancelGarcomCode(''); setCancelGarcomLookup(null); setCancelGarcomLookupError('');
    setCancelError('');
    setRefundQuote(null); setRefundAdmin(null); setAdminPass(''); setRefundNotice('');
    if (!item.digitalPaymentId || !id) return;
    comandasApi.refundPreview(id, item.id).then(setRefundQuote).catch((e:any) => setCancelError(e.message));
    if (localStorage.getItem(AUTH_TOKEN_KEY)) {
      authApi.me().then((u) => setRefundAdmin(u.role === 'ADMIN' ? u.name : null)).catch(() => setRefundAdmin(null));
    }
  }

  async function lookupCancelGarcom(code: string) {
    setCancelGarcomLookupLoading(true); setCancelGarcomLookupError('');
    try {
      const g = await garconsApi.getByCode(code);
      setCancelGarcomLookup(g);
    } catch (e:any) { setCancelGarcomLookupError(e.message); }
    finally { setCancelGarcomLookupLoading(false); }
  }

  function onCancelGarcomCodeChange(raw: string) {
    const digits = raw.replace(/\D/g, '').slice(0, 3);
    setCancelGarcomCode(digits);
    setCancelGarcomLookup(null); setCancelGarcomLookupError('');
    if (digits.length === 3) lookupCancelGarcom(digits);
  }

  async function confirmCancelItem() {
    if (!id || !cancelTarget) return;
    if (!cancelReasonId) { setCancelError('Selecione um motivo.'); return; }
    if (!cancelGarcomLookup) { setCancelError('Informe o ID do garçom responsável pelo cancelamento.'); return; }
    const paid = !!cancelTarget.digitalPaymentId;
    if (paid && !refundQuote) return;
    if (paid && !refundAdmin && !adminPass) { setCancelError('Informe a senha do administrador.'); return; }
    setCancelling(true); setCancelError('');
    try {
      const dto = { reasonId: cancelReasonId, garcomId: cancelGarcomLookup.id };
      if (paid) {
        let token: string | undefined;
        if (!refundAdmin) {
          // Vale só para este estorno: não deixa o administrador logado no terminal do caixa
          const login = await authApi.login(adminUser.trim(), adminPass);
          if ('pending' in login || login.user.role !== 'ADMIN') throw new Error('Este usuário não é administrador.');
          token = login.token;
        }
        const r = await comandasApi.refundItem(id, cancelTarget.id, dto, token);
        setRefundNotice(`Item excluído e ${fmtBRL(r.refunded)} estornado ao cliente.`);
        initedSurcharge.current = false; // a taxa devolvida saiu da comanda: relê
      } else {
        await comandasApi.removeItem(id, cancelTarget.id, dto);
      }
      setCancelTarget(null); setAdminPass('');
      await load();
    } catch (e:any) {
      setCancelError(e.message);
    } finally {
      setCancelling(false);
    }
  }

  // ── Adicionar itens ────────────────────────────────────────────────────

  // Comanda recém-aberta pela tela principal (Nova comanda) chega com ?adicionar=1:
  // abre o "Adicionar itens" direto e limpa o parâmetro (não reabre ao atualizar a página).
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (!comanda || searchParams.get('adicionar') !== '1') return;
    setSearchParams({}, { replace: true });
    openAddItems();
  }, [comanda, searchParams]);

  function openAddItems() {
    setShowAddItems(true);
    setAddCart([]);
    setAddItemsError('');
    setAskPrint(false);
    if (!menuItems.length) menuApi.list().then((d:any) => setMenuItems(d)).catch(()=>{});
  }

  function addToCart(item: any) {
    if (item.optionGroups?.length) { openOptions(item); return; }
    addToCartWithNotes(item, '');
  }
  function addToCartWithNotes(item: any, notes: string) {
    setAddCart(prev => {
      // Agrupa só com linhas iguais e sem observação (linha com observação fica separada)
      const idx = prev.findIndex(c => c.item.id === item.id && (c.notes || '') === (notes || '') && !c.obs);
      if (idx >= 0) { const n=[...prev]; n[idx]={...n[idx],qty:n[idx].qty+1}; return n; }
      return [...prev, { item, qty:1, notes: notes || '' }];
    });
  }
  function changeCartQty(idx:number, delta:number) {
    setAddCart(prev => { const n=[...prev]; n[idx]={...n[idx], qty: Math.max(1, n[idx].qty+delta)}; return n; });
  }
  function removeFromCart(idx:number) {
    setAddCart(prev => prev.filter((_,i) => i !== idx));
  }
  function openObs(idx:number) {
    setObsTarget(idx);
    setObsDraft(addCart[idx]?.obs ?? '');
  }
  function saveObs() {
    if (obsTarget === null) return;
    const obs = obsDraft.trim().slice(0, OBS_MAX);
    setAddCart(prev => {
      const n = [...prev];
      if (!n[obsTarget]) return prev;
      n[obsTarget] = { ...n[obsTarget], obs };
      // Ficou igual a outra linha (mesmo item, opções e observação)? junta as quantidades
      const twin = n.findIndex((c, i) => i !== obsTarget && c.item.id === n[obsTarget].item.id
        && (c.notes || '') === (n[obsTarget].notes || '') && (c.obs || '') === obs);
      if (twin >= 0) {
        n[twin] = { ...n[twin], qty: n[twin].qty + n[obsTarget].qty };
        n.splice(obsTarget, 1);
      }
      return n;
    });
    setObsTarget(null);
  }

  // ── Opções vinculadas ao item ────────────────────────────────────────────

  function openOptions(item: any) {
    setOptionsTarget(item);
    const initial: Record<string,string[]> = {};
    (item.optionGroups ?? []).forEach((g:any) => { initial[g.id] = []; });
    setOptionSelections(initial);
  }

  function toggleOption(groupId: string, optionId: string, maxSelect: number) {
    setOptionSelections(prev => {
      const current = prev[groupId] ?? [];
      if (current.includes(optionId)) return { ...prev, [groupId]: current.filter(i => i !== optionId) };
      if (maxSelect === 1) return { ...prev, [groupId]: [optionId] };
      if (current.length >= maxSelect) return prev;
      return { ...prev, [groupId]: [...current, optionId] };
    });
  }

  function optionsValid(item: any) {
    return (item.optionGroups ?? []).every((g:any) => (optionSelections[g.id]?.length ?? 0) >= g.minSelect);
  }

  function confirmOptions() {
    if (!optionsTarget) return;
    const parts: string[] = [];
    for (const g of optionsTarget.optionGroups ?? []) {
      const selectedIds = optionSelections[g.id] ?? [];
      if (!selectedIds.length) continue;
      const names = selectedIds.map((oid:string) => g.options.find((o:any) => o.id === oid)?.name).filter(Boolean);
      if (names.length) parts.push(`${g.name}: ${names.join(', ')}`);
    }
    addToCartWithNotes(optionsTarget, parts.join('; '));
    setOptionsTarget(null);
  }

  async function submitAddItems(print: boolean) {
    if (!id || !addCart.length) return;
    setAddingItems(true); setAddItemsError('');
    try {
      await comandasApi.addItems(id, addCart.map(c => ({
        menuItemId: c.item.id, quantity: c.qty,
        // Opções + observação no mesmo campo (vai no ticket da cozinha/bar)
        notes: [c.notes, c.obs?.trim()].filter(Boolean).join(' | ') || undefined,
      })), print);
      setShowAddItems(false); setAskPrint(false); setAddCart([]);
      await load();
    } catch(e:any) {
      setAddItemsError(e.message);
      setAskPrint(false);
    } finally {
      setAddingItems(false);
    }
  }

  // ── Transferir itens / trocar mesa ─────────────────────────────────────

  function openTransfer() {
    setShowTransfer(true);
    setTransferMode('send');
    setTransferFilter('');
    setTransferSourceId('');
    setTransferTargetId('');
    setTransferSelected(new Set());
    setTransferTableId('');
    setTransferError('');
    comandasApi.list().then((d:any) =>
      setOtherComandas(d.filter((c:any) => c.id !== id && c.status !== 'CLOSED' && c.status !== 'CANCELLED'))
    ).catch(()=>{});
    if (!tables.length) tablesApi.list().then((d:any) => setTables(d)).catch(()=>{});
  }

  function toggleTransferItem(itemId: string) {
    setTransferSelected(prev => {
      const n = new Set(prev);
      if (n.has(itemId)) n.delete(itemId); else n.add(itemId);
      return n;
    });
  }

  function switchTransferMode(mode: 'send'|'receive'|'table') {
    setTransferMode(mode);
    setTransferSelected(new Set());
    setTransferSourceId('');
    setTransferError('');
  }

  async function confirmSend() {
    if (!id) return;
    if (!transferSelected.size) { setTransferError('Selecione ao menos um item.'); return; }
    if (!transferTargetId) { setTransferError('Selecione a comanda de destino.'); return; }
    setTransferring(true); setTransferError('');
    try {
      await comandasApi.transferItems(id, { itemIds: [...transferSelected], targetComandaId: transferTargetId });
      setShowTransfer(false);
      await load();
    } catch(e:any) { setTransferError(e.message); }
    finally { setTransferring(false); }
  }

  async function confirmReceive() {
    if (!id) return;
    if (!transferSourceId) { setTransferError('Selecione a comanda de origem.'); return; }
    if (!transferSelected.size) { setTransferError('Selecione ao menos um item.'); return; }
    setTransferring(true); setTransferError('');
    try {
      await comandasApi.transferItems(transferSourceId, { itemIds: [...transferSelected], targetComandaId: id });
      setShowTransfer(false);
      await load();
    } catch(e:any) { setTransferError(e.message); }
    finally { setTransferring(false); }
  }

  async function confirmChangeTable() {
    if (!id) return;
    if (!transferTableId) { setTransferError('Selecione a mesa de destino.'); return; }
    setTransferring(true); setTransferError('');
    try {
      await comandasApi.changeTable(id, { tableId: transferTableId });
      setShowTransfer(false);
      await load();
    } catch(e:any) { setTransferError(e.message); }
    finally { setTransferring(false); }
  }

  // ── Resumo para conferência do cliente ─────────────────────────────────

  async function handlePrintSummary() {
    if (!id) return;
    setPrintingSummary(true); setSummaryError(''); setSummaryMsg('');
    try {
      await comandasApi.printSummary(id);
      setSummaryMsg('✓ Resumo enviado para a impressora!');
      setTimeout(() => setSummaryMsg(''), 3000);
    } catch(e:any) {
      setSummaryError(e.message);
      setTimeout(() => setSummaryError(''), 4000);
    } finally {
      setPrintingSummary(false);
    }
  }

  function selectDiscountReason(reasonId: string) {
    setDiscountReasonId(reasonId);
    const r = discountReasons.find((x:any) => x.id === reasonId);
    if (r) setDiscount({ type: r.type, value: String(r.value) });
    else setDiscount({ type:'fixed', value:'0' });
  }

  // ── Voucher (cupom de desconto) ──────────────────────────────────────────

  async function lookupVoucher() {
    if (!voucherCode.trim()) return;
    setVoucherLookupLoading(true); setVoucherLookupError(''); setVoucherLookup(null);
    try {
      const v: any = await vouchersApi.getByCode(voucherCode.trim());
      setVoucherLookup(v);
    } catch (e:any) { setVoucherLookupError(e.message); }
    finally { setVoucherLookupLoading(false); }
  }

  async function confirmVoucher() {
    if (!voucherLookup) return;
    if (!voucherPassword) { setVoucherConfirmError('Informe a senha de confirmação.'); return; }
    setVoucherConfirming(true); setVoucherConfirmError('');
    try {
      const v: any = await vouchersApi.confirm(voucherLookup.id, voucherPassword);
      setAppliedVoucher(v);
      setVoucherLookup(null); setVoucherCode(''); setVoucherPassword('');
    } catch (e:any) { setVoucherConfirmError(e.message); }
    finally { setVoucherConfirming(false); }
  }

  // Vouchers RECURRING: sem senha, apenas confirma que ainda está dentro do prazo
  async function applyRecurringVoucher() {
    if (!voucherLookup) return;
    setVoucherConfirming(true); setVoucherConfirmError('');
    try {
      const v: any = await vouchersApi.useRecurring(voucherLookup.id);
      setAppliedVoucher(v);
      setVoucherLookup(null); setVoucherCode(''); setVoucherPassword('');
    } catch (e:any) { setVoucherConfirmError(e.message); }
    finally { setVoucherConfirming(false); }
  }

  function removeVoucher() {
    setAppliedVoucher(null);
  }

  // ── Parceria (cupons de empresas parceiras) ──────────────────────────────

  async function lookupPartnership() {
    if (!partnershipCode.trim()) return;
    setPartnershipLookupLoading(true); setPartnershipLookupError(''); setPartnershipLookup(null);
    try {
      const p: any = await partnershipsApi.getByCode(partnershipCode.trim());
      setPartnershipLookup(p);
    } catch (e:any) { setPartnershipLookupError(e.message); }
    finally { setPartnershipLookupLoading(false); }
  }

  // A busca já valida (ativa, dentro da validade, dia/horário) — aplicar é só local.
  function applyPartnership() {
    if (!partnershipLookup) return;
    setAppliedPartnership(partnershipLookup);
    setPartnershipLookup(null); setPartnershipCode('');
  }

  function removePartnership() {
    setAppliedPartnership(null);
  }

  // ── Garçom responsável (fechamento) ──────────────────────────────────────

  function openPayDialog() {
    setGarcomCode(''); setGarcomLookup(null); setGarcomLookupError('');
    setShowPay(true);
  }

  async function lookupGarcom(code: string) {
    setGarcomLookupLoading(true); setGarcomLookupError('');
    try {
      const g = await garconsApi.getByCode(code);
      setGarcomLookup(g);
    } catch (e:any) { setGarcomLookupError(e.message); }
    finally { setGarcomLookupLoading(false); }
  }

  function onGarcomCodeChange(raw: string) {
    const digits = raw.replace(/\D/g, '').slice(0, 3);
    setGarcomCode(digits);
    setGarcomLookup(null); setGarcomLookupError('');
    if (digits.length === 3) lookupGarcom(digits);
  }

  async function pay() {
    if (remaining > 0.01) { setPayError('Valor recebido insuficiente.'); return; }
    if (!garcomLookup) { setPayError('Informe o ID do garçom responsável pelo fechamento.'); return; }
    const validPays = payments.filter(p => parseFloat(p.amount) > 0);
    if (due > 0.009 && !validPays.length) { setPayError('Adicione ao menos um pagamento.'); return; }
    if (!changeOk) { setPayError('Só o dinheiro dá troco. Reduza o valor das outras formas.'); return; }
    // O troco sai do dinheiro: o servidor recebe exatamente o que falta pagar
    let changeCents = Math.round(change * 100);
    const sentPays = validPays.map(p => {
      let cents = Math.round(parseFloat(p.amount) * 100);
      if (p.method === 'CASH') { const cut = Math.min(changeCents, cents); cents -= cut; changeCents -= cut; }
      return { method: p.method, amount: cents / 100 };
    }).filter(p => p.amount > 0);
    setPaying(true); setPayError('');
    try {
      await comandasApi.pay(id!, {
        payments: due > 0.009 ? sentPays : [],
        ...closingAdjustments,
        discountReasonId: discVal > 0 && discountReasonId ? discountReasonId : undefined,
        closedByGarcomId: garcomLookup.id,
      });
      await load();
      setShowPay(false);
      setAppliedVoucher(null);
      setAppliedPartnership(null);
    } catch(e:any) { setPayError(e.message); }
    finally { setPaying(false); }
  }

  if (loading) return (
    <div style={{ minHeight:'100vh', background:BRAND.navy, display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ width:40,height:40,borderRadius:'50%',border:`4px solid #fff3`,borderTopColor:BRAND.orange,animation:'spin .7s linear infinite' }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  if (error) return (
    <div style={{ minHeight:'100vh', background:BRAND.navy, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16 }}>
      <div style={{ fontSize:40 }}>⚠️</div>
      <div style={{ color:'#fff', fontWeight:700 }}>{error}</div>
      <PillBtn variant="secondary" onClick={()=>navigate('/')}>Voltar</PillBtn>
    </div>
  );

  const statusCfg = STATUS_CFG[comanda?.status] ?? STATUS_CFG.OPEN;

  return (
    <div style={{ minHeight:'100vh', background:'#f4f1ec', fontFamily:'Poppins,sans-serif' }}>
      {/* Header */}
      <div style={{ background:BRAND.navy, padding:'16px 20px', display:'flex', justifyContent:'space-between', alignItems:'center', borderBottom:`3px solid ${BRAND.yellow}`, position:'sticky', top:0, zIndex:10 }}>
        <div style={{ display:'flex', alignItems:'center', gap:12 }}>
          <button onClick={()=>navigate('/')} style={{ background:'none',border:'none',color:BRAND.yellow,fontSize:22,cursor:'pointer',padding:0 }}>←</button>
          <div>
            <div style={{ fontSize:20, fontWeight:900, color:BRAND.yellow }}>{comanda?.table?.label ?? 'Sem mesa'}</div>
            {comanda?.customerName && <div style={{ fontSize:12, color:'#fff8' }}>{comanda.customerName}</div>}
          </div>
          <span style={{ fontSize:11, fontWeight:700, padding:'3px 12px', borderRadius:'999px', background:statusCfg.bg, color:statusCfg.color }}>{statusCfg.label}</span>
        </div>
        <button onClick={load} style={{ background:'none',border:'none',color:'#fff8',fontSize:20,cursor:'pointer' }}>⟳</button>
      </div>

      <div style={{ maxWidth:640, margin:'0 auto', padding:'20px 16px' }}>
        {reprintNotice && (
          <div role="status" style={{ background:`${BRAND.green}18`, border:`1.5px solid ${BRAND.green}`, color:'#1d6b35',
            borderRadius:12, padding:'10px 14px', fontSize:13, fontWeight:700, marginBottom:12 }}>
            {reprintNotice}
          </div>
        )}
        {refundNotice && (
          <div role="status" style={{ background:`${BRAND.green}18`, border:`1.5px solid ${BRAND.green}`, color:'#1d6b35',
            borderRadius:12, padding:'10px 14px', fontSize:13, fontWeight:700, marginBottom:12 }}>
            {refundNotice}
          </div>
        )}

        {/* Items */}
        <div style={{ background:'#fff', borderRadius:16, border:`2px solid ${BRAND.navy}`, boxShadow:`4px 4px 0 ${BRAND.navy}15`, overflow:'hidden', marginBottom:16 }}>
          <div style={{ padding:'16px 20px', borderBottom:`1px solid #e8e2dc`, display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            <div style={{ fontWeight:900, color:BRAND.navy, fontSize:16 }}>📋 Itens ({comanda?.items?.length ?? 0})</div>
            {comanda?.status !== 'CLOSED' && (
              <div style={{ display:'flex', gap:8 }}>
                <PillBtn small variant="ghost" onClick={openTransfer}>🔀 Transferir</PillBtn>
                <PillBtn small variant="secondary" onClick={openAddItems}>+ Adicionar</PillBtn>
              </div>
            )}
          </div>
          {(comanda?.items ?? []).length === 0 ? (
            <div style={{ padding:'32px 20px', textAlign:'center', color:'#aaa', fontWeight:600 }}>Nenhum item ainda</div>
          ) : (comanda.items).map((item:any) => {
            const ic = ITEM_STATUS_CFG[item.status] ?? ITEM_STATUS_CFG.PENDING;
            return (
              <div key={item.id} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'14px 20px', borderBottom:`1px solid #f0ebe5` }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:700, color:BRAND.navy, fontSize:14 }}>{item.menuItem?.name ?? 'Item'}</div>
                  {item.notes && <div style={{ fontSize:12, color:BRAND.orange, marginTop:2 }}>📝 {item.notes}</div>}
                  <div style={{ fontSize:11, color:ic.color, fontWeight:700, marginTop:2, textTransform:'uppercase', letterSpacing:.5 }}>{ic.label}</div>
                  {item.digitalPaymentId && <div style={{ fontSize:11, color:'#635BFF', fontWeight:800, marginTop:2 }}>💳 Pago online</div>}
                </div>
                <div style={{ textAlign:'right', flexShrink:0, marginLeft:12, display:'flex', alignItems:'center', gap:10 }}>
                  <div>
                    <div style={{ fontSize:12, color:'#999' }}>{item.quantity}x {fmtBRL(item.unitPrice)}</div>
                    <div style={{ fontWeight:900, color:BRAND.navy, fontSize:15 }}>{fmtBRL(item.quantity * parseFloat(item.unitPrice))}</div>
                  </div>
                  {item.status !== 'CANCELLED' && (
                    <button onClick={()=>openReprintModal(item)} title="Reenviar item para a cozinha/bar"
                      style={{ background:`${BRAND.navy}10`, border:`1.5px solid ${BRAND.navy}30`, borderRadius:8, color:BRAND.navy,
                        fontSize:12, fontWeight:800, cursor:'pointer', padding:'5px 8px', fontFamily:'inherit', whiteSpace:'nowrap' }}>
                      🔁 Reenviar
                    </button>
                  )}
                  {comanda?.status !== 'CLOSED' && (
                    <button onClick={()=>openCancelModal(item)} title={item.digitalPaymentId ? 'Estornar e excluir item' : 'Cancelar item'}
                      style={{ background:'none', border:'none', color:BRAND.red, fontSize:18, cursor:'pointer', padding:4 }}>
                      ✕
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Totals */}
        <div style={{ background:'#fff', borderRadius:16, border:`2px solid ${BRAND.navy}`, boxShadow:`4px 4px 0 ${BRAND.navy}15`, padding:'20px', marginBottom:16 }}>
          <div style={{ fontWeight:900, color:BRAND.navy, fontSize:15, marginBottom:14 }}>💰 Conta</div>

          <div style={{ display:'flex', justifyContent:'space-between', marginBottom:8 }}>
            <span style={{ color:'#666' }}>Subtotal</span>
            <span style={{ fontWeight:700, color:BRAND.navy }}>{fmtBRL(subtotal)}</span>
          </div>
          {addedItems.map((i) => (
            <div key={i.menuItemId} style={{ fontSize:12, color:'#666', margin:'-4px 0 8px' }}>
              Inclui {i.menuItem.name} ({fmtBRL(i.unitPrice)}), que entra na comanda ao fechar e sai isento.
            </div>
          ))}

          {comanda?.status !== 'CLOSED' && (
            <>
              {isOpen && (
                <LoyaltyPanel comanda={comanda} preview={loyaltyPreview} busy={loyaltyBusy} error={loyaltyError}
                  choices={loyaltyChoices} onChoices={setLoyaltyChoices} onCustomerChanged={load} />
              )}
              {/* Voucher */}
              <div style={{ marginBottom:8 }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                  <span style={{ color:'#666', fontSize:13 }}>Voucher</span>
                  {!appliedVoucher && (
                    <div style={{ display:'flex', gap:6 }}>
                      <input value={voucherCode}
                        onChange={e=>{ setVoucherCode(e.target.value.toUpperCase()); setVoucherLookup(null); setVoucherLookupError(''); }}
                        onKeyDown={e=>e.key==='Enter' && lookupVoucher()}
                        placeholder="Código"
                        style={{ width:110, border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 10px',
                          fontSize:13, fontWeight:700, outline:'none', textTransform:'uppercase', fontFamily:'inherit' }} />
                      <button onClick={lookupVoucher} disabled={voucherLookupLoading || !voucherCode.trim()}
                        style={{ background:`${BRAND.navy}15`, border:'none', borderRadius:8, padding:'6px 12px',
                          cursor:'pointer', fontWeight:700, fontSize:12, color:BRAND.navy, fontFamily:'inherit' }}>
                        {voucherLookupLoading ? '...' : 'Buscar'}
                      </button>
                    </div>
                  )}
                </div>

                {voucherLookupError && <p style={{ color:BRAND.red, fontSize:12, fontWeight:700, margin:'6px 0 0' }}>{voucherLookupError}</p>}

                {voucherLookup && !appliedVoucher && (
                  <div style={{ background:'#fff', border:`1.5px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px', marginTop:8 }}>
                    <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, marginBottom:4 }}>
                      <span style={{ color:'#666' }}>Valor</span>
                      <span style={{ fontWeight:700, color:BRAND.navy }}>
                        {voucherLookup.discountType === 'percent' ? `${voucherLookup.amount}%` : fmtBRL(voucherLookup.amount)}
                      </span>
                    </div>
                    <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, marginBottom:4 }}>
                      <span style={{ color:'#666' }}>Vencimento</span>
                      <span style={{ fontWeight:700, color:BRAND.navy }}>
                        {voucherLookup.dueDate
                          ? new Date(voucherLookup.dueDate).toLocaleDateString('pt-BR', { timeZone:'America/Sao_Paulo' })
                          : 'Sem vencimento'}
                      </span>
                    </div>
                    {voucherLookup.minOrderValue != null && (
                      <div style={{ display:'flex', justifyContent:'space-between', fontSize:12, marginBottom:4, color:'#888' }}>
                        <span>Pedido mínimo</span>
                        <span>{fmtBRL(voucherLookup.minOrderValue)}</span>
                      </div>
                    )}
                    {voucherLookup.menuItemIds?.length > 0 && (
                      <div style={{ fontSize:12, marginBottom:4, color:'#888' }}>Válido só em itens específicos</div>
                    )}
                    {voucherLookup.validDaysOfWeek?.length > 0 && (
                      <div style={{ fontSize:12, marginBottom:4, color:'#888' }}>
                        Válido: {voucherLookup.validDaysOfWeek.map((d:number) => ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'][d]).join(', ')}
                      </div>
                    )}
                    <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, marginBottom: (voucherLookup.status==='PAID' || voucherLookup.status==='RECURRING') ? 10 : 0 }}>
                      <span style={{ color:'#666' }}>Status</span>
                      <span style={{ fontWeight:700, color: (voucherLookup.status==='PAID' || voucherLookup.status==='RECURRING') ? BRAND.green : BRAND.red }}>
                        {VOUCHER_STATUS_LABELS[voucherLookup.status] ?? voucherLookup.status}
                      </span>
                    </div>

                    {voucherLookup.status === 'PAID' ? (
                      <>
                        <input type="password" value={voucherPassword} onChange={e=>setVoucherPassword(e.target.value)}
                          onKeyDown={e=>e.key==='Enter' && confirmVoucher()}
                          placeholder="Senha de confirmação"
                          style={{ width:'100%', boxSizing:'border-box', border:`1.5px solid ${BRAND.navy}`, borderRadius:8,
                            padding:'8px 10px', fontSize:13, outline:'none', marginBottom:8, fontFamily:'inherit' }} />
                        {voucherConfirmError && <p style={{ color:BRAND.red, fontSize:12, fontWeight:700, margin:'0 0 8px' }}>{voucherConfirmError}</p>}
                        <button onClick={confirmVoucher} disabled={voucherConfirming} style={{
                          width:'100%', background:BRAND.green, color:'#fff', border:'none', borderRadius:8,
                          padding:'8px', cursor:'pointer', fontWeight:800, fontSize:13, fontFamily:'inherit',
                        }}>
                          {voucherConfirming ? 'Confirmando…' : 'Aplicar Voucher'}
                        </button>
                      </>
                    ) : voucherLookup.status === 'RECURRING' ? (
                      <>
                        {voucherConfirmError && <p style={{ color:BRAND.red, fontSize:12, fontWeight:700, margin:'0 0 8px' }}>{voucherConfirmError}</p>}
                        <button onClick={applyRecurringVoucher} disabled={voucherConfirming} style={{
                          width:'100%', background:BRAND.green, color:'#fff', border:'none', borderRadius:8,
                          padding:'8px', cursor:'pointer', fontWeight:800, fontSize:13, fontFamily:'inherit',
                        }}>
                          {voucherConfirming ? 'Aplicando…' : 'Aplicar Voucher'}
                        </button>
                      </>
                    ) : (
                      <p style={{ margin:0, fontSize:12, color:BRAND.red, fontWeight:600 }}>
                        Este voucher não pode ser usado (status: {VOUCHER_STATUS_LABELS[voucherLookup.status] ?? voucherLookup.status}).
                      </p>
                    )}
                  </div>
                )}

                {appliedVoucher && (
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', background:`${BRAND.green}18`, borderRadius:8, padding:'8px 12px', marginTop:8 }}>
                    <span style={{ fontSize:13, fontWeight:700, color:BRAND.navy }}>🎟️ {appliedVoucher.code} aplicado</span>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <span style={{ fontWeight:700, color:BRAND.green, fontSize:13 }}>−{fmtBRL(voucherVal)}</span>
                      <button onClick={removeVoucher} style={{ background:'none', border:'none', color:BRAND.red, cursor:'pointer', fontSize:14 }}>✕</button>
                    </div>
                  </div>
                )}
              </div>

              {/* Parceria */}
              <div style={{ marginBottom:8 }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                  <span style={{ color:'#666', fontSize:13 }}>Parceria</span>
                  {!appliedPartnership && (
                    <div style={{ display:'flex', gap:6 }}>
                      <input value={partnershipCode}
                        onChange={e=>{ setPartnershipCode(e.target.value.toUpperCase()); setPartnershipLookup(null); setPartnershipLookupError(''); }}
                        onKeyDown={e=>e.key==='Enter' && lookupPartnership()}
                        placeholder="Código"
                        style={{ width:110, border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 10px',
                          fontSize:13, fontWeight:700, outline:'none', textTransform:'uppercase', fontFamily:'inherit' }} />
                      <button onClick={lookupPartnership} disabled={partnershipLookupLoading || !partnershipCode.trim()}
                        style={{ background:`${BRAND.navy}15`, border:'none', borderRadius:8, padding:'6px 12px',
                          cursor:'pointer', fontWeight:700, fontSize:12, color:BRAND.navy, fontFamily:'inherit' }}>
                        {partnershipLookupLoading ? '...' : 'Buscar'}
                      </button>
                    </div>
                  )}
                </div>

                {partnershipLookupError && <p style={{ color:BRAND.red, fontSize:12, fontWeight:700, margin:'6px 0 0' }}>{partnershipLookupError}</p>}

                {partnershipLookup && !appliedPartnership && (
                  <div style={{ background:'#fff', border:`1.5px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px', marginTop:8 }}>
                    <div style={{ fontSize:13, fontWeight:800, color:BRAND.navy, marginBottom:6 }}>{partnershipLookup.name}</div>
                    <div style={{ display:'flex', flexDirection:'column', gap:3, marginBottom:10 }}>
                      {(partnershipLookup.coupons ?? []).filter((c:any) => c.active).map((c:any) => (
                        <span key={c.id} style={{ fontSize:12, color:'#666' }}>
                          {c.type === 'TWO_FOR_ONE_ITEM' && `2 por 1 — ${c.menuItem?.name ?? '?'}`}
                          {c.type === 'TWO_FOR_ONE_CATEGORY' && `2 por 1 — categoria ${c.category?.name ?? '?'}`}
                          {c.type === 'ITEM_DISCOUNT' && `Desconto ${c.discountType==='percent' ? `${c.amount}%` : fmtBRL(c.amount)} — ${c.menuItem?.name ?? '?'}`}
                          {c.type === 'ORDER_DISCOUNT' && `Desconto ${c.discountType==='percent' ? `${c.amount}%` : fmtBRL(c.amount)} no pedido${c.minOrderValue!=null ? ` (mín. ${fmtBRL(c.minOrderValue)})` : ''}`}
                        </span>
                      ))}
                    </div>
                    <button onClick={applyPartnership} style={{
                      width:'100%', background:BRAND.green, color:'#fff', border:'none', borderRadius:8,
                      padding:'8px', cursor:'pointer', fontWeight:800, fontSize:13, fontFamily:'inherit',
                    }}>
                      Aplicar Parceria
                    </button>
                  </div>
                )}

                {appliedPartnership && (
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', background:`${BRAND.green}18`, borderRadius:8, padding:'8px 12px', marginTop:8 }}>
                    <span style={{ fontSize:13, fontWeight:700, color:BRAND.navy }}>🤝 {appliedPartnership.name} aplicada</span>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <span style={{ fontWeight:700, color:BRAND.green, fontSize:13 }}>−{fmtBRL(partnershipVal)}</span>
                      <button onClick={removePartnership} style={{ background:'none', border:'none', color:BRAND.red, cursor:'pointer', fontSize:14 }}>✕</button>
                    </div>
                  </div>
                )}
              </div>

              <div style={{ marginBottom:8 }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                  <span style={{ color:'#666', fontSize:13 }}>Desconto</span>
                  <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                    <select value={discount.type}
                      onChange={e=>{ setDiscount(d=>({ ...d, type:e.target.value as 'percent'|'fixed' })); setDiscountReasonId(''); }}
                      style={{ border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 6px', fontSize:12, fontWeight:700, outline:'none' }}>
                      <option value="fixed">R$</option>
                      <option value="percent">%</option>
                    </select>
                    {discount.type === 'fixed' ? (
                      <CurrencyInput value={discount.value}
                        onChange={v=>{ setDiscount(d=>({ ...d, value:v })); setDiscountReasonId(''); }}
                        style={{ width:80, textAlign:'right', border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 10px', fontSize:14, fontWeight:700, outline:'none' }} />
                    ) : (
                      <input type="number" min="0" step="0.01" value={discount.value}
                        onChange={e=>{ setDiscount(d=>({ ...d, value:e.target.value })); setDiscountReasonId(''); }}
                        style={{ width:80, textAlign:'right', border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'5px 10px', fontSize:14, fontWeight:700, outline:'none' }} />
                    )}
                  </div>
                </div>
                {discountReasons.length > 0 && (
                  <select value={discountReasonId} onChange={e=>selectDiscountReason(e.target.value)}
                    style={{ width:'100%', boxSizing:'border-box', border:'1.5px solid #ddd', borderRadius:8, padding:'6px 10px', fontSize:12, outline:'none', marginTop:8, background:'#fff', color:'#666' }}>
                    <option value="">Motivo do desconto (opcional)</option>
                    {discountReasons.map((r:any) => (
                      <option key={r.id} value={r.id}>{r.label} ({r.type==='percent' ? `${r.value}%` : fmtBRL(r.value)})</option>
                    ))}
                  </select>
                )}
              </div>
              <GratuityControl surcharge={surcharge} onChange={setSurcharge} />
            </>
          )}

          <div style={{ display:'flex', justifyContent:'space-between', paddingTop:12, borderTop:`2px solid ${BRAND.navy}` }}>
            <span style={{ fontWeight:900, fontSize:18, color:BRAND.navy }}>Total</span>
            <span style={{ fontWeight:900, fontSize:22, color:comanda?.status==='CLOSED'?BRAND.green:BRAND.navy }}>{fmtBRL(comanda?.status==='CLOSED'? comanda.total : total)}</span>
          </div>

          {paidOnline > 0 && comanda?.status !== 'CANCELLED' && (
            <div style={{ marginTop:8 }}>
              <div style={{ display:'flex', justifyContent:'space-between', fontSize:14, marginBottom:4 }}>
                <span style={{ color:'#666' }}>Já pago online</span>
                <span style={{ fontWeight:700, color:BRAND.green }}>−{fmtBRL(paidOnline)}</span>
              </div>
              <div style={{ display:'flex', justifyContent:'space-between' }}>
                <span style={{ fontWeight:900, fontSize:16, color:BRAND.navy }}>Falta pagar</span>
                <span style={{ fontWeight:900, fontSize:20, color:BRAND.navy }}>{fmtBRL(due)}</span>
              </div>
              {overpaid > 0.009 && (
                <div style={{ fontSize:12, fontWeight:700, color:BRAND.red, marginTop:6 }}>⚠ Pago a mais online: {fmtBRL(overpaid)} — conferir estorno</div>
              )}
            </div>
          )}

          {comanda?.status === 'CLOSED' && comanda?.voucherCode && Number(comanda.voucherDiscount) > 0 && (
            <div style={{ marginTop:12, display:'flex', justifyContent:'space-between', fontSize:13, color:'#666' }}>
              <span>🎟️ Voucher {comanda.voucherCode}</span>
              <span style={{ color:BRAND.green, fontWeight:700 }}>−{fmtBRL(comanda.voucherDiscount)}</span>
            </div>
          )}

          {comanda?.status === 'CLOSED' && comanda?.customer && (
            <div style={{ marginTop:12, fontSize:13, color:'#666' }}>
              <div>👤 {comanda.customer.name}</div>
              {(comanda.loyaltyDetails?.lines ?? []).map((l:any,i:number) => (
                <div key={i} style={{ display:'flex', justifyContent:'space-between' }}>
                  <span>{l.label}{l.points > 0 ? ` (${l.points} pts)` : ''}</span>
                  {l.amount > 0 && <span style={{ color:BRAND.green, fontWeight:700 }}>−{fmtBRL(l.amount)}</span>}
                </div>
              ))}
              {(comanda.loyaltyDetails?.earned ?? []).map((e:any) => <div key={e.enrollmentId}>+{e.points} pontos em {e.programName}</div>)}
            </div>
          )}

          {comanda?.status === 'CLOSED' && (comanda?.payments ?? []).length > 0 && (
            <div style={{ marginTop:14, paddingTop:12, borderTop:`1px solid #e8e2dc` }}>
              <div style={{ fontSize:12, fontWeight:700, color:'#888', marginBottom:8, textTransform:'uppercase', letterSpacing:.5 }}>Pagamentos</div>
              {comanda.payments.map((p:any,i:number) => (
                <div key={i} style={{ display:'flex', justifyContent:'space-between', fontSize:14, marginBottom:4 }}>
                  <span style={{ color:'#555' }}>{payLabel(p.method)}</span>
                  <span style={{ fontWeight:700, color:BRAND.navy }}>{fmtBRL(p.amount)}</span>
                </div>
              ))}
            </div>
          )}

          {comanda?.status === 'CLOSED' && <FiscalNfcePanel comandaId={comanda.id} />}
        </div>

        {/* Actions */}
        {comanda?.status !== 'CLOSED' && comanda?.status !== 'CANCELLED' && (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:10 }}>
            <div style={{ display:'flex', gap:12, justifyContent:'center' }}>
              <PillBtn variant="ghost" onClick={handlePrintSummary} disabled={printingSummary}>
                {printingSummary ? 'Imprimindo…' : '🖨 Imprimir Resumo'}
              </PillBtn>
              <PillBtn onClick={openPayDialog}>Fechar Conta</PillBtn>
            </div>
            {summaryMsg && <p style={{ color:BRAND.green, fontWeight:700, fontSize:13, margin:0 }}>{summaryMsg}</p>}
            {summaryError && <p style={{ color:BRAND.red, fontWeight:700, fontSize:13, margin:0 }}>{summaryError}</p>}
          </div>
        )}
      </div>

      {/* Payment sheet */}
      {showPay && (
        <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.8)', display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:100 }} onClick={e=>{if(e.target===e.currentTarget)setShowPay(false);}}>
          <div style={{ background:BRAND.cream, borderRadius:'24px 24px 0 0', borderTop:`3px solid ${BRAND.navy}`, padding:'24px 20px 40px', width:'100%', maxWidth:480, maxHeight:'90vh', overflowY:'auto' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:20 }}>
              <div style={{ fontWeight:900, fontSize:20, color:BRAND.navy }}>Fechar Conta</div>
              <button onClick={()=>setShowPay(false)} style={{ background:'none',border:'none',fontSize:24,cursor:'pointer',color:BRAND.navy }}>✕</button>
            </div>

            {/* Garçom responsável pelo fechamento */}
            <div style={{ marginBottom:20 }}>
              <label style={{ display:'block', fontSize:12, fontWeight:700, color:'#666', marginBottom:6 }}>
                Garçom responsável (ID de 3 dígitos)
              </label>
              <div style={{ display:'flex', alignItems:'center', gap:12 }}>
                <input
                  autoFocus
                  inputMode="numeric"
                  maxLength={3}
                  value={garcomCode}
                  onChange={e=>onGarcomCodeChange(e.target.value)}
                  placeholder="000"
                  style={{ width:90, border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px',
                    fontWeight:800, fontSize:18, textAlign:'center', letterSpacing:4, outline:'none' }}
                />
                {garcomLookupLoading && <span style={{ fontSize:13, color:'#888' }}>Buscando…</span>}
                {garcomLookup && <span style={{ fontSize:14, fontWeight:800, color:BRAND.green }}>✓ {garcomLookup.name}</span>}
                {garcomLookupError && <span style={{ fontSize:13, fontWeight:700, color:BRAND.red }}>{garcomLookupError}</span>}
              </div>
            </div>

            {/* Summary chip */}
            <div style={{ background:`${BRAND.navy}0d`, borderRadius:14, padding:'16px', marginBottom:20 }}>
              {discVal>0 && <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, color:'#666', marginBottom:4 }}><span>Desconto {discount.type==='percent' ? `(${discount.value}%)` : ''}</span><span style={{ color:BRAND.green }}>−{fmtBRL(discVal)}</span></div>}
              {voucherVal>0 && <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, color:'#666', marginBottom:4 }}><span>Voucher ({appliedVoucher.code})</span><span style={{ color:BRAND.green }}>−{fmtBRL(voucherVal)}</span></div>}
              {partnershipVal>0 && <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, color:'#666', marginBottom:4 }}><span>Parceria ({appliedPartnership.name})</span><span style={{ color:BRAND.green }}>−{fmtBRL(partnershipVal)}</span></div>}
              {loyaltyVal>0 && <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, color:'#666', marginBottom:4 }}><span>Fidelidade ({comanda.customer?.name})</span><span style={{ color:BRAND.green }}>−{fmtBRL(loyaltyVal)}</span></div>}
              {surchVal>0 && <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, color:'#666', marginBottom:4 }}><span>Gorjeta {surcharge.type==='percent' ? `(${surcharge.value}%)` : ''}</span><span style={{ color:BRAND.orange }}>+{fmtBRL(surchVal)}</span></div>}
              {paidOnline > 0 && <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, color:'#666', marginBottom:4 }}><span>Já pago online (total {fmtBRL(total)})</span><span style={{ color:BRAND.green }}>−{fmtBRL(paidOnline)}</span></div>}
              <div style={{ display:'flex', justifyContent:'space-between' }}>
                <span style={{ fontWeight:900, fontSize:17, color:BRAND.navy }}>Total a pagar</span>
                <span style={{ fontWeight:900, fontSize:20, color:BRAND.navy }}>{fmtBRL(due)}</span>
              </div>
              {overpaid > 0.009 && <div style={{ fontSize:12, fontWeight:700, color:BRAND.red, marginTop:6 }}>⚠ Pago a mais online: {fmtBRL(overpaid)} — conferir estorno</div>}
            </div>

            {due <= 0.009 && paidOnline > 0 ? (
              <p style={{ fontSize:14, fontWeight:700, color:BRAND.green, margin:'0 0 20px' }}>Nada a cobrar — o valor já foi pago online.</p>
            ) : (<>
              {/* Payment rows */}
              {payments.map((p,idx) => (
                <div key={idx} style={{ display:'flex', gap:10, alignItems:'center', marginBottom:12 }}>
                  <select value={p.method} onChange={e=>updatePayment(idx,'method',e.target.value)}
                    style={{ flex:1, border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px', fontWeight:700, fontSize:14, background:'#fff', outline:'none', cursor:'pointer' }}>
                    {payOptions.map(m => <option key={m} value={m}>{payLabel(m)}</option>)}
                    {!payOptions.includes(p.method) && <option value={p.method}>{payLabel(p.method)} (desativada)</option>}
                  </select>
                  <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                    <CurrencyInput value={p.amount}
                      onChange={v=>{ setAmountTouched(true); updatePayment(idx,'amount',v); }}
                      placeholder="0,00"
                      aria-label={`Valor pago em ${payLabel(p.method)}`}
                      style={{ width:110, border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px', fontWeight:700, fontSize:14, textAlign:'right', outline:'none' }} />
                    <button onClick={()=>fillRemaining(idx)} title="Completar restante"
                      style={{ background:`${BRAND.navy}15`, border:'none', borderRadius:8, padding:'8px 10px', cursor:'pointer', fontWeight:700, fontSize:13, color:BRAND.navy }}>
                      ↓
                    </button>
                  </div>
                  {payments.length > 1 && (
                    <button onClick={()=>removePayment(idx)} style={{ background:'none',border:'none',color:BRAND.red,fontSize:18,cursor:'pointer' }}>✕</button>
                  )}
                </div>
              ))}

              <div style={{ display:'flex', gap:10, marginBottom:20 }}>
                <button onClick={addPayment} style={{ flex:1, background:'#fff', border:`2px dashed ${BRAND.navy}`, borderRadius:10, padding:'10px', cursor:'pointer', fontWeight:700, color:BRAND.navy, fontSize:13 }}>
                  + Forma de pagamento
                </button>
                {payments.length > 1 && (
                  <button onClick={splitEqually} style={{ background:`${BRAND.navy}15`, border:'none', borderRadius:10, padding:'10px 14px', cursor:'pointer', fontWeight:700, color:BRAND.navy, fontSize:13 }}>
                    Dividir
                  </button>
                )}
              </div>

              {/* Remaining / change */}
              {paidTotal > 0 && (
                <div style={{ background:'#fff', borderRadius:12, padding:'14px', marginBottom:16, border:`1.5px solid ${!changeOk?BRAND.red:remaining>0.01?BRAND.orange:BRAND.green}` }}>
                  {remaining > 0.01 ? (
                    <div style={{ display:'flex', justifyContent:'space-between', fontWeight:700, color:BRAND.orange }}>
                      <span>Falta</span><span>{fmtBRL(remaining)}</span>
                    </div>
                  ) : !changeOk ? (
                    <div style={{ fontWeight:700, fontSize:13, color:BRAND.red }}>O valor passa em {fmtBRL(change)}. Só o dinheiro dá troco.</div>
                  ) : (
                    <div style={{ display:'flex', justifyContent:'space-between', fontWeight:700, color:BRAND.green }}>
                      <span>Troco</span><span>{fmtBRL(change)}</span>
                    </div>
                  )}
                </div>
              )}
            </>)}

            {loyaltyError && <p style={{ color:BRAND.red, fontWeight:700, fontSize:13, marginBottom:12 }}>Fidelidade: {loyaltyError}</p>}
            {payError && <p style={{ color:BRAND.red, fontWeight:700, fontSize:13, marginBottom:12 }}>{payError}</p>}

            <PillBtn onClick={pay} disabled={paying || remaining > 0.01 || !changeOk || loyaltyPending}>
              {paying ? 'Fechando…' : '✓ Confirmar Pagamento'}
            </PillBtn>
          </div>
        </div>
      )}

      {/* Cancelar item */}
      {obsTarget !== null && addCart[obsTarget] && (
        <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.8)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:250, padding:16 }}
          onClick={e=>{ if (e.target === e.currentTarget) setObsTarget(null); }}>
          <form onSubmit={e=>{ e.preventDefault(); saveObs(); }}
            style={{ background:BRAND.cream, borderRadius:20, border:`3px solid ${BRAND.navy}`, padding:'20px', width:'100%', maxWidth:400 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12 }}>
              <div style={{ fontWeight:900, fontSize:17, color:BRAND.navy }}>📝 Observação do item</div>
              <button type="button" onClick={()=>setObsTarget(null)} style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:BRAND.navy }}>✕</button>
            </div>
            <p style={{ fontSize:14, color:BRAND.navy, fontWeight:800, margin:'0 0 2px' }}>
              {addCart[obsTarget].qty}x {addCart[obsTarget].item.name}
            </p>
            {addCart[obsTarget].notes && <p style={{ fontSize:12, color:'#777', margin:'0 0 10px' }}>{addCart[obsTarget].notes}</p>}
            <input autoFocus value={obsDraft} maxLength={OBS_MAX}
              onChange={e=>setObsDraft(e.target.value.slice(0, OBS_MAX))}
              placeholder="Ex.: sem cebolinha, bem passado"
              style={{ width:'100%', boxSizing:'border-box', border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'12px',
                fontSize:15, outline:'none', fontFamily:'inherit', background:'#fff', marginTop:8 }} />
            <div style={{ textAlign:'right', fontSize:12, fontWeight:700, marginTop:4,
              color: obsDraft.length >= OBS_MAX ? BRAND.red : '#999' }}>
              {obsDraft.length}/{OBS_MAX}
            </div>
            <div style={{ display:'flex', gap:10, marginTop:12 }}>
              {addCart[obsTarget].obs && (
                <button type="button" onClick={()=>{ setObsDraft(''); }}
                  style={{ padding:'12px 14px', borderRadius:12, border:`2px solid ${BRAND.red}`, background:'#fff',
                    color:BRAND.red, fontWeight:800, fontSize:14, cursor:'pointer', fontFamily:'inherit' }}>
                  Limpar
                </button>
              )}
              <button type="button" onClick={()=>setObsTarget(null)}
                style={{ flex:1, padding:'12px', borderRadius:12, border:`2px solid ${BRAND.navy}`, background:'#fff',
                  color:BRAND.navy, fontWeight:800, fontSize:14, cursor:'pointer', fontFamily:'inherit' }}>
                Cancelar
              </button>
              <button type="submit"
                style={{ flex:1.5, padding:'12px', borderRadius:12, border:'none', background:BRAND.navy,
                  color:'#fff', fontWeight:900, fontSize:14, cursor:'pointer', fontFamily:'inherit' }}>
                Salvar
              </button>
            </div>
          </form>
        </div>
      )}

      {reprintTarget && (
        <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.8)', display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:150 }}
          onClick={e=>{ if (e.target === e.currentTarget && !reprinting) setReprintTarget(null); }}>
          <div style={{ background:BRAND.cream, borderRadius:'24px 24px 0 0', borderTop:`3px solid ${BRAND.navy}`, padding:'24px 20px 40px', width:'100%', maxWidth:420 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
              <div style={{ fontWeight:900, fontSize:18, color:BRAND.navy }}>🔁 Reenviar item</div>
              <button onClick={()=>setReprintTarget(null)} disabled={reprinting}
                style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:BRAND.navy }}>✕</button>
            </div>
            <p style={{ fontSize:15, color:BRAND.navy, fontWeight:800, margin:'0 0 4px' }}>
              {reprintTarget.quantity}x {reprintTarget.menuItem?.name ?? 'Item'}
            </p>
            {reprintTarget.notes && <p style={{ fontSize:13, color:BRAND.orange, margin:'0 0 8px' }}>📝 {reprintTarget.notes}</p>}
            <p style={{ fontSize:13, color:'#555', lineHeight:1.5, margin:'8px 0 16px' }}>
              O pedido deste item será impresso de novo na cozinha/bar com o aviso <b>REENVIO</b> em destaque.
              Use quando o ticket não saiu ou se perdeu — não altera a conta.
            </p>
            {reprintError && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, margin:'0 0 12px' }}>{reprintError}</p>}
            <div style={{ display:'flex', gap:10 }}>
              <button onClick={()=>setReprintTarget(null)} disabled={reprinting}
                style={{ flex:1, padding:'14px', borderRadius:12, border:`2px solid ${BRAND.navy}`, background:'#fff',
                  color:BRAND.navy, fontWeight:800, fontSize:15, cursor:'pointer', fontFamily:'inherit' }}>
                Voltar
              </button>
              <button onClick={confirmReprint} disabled={reprinting} autoFocus
                style={{ flex:2, padding:'14px', borderRadius:12, border:'none', background:BRAND.navy,
                  color:'#fff', fontWeight:900, fontSize:15, cursor: reprinting ? 'wait' : 'pointer', fontFamily:'inherit', opacity: reprinting ? .7 : 1 }}>
                {reprinting ? 'Enviando…' : 'Confirmar reenvio'}
              </button>
            </div>
          </div>
        </div>
      )}

      {cancelTarget && (
        <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.8)', display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:150 }}
          onClick={e=>{ if (e.target === e.currentTarget) setCancelTarget(null); }}>
          <div style={{ background:BRAND.cream, borderRadius:'24px 24px 0 0', borderTop:`3px solid ${BRAND.navy}`, padding:'24px 20px 40px', width:'100%', maxWidth:420, maxHeight:'92vh', overflowY:'auto' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
              <div style={{ fontWeight:900, fontSize:18, color:BRAND.navy }}>{cancelTarget.digitalPaymentId ? 'Estornar e excluir item' : 'Cancelar Item'}</div>
              <button onClick={()=>setCancelTarget(null)} style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:BRAND.navy }}>✕</button>
            </div>
            <p style={{ fontSize:14, color:BRAND.orange, fontWeight:700, marginBottom:16 }}>
              {cancelTarget.menuItem?.name ?? 'Item'} — {cancelTarget.quantity}x
            </p>

            {cancelTarget.digitalPaymentId && (
              <div style={{ background:'#635BFF14', border:'1.5px solid #635BFF', borderRadius:12, padding:'10px 14px', marginBottom:14, fontSize:13, color:BRAND.navy }}>
                <b>Item pago online.</b>{' '}
                {refundQuote
                  ? <>Para excluir, <b>{fmtBRL(refundQuote.amount)}</b> será devolvido ao cliente pelo Stripe
                      {refundQuote.serviceFee > 0 ? ` (inclui ${fmtBRL(refundQuote.serviceFee)} de taxa de serviço)` : ''}. Não dá para desfazer.</>
                  : 'Calculando o valor do estorno…'}
                {refundAdmin ? (
                  <div style={{ marginTop:8, fontWeight:700 }}>Autorização: {refundAdmin} (administrador)</div>
                ) : (
                  <div style={{ marginTop:10 }}>
                    <div style={{ fontWeight:800, marginBottom:6 }}>Autorização do administrador</div>
                    <div style={{ display:'flex', gap:8 }}>
                      <input value={adminUser} onChange={e=>setAdminUser(e.target.value)} placeholder="Usuário" autoComplete="off"
                        style={{ flex:1, minWidth:0, border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'8px 10px', fontSize:14, fontFamily:'inherit' }} />
                      <input type="password" value={adminPass} onChange={e=>setAdminPass(e.target.value)} placeholder="Senha" autoComplete="new-password"
                        style={{ flex:1, minWidth:0, border:`1.5px solid ${BRAND.navy}`, borderRadius:8, padding:'8px 10px', fontSize:14, fontFamily:'inherit' }} />
                    </div>
                    <div style={{ fontSize:11, color:'#666', marginTop:6 }}>Entra com Google? Faça login em Admin neste navegador e abra esta janela de novo.</div>
                  </div>
                )}
              </div>
            )}

            <div style={{ marginBottom:14 }}>
              <label style={{ display:'block', fontSize:12, fontWeight:700, color:'#666', marginBottom:6, textTransform:'uppercase', letterSpacing:.5 }}>
                Motivo do cancelamento
              </label>
              <select value={cancelReasonId} onChange={e=>setCancelReasonId(e.target.value)}
                style={{ width:'100%', boxSizing:'border-box', border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px', fontSize:14, outline:'none', fontFamily:'inherit', background:'#fff' }}>
                <option value="">Selecione…</option>
                {cancelReasons.map((r:any) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </div>

            <div style={{ marginBottom:8 }}>
              <label style={{ display:'block', fontSize:12, fontWeight:700, color:'#666', marginBottom:6, textTransform:'uppercase', letterSpacing:.5 }}>
                Garçom responsável (ID de 3 dígitos)
              </label>
              <div style={{ display:'flex', alignItems:'center', gap:12 }}>
                <input
                  autoFocus
                  inputMode="numeric"
                  maxLength={3}
                  value={cancelGarcomCode}
                  onChange={e=>onCancelGarcomCodeChange(e.target.value)}
                  onKeyDown={e=>e.key==='Enter' && confirmCancelItem()}
                  placeholder="000"
                  style={{ width:90, border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px',
                    fontWeight:800, fontSize:18, textAlign:'center', letterSpacing:4, outline:'none' }}
                />
                {cancelGarcomLookupLoading && <span style={{ fontSize:13, color:'#888' }}>Buscando…</span>}
                {cancelGarcomLookup && <span style={{ fontSize:14, fontWeight:800, color:BRAND.green }}>✓ {cancelGarcomLookup.name}</span>}
                {cancelGarcomLookupError && <span style={{ fontSize:13, fontWeight:700, color:BRAND.red }}>{cancelGarcomLookupError}</span>}
              </div>
            </div>

            {cancelError && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, marginBottom:12 }}>{cancelError}</p>}

            <div style={{ display:'flex', gap:12, marginTop:12 }}>
              <PillBtn variant="ghost" onClick={()=>setCancelTarget(null)}>Voltar</PillBtn>
              <PillBtn variant="danger" onClick={confirmCancelItem} disabled={cancelling || (!!cancelTarget.digitalPaymentId && !refundQuote)}>
                {cancelTarget.digitalPaymentId
                  ? (cancelling ? 'Estornando…' : refundQuote ? `Estornar ${fmtBRL(refundQuote.amount)} e excluir` : 'Estornar e excluir')
                  : (cancelling ? 'Cancelando…' : 'Confirmar Cancelamento')}
              </PillBtn>
            </div>
          </div>
        </div>
      )}

      {/* Adicionar itens */}
      {showAddItems && (
        <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.85)', display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:160 }}
          onClick={e=>{ if (e.target === e.currentTarget && !askPrint) setShowAddItems(false); }}>
          {/* Altura FIXA: trocar de categoria ou buscar não muda o tamanho da janela */}
          <div style={{ background:BRAND.cream, borderRadius:'24px 24px 0 0', borderTop:`3px solid ${BRAND.navy}`, padding:'20px 20px 24px', width:'100%', maxWidth:960, height:'85vh', display:'flex', flexDirection:'column', boxSizing:'border-box' }}>
            {!askPrint ? (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
                  <div style={{ fontWeight:900, fontSize:18, color:BRAND.navy }}>Adicionar Itens</div>
                  <button onClick={()=>setShowAddItems(false)} style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:BRAND.navy }}>✕</button>
                </div>

                <div style={{ flex:1, minHeight:0, marginBottom:12 }}>
                  <MenuItemPicker
                    items={addAvailableItems}
                    countOf={(id) => addCart.filter(c => c.item.id === id).reduce((n,c) => n + c.qty, 0)}
                    onPick={addToCart}
                    theme="light"
                  />
                </div>

                {addCart.length > 0 && (
                  <div style={{ flexShrink:0, maxHeight:'22vh', overflowY:'auto', background:'#fff', borderRadius:12, border:`1.5px solid ${BRAND.navy}`, padding:12, marginBottom:12 }}>
                    {addCart.map((c,idx) => (
                      <div key={idx} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'6px 0', borderBottom: idx < addCart.length-1 ? '1px solid #f0ebe5' : 'none' }}>
                        <div>
                          <span style={{ fontSize:13, fontWeight:600, color:BRAND.navy }}>{c.item.name}</span>
                          {c.notes && <div style={{ fontSize:11, color:'#777', marginTop:2 }}>{c.notes}</div>}
                          {c.obs && <div style={{ fontSize:11, color:BRAND.orange, marginTop:2, fontWeight:700 }}>📝 {c.obs}</div>}
                        </div>
                        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                          <button onClick={()=>openObs(idx)} title={c.obs ? 'Editar observação' : 'Adicionar observação'}
                            style={{ height:24, padding:'0 8px', borderRadius:999, border:`1.5px solid ${c.obs ? BRAND.orange : BRAND.navy}`,
                              background: c.obs ? `${BRAND.orange}18` : 'transparent', color: c.obs ? BRAND.orange : BRAND.navy,
                              cursor:'pointer', fontWeight:800, fontSize:11, fontFamily:'inherit', whiteSpace:'nowrap' }}>
                            📝 {c.obs ? 'Editar' : 'Obs.'}
                          </button>
                          <button onClick={()=>changeCartQty(idx,-1)} style={{ width:24, height:24, borderRadius:'50%', border:`1.5px solid ${BRAND.navy}`, background:'transparent', cursor:'pointer', fontWeight:900 }}>−</button>
                          <span style={{ fontWeight:800, minWidth:16, textAlign:'center' }}>{c.qty}</span>
                          <button onClick={()=>changeCartQty(idx,+1)} style={{ width:24, height:24, borderRadius:'50%', border:`1.5px solid ${BRAND.navy}`, background:'transparent', cursor:'pointer', fontWeight:900 }}>+</button>
                          <button onClick={()=>removeFromCart(idx)} style={{ background:'none', border:'none', color:BRAND.red, cursor:'pointer', fontSize:15 }}>✕</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {addItemsError && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, marginBottom:12 }}>{addItemsError}</p>}
                <div style={{ flexShrink:0 }}>
                  <PillBtn onClick={()=>setAskPrint(true)} disabled={!addCart.length}>
                    Continuar ({addCart.reduce((s,c)=>s+c.qty,0)} itens)
                  </PillBtn>
                </div>
              </>
            ) : (
              <>
                <div style={{ fontWeight:900, fontSize:18, color:BRAND.navy, marginBottom:12, textAlign:'center' }}>
                  Imprimir pedido nas impressoras térmicas?
                </div>
                <p style={{ textAlign:'center', color:'#666', fontSize:13, marginBottom:20 }}>
                  {addCart.reduce((s,c)=>s+c.qty,0)} item(ns) — o pedido é enviado para cozinha/bar se você optar por imprimir.
                </p>
                {addItemsError && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, textAlign:'center', marginBottom:12 }}>{addItemsError}</p>}
                <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                  <PillBtn onClick={()=>submitAddItems(true)} disabled={addingItems}>
                    {addingItems ? 'Enviando…' : '🖨 Sim, imprimir'}
                  </PillBtn>
                  <PillBtn variant="secondary" onClick={()=>submitAddItems(false)} disabled={addingItems}>
                    Não imprimir
                  </PillBtn>
                  <PillBtn variant="ghost" onClick={()=>setAskPrint(false)} disabled={addingItems}>← Voltar ao pedido</PillBtn>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Opções vinculadas ao item */}
      {optionsTarget && (
        <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.85)', display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:170 }}
          onClick={e=>{ if (e.target === e.currentTarget) setOptionsTarget(null); }}>
          <div style={{ background:BRAND.cream, borderRadius:'24px 24px 0 0', borderTop:`3px solid ${BRAND.navy}`, padding:'24px 20px 40px', width:'100%', maxWidth:480, maxHeight:'85vh', overflowY:'auto' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
              <div style={{ fontWeight:900, fontSize:18, color:BRAND.navy }}>{optionsTarget.name}</div>
              <button onClick={()=>setOptionsTarget(null)} style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:BRAND.navy }}>✕</button>
            </div>

            {(optionsTarget.optionGroups ?? []).map((g:any) => {
              const selected = optionSelections[g.id] ?? [];
              return (
                <div key={g.id} style={{ marginBottom:18 }}>
                  <div style={{ fontWeight:700, fontSize:14, color:BRAND.navy }}>
                    {g.name}{g.minSelect > 0 && <span style={{ color:BRAND.red }}> *</span>}
                  </div>
                  <div style={{ fontSize:11, color:'#999', marginBottom:8 }}>
                    {g.minSelect === g.maxSelect ? `Escolha ${g.minSelect}` : `Escolha até ${g.maxSelect}`}
                  </div>
                  <div style={{ display:'flex', flexWrap:'wrap', gap:8 }}>
                    {g.options.map((o:any) => {
                      const isSel = selected.includes(o.id);
                      const atCap = !isSel && g.maxSelect > 1 && selected.length >= g.maxSelect;
                      return (
                        <button key={o.id} onClick={()=>toggleOption(g.id, o.id, g.maxSelect)} disabled={atCap} style={{
                          padding:'8px 14px', borderRadius:999, border:`2px solid ${isSel ? BRAND.orange : '#ddd'}`,
                          background: isSel ? BRAND.orange : '#fff', color: isSel ? '#fff' : BRAND.navy,
                          fontWeight:700, fontSize:13, cursor: atCap ? 'default' : 'pointer', fontFamily:'inherit',
                          opacity: atCap ? .4 : 1,
                        }}>
                          {o.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <PillBtn onClick={confirmOptions} disabled={!optionsValid(optionsTarget)}>Adicionar</PillBtn>
          </div>
        </div>
      )}

      {/* Transferir itens / trocar mesa */}
      {showTransfer && (
        <div style={{ position:'fixed', inset:0, background:'rgba(13,27,42,.85)', display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:160 }}
          onClick={e=>{ if (e.target === e.currentTarget) setShowTransfer(false); }}>
          <div style={{ background:BRAND.cream, borderRadius:'24px 24px 0 0', borderTop:`3px solid ${BRAND.navy}`, padding:'24px 20px 40px', width:'100%', maxWidth:480, maxHeight:'85vh', overflowY:'auto' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
              <div style={{ fontWeight:900, fontSize:18, color:BRAND.navy }}>Transferir Itens</div>
              <button onClick={()=>setShowTransfer(false)} style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:BRAND.navy }}>✕</button>
            </div>

            <div style={{ display:'flex', gap:8, marginBottom:18 }}>
              {([
                { id:'send',    label:'Enviar Itens' },
                { id:'receive', label:'Receber Itens' },
                { id:'table',   label:'Trocar Mesa' },
              ] as const).map(t => (
                <button key={t.id} onClick={()=>switchTransferMode(t.id)} style={{
                  flex:1, padding:'8px 4px', borderRadius:10, cursor:'pointer', fontWeight:700, fontSize:12, fontFamily:'inherit',
                  background: transferMode===t.id ? BRAND.navy : '#fff',
                  color:       transferMode===t.id ? BRAND.yellow : BRAND.navy,
                  border: transferMode===t.id ? 'none' : '1.5px solid #ddd',
                }}>
                  {t.label}
                </button>
              ))}
            </div>

            {transferMode === 'send' && (
              <>
                <div style={{ fontSize:12, fontWeight:700, color:'#666', textTransform:'uppercase', marginBottom:8 }}>Itens desta comanda</div>
                {(comanda?.items ?? []).length === 0 ? (
                  <p style={{ color:'#aaa', fontSize:13 }}>Nenhum item para enviar</p>
                ) : (
                  <div style={{ background:'#fff', borderRadius:12, border:'1.5px solid #ddd', marginBottom:16, maxHeight:180, overflowY:'auto' }}>
                    {comanda.items.map((item:any) => (
                      <label key={item.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderBottom:'1px solid #f0ebe5', cursor:'pointer' }}>
                        <input type="checkbox" checked={transferSelected.has(item.id)} disabled={!!item.digitalPaymentId} onChange={()=>toggleTransferItem(item.id)} />
                        <span style={{ flex:1, fontSize:13, color:BRAND.navy, fontWeight:600 }}>
                          {item.quantity}x {item.menuItem?.name}
                          {item.digitalPaymentId && <span style={{ display:'block', fontSize:11, color:'#635BFF' }}>Pago online: não transfere avulso</span>}
                        </span>
                        <span style={{ fontSize:12, color:'#999' }}>{fmtBRL(item.quantity * parseFloat(item.unitPrice))}</span>
                      </label>
                    ))}
                  </div>
                )}

                <div style={{ fontSize:12, fontWeight:700, color:'#666', textTransform:'uppercase', marginBottom:8 }}>Comanda de destino</div>
                <input value={transferFilter} onChange={e=>setTransferFilter(e.target.value)} placeholder="Buscar mesa ou cliente…"
                  style={{ width:'100%', boxSizing:'border-box', border:'1.5px solid #ddd', borderRadius:8, padding:'8px 12px', fontSize:13, outline:'none', marginBottom:8, fontFamily:'inherit' }} />
                <div style={{ background:'#fff', borderRadius:12, border:'1.5px solid #ddd', marginBottom:16, maxHeight:180, overflowY:'auto' }}>
                  {otherComandas
                    .filter((c:any) => `${c.table?.label ?? ''} ${c.customerName ?? ''}`.toLowerCase().includes(transferFilter.toLowerCase()))
                    .map((c:any) => (
                      <button key={c.id} onClick={()=>setTransferTargetId(c.id)} style={{
                        display:'block', width:'100%', textAlign:'left', padding:'10px 12px', border:'none', cursor:'pointer', fontFamily:'inherit',
                        background: transferTargetId===c.id ? `${BRAND.orange}18` : 'transparent',
                        borderBottom:'1px solid #f0ebe5',
                      }}>
                        <div style={{ fontWeight:700, fontSize:13, color:BRAND.navy }}>{c.table?.label ?? 'Sem mesa'}</div>
                        <div style={{ fontSize:12, color:'#999' }}>{c.customerName || 'Sem nome'} · {c.items?.length ?? 0} item(ns)</div>
                      </button>
                    ))}
                  {!otherComandas.length && <p style={{ color:'#aaa', fontSize:13, padding:12 }}>Nenhuma outra comanda ativa</p>}
                </div>

                {transferError && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, marginBottom:12 }}>{transferError}</p>}
                <PillBtn onClick={confirmSend} disabled={transferring}>{transferring ? 'Enviando…' : 'Enviar Itens'}</PillBtn>
              </>
            )}

            {transferMode === 'receive' && (
              <>
                <div style={{ fontSize:12, fontWeight:700, color:'#666', textTransform:'uppercase', marginBottom:8 }}>Comanda de origem</div>
                <input value={transferFilter} onChange={e=>setTransferFilter(e.target.value)} placeholder="Buscar mesa ou cliente…"
                  style={{ width:'100%', boxSizing:'border-box', border:'1.5px solid #ddd', borderRadius:8, padding:'8px 12px', fontSize:13, outline:'none', marginBottom:8, fontFamily:'inherit' }} />
                <div style={{ background:'#fff', borderRadius:12, border:'1.5px solid #ddd', marginBottom:16, maxHeight:150, overflowY:'auto' }}>
                  {otherComandas
                    .filter((c:any) => `${c.table?.label ?? ''} ${c.customerName ?? ''}`.toLowerCase().includes(transferFilter.toLowerCase()))
                    .map((c:any) => (
                      <button key={c.id} onClick={()=>{ setTransferSourceId(c.id); setTransferSelected(new Set()); }} style={{
                        display:'block', width:'100%', textAlign:'left', padding:'10px 12px', border:'none', cursor:'pointer', fontFamily:'inherit',
                        background: transferSourceId===c.id ? `${BRAND.orange}18` : 'transparent',
                        borderBottom:'1px solid #f0ebe5',
                      }}>
                        <div style={{ fontWeight:700, fontSize:13, color:BRAND.navy }}>{c.table?.label ?? 'Sem mesa'}</div>
                        <div style={{ fontSize:12, color:'#999' }}>{c.customerName || 'Sem nome'} · {c.items?.length ?? 0} item(ns)</div>
                      </button>
                    ))}
                  {!otherComandas.length && <p style={{ color:'#aaa', fontSize:13, padding:12 }}>Nenhuma outra comanda ativa</p>}
                </div>

                {transferSourceId && (() => {
                  const src = otherComandas.find((c:any) => c.id === transferSourceId);
                  const items = src?.items ?? [];
                  return (
                    <>
                      <div style={{ fontSize:12, fontWeight:700, color:'#666', textTransform:'uppercase', marginBottom:8 }}>Itens para receber</div>
                      {!items.length ? (
                        <p style={{ color:'#aaa', fontSize:13, marginBottom:16 }}>Comanda de origem não tem itens</p>
                      ) : (
                        <div style={{ background:'#fff', borderRadius:12, border:'1.5px solid #ddd', marginBottom:16, maxHeight:180, overflowY:'auto' }}>
                          {items.map((item:any) => (
                            <label key={item.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderBottom:'1px solid #f0ebe5', cursor:'pointer' }}>
                              <input type="checkbox" checked={transferSelected.has(item.id)} onChange={()=>toggleTransferItem(item.id)} />
                              <span style={{ flex:1, fontSize:13, color:BRAND.navy, fontWeight:600 }}>{item.quantity}x {item.menuItem?.name}</span>
                              <span style={{ fontSize:12, color:'#999' }}>{fmtBRL(item.quantity * parseFloat(item.unitPrice))}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}

                {transferError && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, marginBottom:12 }}>{transferError}</p>}
                <PillBtn onClick={confirmReceive} disabled={transferring}>{transferring ? 'Recebendo…' : 'Receber Itens'}</PillBtn>
              </>
            )}

            {transferMode === 'table' && (
              <>
                <div style={{ fontSize:12, fontWeight:700, color:'#666', textTransform:'uppercase', marginBottom:8 }}>Nova mesa/balcão</div>
                <select value={transferTableId} onChange={e=>setTransferTableId(e.target.value)}
                  style={{ width:'100%', boxSizing:'border-box', border:`2px solid ${BRAND.navy}`, borderRadius:10, padding:'10px 12px', fontSize:14, outline:'none', fontFamily:'inherit', background:'#fff', marginBottom:16 }}>
                  <option value="">Selecione…</option>
                  {tables.map((t:any) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>

                {transferError && <p style={{ color:BRAND.red, fontSize:13, fontWeight:700, marginBottom:12 }}>{transferError}</p>}
                <PillBtn onClick={confirmChangeTable} disabled={transferring}>{transferring ? 'Trocando…' : 'Trocar Mesa'}</PillBtn>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
