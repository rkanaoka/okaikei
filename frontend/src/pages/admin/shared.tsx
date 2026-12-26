// Componentes de UI e helpers compartilhados entre as páginas do admin.
import { menuApi } from '@/services/api';

export const BRAND = {
  navy:'#0D1B2A', yellow:'#FFD60A', orange:'#FF6B2B', red:'#E63946',
  green:'#2DC653', navyLight:'#1A2E44', cream:'#FFF8F0', gray:'#f4f6f8',
};

export const fmtBRL  = (v: any) => `R$ ${parseFloat(v||0).toFixed(2).replace('.',',')}`;
export const fmtDate = (d: string) =>
  new Date(d).toLocaleString('pt-BR', { timeZone:'America/Sao_Paulo', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });

export const PRINT_CAT_LABELS: Record<string,string> = {
  kitchen:'Cozinha', bar:'Bar', cashier:'Caixa',
};

export function todayStart() { const d = new Date(); d.setHours(0,0,0,0); return d; }
/** Comanda sem nenhum item cobrado (cancelar um item o remove da comanda): não há valor de venda. */
export function hasNoItems(c: any) { return !(c.items ?? []).some((i: any) => i.status !== 'CANCELLED'); }
export function getSubtotal(c: any) {
  return (c.items ?? []).filter((i: any) => i.status !== 'CANCELLED').reduce((s: number, i: any) => s + i.quantity * parseFloat(i.unitPrice), 0);
}
export function getTotal(c: any) {
  // Sem itens o total é zero, mesmo que exista pagamento antecipado (ex.: cardápio digital) sem estorno.
  if (hasNoItems(c)) return 0;
  if (c.payments?.length) return c.payments.reduce((s: number, p: any) => s + parseFloat(p.amount), 0);
  return getSubtotal(c);
}
export function getSurcharge(c: any) {
  if (hasNoItems(c)) return 0;
  const sub = getSubtotal(c);
  const v = parseFloat(c.surchargeValue) || 0;
  return c.surchargeType === 'percent' ? sub * v / 100 : v;
}
export function getDiscount(c: any) {
  if (hasNoItems(c)) return 0;
  const sub = getSubtotal(c);
  const raw = c.discountType === 'percent' ? sub * (parseFloat(c.discountValue) || 0) / 100 : (parseFloat(c.discountValue) || 0);
  const discVal = Math.min(sub, Math.max(0, raw));
  const voucherVal = parseFloat(c.voucherDiscount) || 0;
  const loyaltyVal = parseFloat(c.loyaltyDiscount) || 0;
  return discVal + voucherVal + loyaltyVal;
}

// ── Turnos ──────────────────────────────────────────────────────────────────
export const SHIFTS = [
  { key:'lunch',     label:'Almoço',        hint:'11h–15h', start:11, end:15 },
  { key:'afternoon', label:'Café da tarde', hint:'15h–19h', start:15, end:19 },
  { key:'dinner',    label:'Jantar',        hint:'19h–23h', start:19, end:23 },
];
export function getShiftKey(date: Date | string): string | null {
  const spDate = new Date(new Date(date).toLocaleString('en-US', { timeZone:'America/Sao_Paulo' }));
  const hour = spDate.getHours();
  const shift = SHIFTS.find(s => hour >= s.start && hour < s.end);
  return shift?.key ?? null;
}
export function getShiftLabel(date: Date | string): string {
  return SHIFTS.find(s => s.key === getShiftKey(date))?.label ?? 'Fora do turno';
}

