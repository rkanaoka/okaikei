import { useEffect, useRef, useState } from 'react';
import { fiscalApi, FiscalLookupItem, NcmInfo } from '@/services/api';
import { BRAND } from './shared';

type Kind = 'ncm' | 'cfop' | 'cest';

const digits = (v: string) => v.replace(/\D/g, '');
const fmtCest = (c: string) => (c.length === 7 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5)}` : c);
const fmtNcm = (c: string) => (c.length === 8 ? `${c.slice(0, 4)}.${c.slice(4, 6)}.${c.slice(6)}` : c);
const MIN_CODE: Record<Kind, number> = { ncm: 2, cfop: 1, cest: 2 };

interface Props {
  kind: Kind;
  value: string;
  onChange: (v: string) => void;
  /** CEST: NCM do cadastro — filtra os CESTs vinculados e avisa quando o NCM não tem CEST. */
  ncm?: string;
  placeholder?: string;
  disabled?: boolean;
  style: React.CSSProperties;
  onEnter?: () => void;
}

/**
 * Campo de NCM / CFOP / CEST com busca enquanto digita (código ou descrição).
 * NCM e CFOP: API da Focus NFe. CEST: tabela oficial (Conv. ICMS 142/18) — com NCM informado,
 * lista só os CESTs dele. Embaixo do NCM mostra a descrição e se ele exige CEST.
 */
export default function FiscalCodeInput({ kind, value, onChange, ncm, placeholder, disabled, style, onEnter }: Props) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<FiscalLookupItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(-1);
  const [ncmInfo, setNcmInfo] = useState<NcmInfo | null>(null);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const ncmDigits = digits(ncm ?? '');

  // Busca (debounce) — só com o campo aberto (digitando/focado)
  useEffect(() => {
    if (!open) return;
    const q = value.trim();
    const isCode = /^[\d.\s-]*$/.test(q);
    const ready = kind === 'cest'
      ? (q === '' ? ncmDigits.length === 8 : isCode ? digits(q).length >= MIN_CODE.cest : q.length >= 3)
      : (isCode ? digits(q).length >= MIN_CODE[kind] : q.length >= 3);
    if (!ready) { setItems([]); setTotal(0); setError(''); return; }
    const id = ++seq.current;
    setLoading(true);
    const t = window.setTimeout(async () => {
      try {
        const r = kind === 'ncm' ? await fiscalApi.lookupNcm(q)
          : kind === 'cfop' ? await fiscalApi.lookupCfop(q)
          : await fiscalApi.lookupCest(q, ncmDigits.length === 8 ? ncmDigits : undefined);
        if (id !== seq.current) return;
        setItems(r.items); setTotal(r.total); setError(''); setActive(-1);
      } catch (e: any) {
        if (id === seq.current) { setItems([]); setTotal(0); setError(e.message); }
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [value, open, kind, ncmDigits]);

  // NCM completo → descrição + CEST vinculado
  useEffect(() => {
    if (kind !== 'ncm') return;
    const c = digits(value);
    if (c.length !== 8) { setNcmInfo(null); return; }
    let alive = true;
    fiscalApi.ncmInfo(c).then((r) => alive && setNcmInfo(r)).catch(() => alive && setNcmInfo(null));
    return () => { alive = false; };
  }, [kind, value]);

  // Fecha ao clicar fora
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  function pick(it: FiscalLookupItem) {
    onChange(kind === 'cest' ? fmtCest(it.codigo) : kind === 'ncm' ? fmtNcm(it.codigo) : it.codigo);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); setOpen(true); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') {
      if (open && active >= 0 && items[active]) { e.preventDefault(); pick(items[active]); }
      else onEnter?.();
    } else if (e.key === 'Escape') setOpen(false);
  }

  const hint = kind === 'ncm' ? 'Código ou descrição (ex.: cerveja)'
    : kind === 'cfop' ? 'Código ou descrição (ex.: venda)'
    : ncmDigits.length === 8 ? 'Clique para ver os CEST do NCM' : 'Código ou descrição';

  return (
    <div ref={box} style={{ position: 'relative' }}>
      <input value={value} disabled={disabled} placeholder={placeholder ?? hint} autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onKeyDown={onKeyDown} style={style} />

      {open && !disabled && (loading || error || items.length > 0) && (
        <div style={{ position: 'absolute', zIndex: 50, top: '100%', left: 0, right: 0, minWidth: 320, marginTop: 2,
          background: '#fff', border: '1px solid #d6d9e0', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.12)',
          maxHeight: 280, overflowY: 'auto' }}>
          {loading && <div style={{ padding: '8px 12px', fontSize: 12, color: '#999' }}>Buscando…</div>}
          {error && <div style={{ padding: '8px 12px', fontSize: 12, color: BRAND.red }}>{error}</div>}
          {!loading && items.map((it, i) => (
            <button key={it.codigo} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)}
              onMouseEnter={() => setActive(i)}
              style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', borderBottom: '1px solid #f1f2f4',
                background: i === active ? '#f3f6fb' : '#fff', padding: '7px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>
              <span style={{ fontFamily: 'monospace', fontWeight: 700, color: BRAND.navy, marginRight: 8 }}>
                {kind === 'cest' ? fmtCest(it.codigo) : kind === 'ncm' ? fmtNcm(it.codigo) : it.codigo}
              </span>
              {kind === 'ncm' && (
                <span style={{ fontSize: 10, fontWeight: 700, borderRadius: 999, padding: '1px 6px', marginRight: 6,
                  background: it.temCest ? '#fff4e5' : '#eef7ee', color: it.temCest ? '#a35a00' : '#2d7a3a' }}>
                  {it.temCest ? 'tem CEST' : 'sem CEST'}
                </span>
              )}
              <span style={{ fontSize: 12, color: '#555' }}>{it.descricao}</span>
              {kind === 'cest' && it.segmento && <div style={{ fontSize: 10, color: '#999' }}>{it.segmento}</div>}
            </button>
          ))}
          {!loading && total > items.length && (
            <div style={{ padding: '6px 12px', fontSize: 11, color: '#999' }}>
              Mostrando {items.length} de {total} — refine a busca
            </div>
          )}
        </div>
      )}

      {kind === 'ncm' && ncmInfo && (
        <div style={{ fontSize: 11, marginTop: 4, lineHeight: 1.4, color: ncmInfo.existe ? '#666' : BRAND.red }}>
          {ncmInfo.existe ? ncmInfo.descricao : 'NCM não encontrado na tabela da Focus NFe — confira o código.'}
          <div style={{ fontWeight: 700, color: ncmInfo.temCest ? '#a35a00' : '#2d7a3a' }}>
            {ncmInfo.temCest
              ? `Possui CEST vinculado (${ncmInfo.cests.length}) — informe o CEST se houver ICMS-ST`
              : 'Sem CEST vinculado — o CEST pode ficar vazio'}
          </div>
        </div>
      )}
      {kind === 'cest' && ncmDigits.length === 8 && !value.trim() && open && !loading && items.length === 0 && !error && (
        <div style={{ fontSize: 11, marginTop: 4, color: '#2d7a3a', fontWeight: 700 }}>
          O NCM {fmtNcm(ncmDigits)} não tem CEST vinculado — deixe em branco.
        </div>
      )}
    </div>
  );
}
