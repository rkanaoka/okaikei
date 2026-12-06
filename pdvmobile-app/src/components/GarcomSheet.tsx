import React, { useCallback, useEffect, useRef, useState } from 'react';
import { C, RADIUS, SHADOW } from '../theme';
import { Button, ErrorBox, Sheet } from './ui';

/**
 * Pede o código de 3 dígitos do garçom antes de uma operação. A conferência é feita no servidor,
 * junto com a própria operação: se o código (ou a operação) for recusado, o erro aparece aqui.
 */
export default function GarcomSheet({ title, description, confirmLabel = 'Confirmar', onClose, onConfirm }: {
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);

  const press = useCallback((d: string) => { setError(''); setCode((c) => (c.length < 3 ? c + d : c)); }, []);
  const erase = useCallback(() => { setError(''); setCode((c) => c.slice(0, -1)); }, []);

  async function submit() {
    if (code.length !== 3 || busyRef.current) return; // evita enviar a operação duas vezes
    busyRef.current = true; setBusy(true); setError('');
    try {
      await onConfirm(code);
    } catch (e: any) {
      setError(e.message); setCode('');
    } finally {
      busyRef.current = false; setBusy(false);
    }
  }

  // Teclado físico (tablet com teclado / testes)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') erase();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [press, erase]);

  const key: React.CSSProperties = {
    minHeight: 58, fontSize: 22, fontWeight: 600, background: C.surface, border: 'none', borderRadius: RADIUS.md,
    boxShadow: SHADOW.card, cursor: 'pointer', color: C.text,
  };

  return (
    <Sheet title={title} onClose={busy ? () => {} : onClose}
      footer={<Button full onClick={submit} disabled={code.length !== 3 || busy}>{busy ? 'Aguarde…' : confirmLabel}</Button>}>
      <div style={{ fontSize: 14, color: C.textMuted }}>{description}</div>
      <div style={{ fontSize: 12, fontWeight: 600, textAlign: 'center' }}>Código do garçom</div>
      <div aria-label={`${code.length} de 3 dígitos`} style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
        {[0, 1, 2].map((i) => (
          <div key={i} style={{ width: 52, height: 60, borderRadius: RADIUS.md, background: C.surface, border: `2px solid ${code.length === i ? C.primary : C.border}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 700 }}>
            {code[i] ? '•' : ''}
          </div>
        ))}
      </div>
      <ErrorBox>{error}</ErrorBox>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, maxWidth: 320, width: '100%', margin: '0 auto' }}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" style={key} disabled={busy} onClick={() => press(d)}>{d}</button>)}
        <button type="button" style={{ ...key, fontSize: 13 }} disabled={busy} onClick={() => setCode('')}>Limpar</button>
        <button type="button" style={key} disabled={busy} onClick={() => press('0')}>0</button>
        <button type="button" style={key} disabled={busy} onClick={erase} aria-label="Apagar">⌫</button>
      </div>
    </Sheet>
  );
}