// ── Filtro de período (data inicial/final, formato yyyy-mm-dd em horário de Brasília) ──
export function toSPDateStr(d: Date | string): string {
  const spDate = new Date(new Date(d).toLocaleString('en-US', { timeZone:'America/Sao_Paulo' }));
  const y = spDate.getFullYear();
  const m = String(spDate.getMonth() + 1).padStart(2, '0');
  const day = String(spDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export function inDateRange(d: Date | string, from: string, to: string): boolean {
  const day = toSPDateStr(d);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

export function DateRangeFilter({ from, to, onFrom, onTo }: { from:string; to:string; onFrom:(v:string)=>void; onTo:(v:string)=>void }) {
  const inputStyle: React.CSSProperties = {
    border:'1.5px solid #ddd', borderRadius:8, padding:'8px 10px', fontSize:13,
    fontWeight:600, outline:'none', fontFamily:'inherit', colorScheme:'light',
  };
  return (
    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
      <input type="date" value={from} onChange={e=>onFrom(e.target.value)} style={inputStyle} />
      <span style={{ color:'#999', fontSize:12 }}>até</span>
      <input type="date" value={to} onChange={e=>onTo(e.target.value)} style={inputStyle} />
    </div>
  );
}

// ── Resolução de item do cardápio → categoria (para agrupar relatórios) ─────
export interface MenuItemInfo {
  id: string; name: string; price: number;
  categoryId: string | null; categoryName: string;
}
export async function fetchMenuItemInfoMap(): Promise<Map<string, MenuItemInfo>> {
  const items: any[] = await menuApi.listAll() as any;
  const map = new Map<string, MenuItemInfo>();
  for (const i of items) {
    map.set(i.id, {
      id: i.id, name: i.name, price: Number(i.price),
      categoryId: i.categoryId ?? null,
      categoryName: i.menuCategory?.name ?? 'Sem categoria',
    });
  }
  return map;
}

// ── Toggle de agrupamento (Produtos | Categorias) para os gráficos ─────────
export function GroupToggle({ value, onChange }: { value:'produto'|'categoria'; onChange:(v:'produto'|'categoria')=>void }) {
  const opts: Array<{ key:'produto'|'categoria'; label:string }> = [
    { key:'produto',   label:'Produtos' },
    { key:'categoria', label:'Categorias' },
  ];
  return (
    <div style={{ display:'inline-flex', border:'1.5px solid #ddd', borderRadius:8, overflow:'hidden' }}>
      {opts.map(o => (
        <button key={o.key} onClick={()=>onChange(o.key)} style={{
          padding:'7px 14px', border:'none', cursor:'pointer', fontFamily:'inherit',
          fontSize:12, fontWeight:700,
          background: value===o.key ? BRAND.navy : '#fff',
          color:       value===o.key ? BRAND.yellow : '#666',
        }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ background:'#fff', borderRadius:12, padding:'20px 24px',
      boxShadow:'0 1px 4px rgba(0,0,0,.08)', border:'1px solid #e8ecf0', ...style }}>
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle, action }: { title:string; subtitle?:string; action?: React.ReactNode }) {
  return (
    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:24 }}>
      <div>
        <h1 style={{ margin:0, fontSize:22, fontWeight:900, color:BRAND.navy }}>{title}</h1>
        {subtitle && <p style={{ margin:'4px 0 0', color:'#888', fontSize:13 }}>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyPlaceholder({ icon, title, subtitle }: { icon:string; title:string; subtitle?:string }) {
  return (
    <div style={{ textAlign:'center', padding:'80px 40px' }}>
      <div style={{ fontSize:56, marginBottom:16 }}>{icon}</div>
      <h2 style={{ margin:0, fontSize:18, fontWeight:800, color:BRAND.navy }}>{title}</h2>
      {subtitle && <p style={{ margin:'8px 0 0', color:'#aaa', fontSize:13 }}>{subtitle}</p>}
    </div>
  );
}

export function Btn({ children, onClick, variant='primary', small=false, disabled=false }: any) {
  const V: Record<string,any> = {
    primary:   { background:`linear-gradient(135deg,${BRAND.orange},${BRAND.red})`, color:'#fff', border:'none' },
    secondary: { background:BRAND.yellow, color:BRAND.navy, border:'none' },
    ghost:     { background:'transparent', color:BRAND.navy, border:'1.5px solid #d0d5dd' },
    danger:    { background:BRAND.red, color:'#fff', border:'none' },
  };
  return (
    <button onClick={onClick} disabled={disabled} style={{
      ...V[variant], borderRadius:8, padding: small ? '6px 14px' : '10px 20px',
      fontSize: small ? 12 : 14, fontWeight:700, cursor:'pointer', fontFamily:'inherit',
      opacity: disabled ? .5 : 1,
    }}>{children}</button>
  );
}

export const inputStyle: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', border: '1.5px solid #dde', borderRadius: 8,
  padding: '9px 11px', fontSize: 13, outline: 'none', fontFamily: 'inherit',
};
export const labelStyle: React.CSSProperties = { display: 'block', fontSize: 12, fontWeight: 700, color: '#666', marginBottom: 5 };

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div style={{ marginBottom: 14 }}><label style={labelStyle}>{label}</label>{children}</div>;
}

export function ModalShell({ title, width = 480, onClose, children }: { title: string; width?: number; onClose: () => void; children: React.ReactNode }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', zIndex: 200,
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflowY: 'auto', padding: '24px 0' }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 28, width, maxWidth: '92vw',
        boxShadow: '0 20px 60px rgba(0,0,0,.25)', margin: 'auto 0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900, color: BRAND.navy }}>{title}</h2>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', fontSize: 22, lineHeight: 1, cursor: 'pointer', color: '#999' }}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function TableHead({ cols }: { cols: string[] }) {
  return (
    <thead>
      <tr style={{ background:'#f8f9fa' }}>
        {cols.map(h => (
          <th key={h} style={{ textAlign:'left', padding:'10px 16px', fontSize:11, color:'#888',
            fontWeight:700, textTransform:'uppercase', letterSpacing:.5 }}>{h}</th>
        ))}
      </tr>
    </thead>
  );
}

// ── Navegação entre seções do admin ───────────────────────────────────────────
// O admin não usa rotas por URL (a seção é estado do Admin.tsx). Para "links"
// entre páginas — ex.: Notas fiscais → Pedidos — a página de origem chama
// navigateAdmin() e a de destino lê o foco com peekAdminFocus() (pode ser chamado
// em render — idempotente) e o descarta com clearAdminFocus() num efeito.
export type AdminNavRequest = { section: string; comandaId?: string; date?: string };
let pendingAdminFocus: AdminNavRequest | null = null;

export function navigateAdmin(req: AdminNavRequest) {
  pendingAdminFocus = req;
  window.dispatchEvent(new CustomEvent<AdminNavRequest>('admin:navigate', { detail: req }));
}

export function peekAdminFocus(section: string): AdminNavRequest | null {
  return pendingAdminFocus?.section === section ? pendingAdminFocus : null;
}

export function clearAdminFocus() {
  pendingAdminFocus = null;
}
