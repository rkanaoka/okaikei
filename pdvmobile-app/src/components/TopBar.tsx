import React from 'react';
import { useNavigate } from 'react-router-dom';
import { APP_MAX_WIDTH, C, iconButton } from '../theme';
import { useSession } from '../lib/session';
import { clock } from '../lib/format';
import { IconBack } from './Icons';

export default function TopBar({ title, subtitle, back, action }: { title: string; subtitle?: string; back?: string; action?: React.ReactNode }) {
  const navigate = useNavigate();
  const { session, secondsLeft, logout } = useSession();
  const warning = secondsLeft <= 5 * 60;
  return (
    <header style={{ maxWidth: APP_MAX_WIDTH, margin: '0 auto', padding: 'calc(14px + env(safe-area-inset-top)) 16px 8px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12, color: C.textMuted, marginBottom: 10 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>PDV Mobile · {session?.user.name}</span>
        <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexShrink: 0 }}>
          <span title="Tempo restante da sessão" style={{ fontWeight: 600, color: warning ? C.danger : C.textMuted }}>⏱ {clock(secondsLeft)}</span>
          <button type="button" onClick={() => logout()} style={{ background: 'none', border: 'none', color: C.primaryDark, fontWeight: 600, cursor: 'pointer', fontSize: 12, minHeight: 32 }}>Sair</button>
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {back && <button type="button" aria-label="Voltar" style={iconButton} onClick={() => navigate(back)}><IconBack /></button>}
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.25 }}>{title}</h1>
          {subtitle && <div style={{ fontSize: 13, color: C.textMuted }}>{subtitle}</div>}
        </div>
        {action}
      </div>
      {warning && secondsLeft > 0 && (
        <div style={{ marginTop: 10, background: '#FFF4E5', color: '#8A5300', borderRadius: 12, padding: '8px 12px', fontSize: 12, fontWeight: 600 }}>
          A sessão expira em {clock(secondsLeft)}. Conclua a operação atual; depois será preciso entrar de novo.
        </div>
      )}
    </header>
  );
}
