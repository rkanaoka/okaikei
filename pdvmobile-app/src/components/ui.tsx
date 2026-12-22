import React, { useEffect } from 'react';
import { C, FONT, RADIUS, SHADOW } from '../theme';
import { IconClose } from './Icons';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({ children, variant = 'primary', full, small, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; full?: boolean; small?: boolean }) {
  const styles: Record<Variant, React.CSSProperties> = {
    primary:   { background: C.primary, color: '#fff', boxShadow: SHADOW.button },
    secondary: { background: C.primarySoft, color: C.primaryDark },
    ghost:     { background: C.surface, color: C.text, border: `1.5px solid ${C.border}` },
    danger:    { background: '#FDECEC', color: C.danger },
  };
  return (
    <button type="button" {...rest} style={{
      border: 'none', borderRadius: RADIUS.pill, fontFamily: FONT, fontWeight: 600, cursor: 'pointer',
      minHeight: small ? 40 : 52, padding: small ? '0 16px' : '0 24px', fontSize: small ? 13 : 15,
      width: full ? '100%' : undefined, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
      ...styles[variant], ...rest.style,
    }}>{children}</button>
  );
}

export const inputStyle: React.CSSProperties = {
  width: '100%', minHeight: 50, border: `1.5px solid ${C.border}`, borderRadius: RADIUS.md, padding: '0 14px',
  fontSize: 16, background: C.surface, color: C.text, outline: 'none', // 16px evita zoom automático no iPhone
};

export const card: React.CSSProperties = { background: C.surface, borderRadius: RADIUS.lg, boxShadow: SHADOW.card, padding: 16 };

export function Chip({ children, color = '#6B6B6B', bg = '#F1F1F1' }: { children: React.ReactNode; color?: string; bg?: string }) {
  return <span style={{ fontSize: 11, fontWeight: 600, color, background: bg, borderRadius: RADIUS.pill, padding: '4px 10px', whiteSpace: 'nowrap' }}>{children}</span>;
}

/** Chave liga/desliga com alvo de toque ≥ 40 px. */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      style={{ background: 'none', border: 'none', padding: '8px 0 8px 8px', cursor: disabled ? 'default' : 'pointer', flexShrink: 0, opacity: disabled ? .5 : 1 }}>
      <span style={{ display: 'block', width: 46, height: 26, borderRadius: RADIUS.pill, position: 'relative',
        background: checked ? C.success : '#D6D6D6', transition: 'background .15s' }}>
        <span style={{ position: 'absolute', top: 3, left: checked ? 23 : 3, width: 20, height: 20, borderRadius: '50%',
          background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transition: 'left .15s' }} />
      </span>
    </button>
  );
}

export function ErrorBox({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <div role="alert" style={{ background: '#FDECEC', color: C.danger, borderRadius: RADIUS.md, padding: '10px 14px', fontSize: 13, fontWeight: 500 }}>{children}</div>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ textAlign: 'center', color: C.textMuted, padding: '48px 16px', fontSize: 14 }}>{children}</div>;
}

/** Folha inferior no celular; janela centralizada no tablet. */
export function Sheet({ title, onClose, children, footer }:
  { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);
  return (
    <div onClick={(e) => e.target === e.currentTarget && onClose()} style={{
      position: 'fixed', inset: 0, background: 'rgba(31,31,31,.45)', zIndex: 100, display: 'flex',
      alignItems: 'flex-end', justifyContent: 'center', animation: 'bdg-fade .2s ease',
    }}>
      <div role="dialog" aria-modal="true" aria-label={title} style={{
        background: C.bg, width: '100%', maxWidth: 560, maxHeight: '92dvh', display: 'flex', flexDirection: 'column',
        borderRadius: `${RADIUS.lg}px ${RADIUS.lg}px 0 0`, animation: 'bdg-slide-up .22s ease',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 18px 8px' }}>
          <h2 style={{ fontSize: 18, fontWeight: 700 }}>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" style={{ background: 'none', border: 'none', width: 44, height: 44, cursor: 'pointer', color: C.textMuted }}>
            <IconClose />
          </button>
        </div>
        <div style={{ overflowY: 'auto', padding: '8px 18px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
        {footer && <div style={{ padding: '12px 18px calc(16px + env(safe-area-inset-bottom))', background: C.surface, boxShadow: SHADOW.floating }}>{footer}</div>}
      </div>
    </div>
  );
}
