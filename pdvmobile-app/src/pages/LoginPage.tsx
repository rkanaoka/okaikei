import React, { useState } from 'react';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { firebaseEnabled, signInWithGoogle } from '../lib/firebase';
import { C, PAGE_BACKGROUND } from '../theme';
import { Button, card, ErrorBox, inputStyle } from '../components/ui';

export default function LoginPage() {
  const { start, notice } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'' | 'senha' | 'google'>('');
  const [error, setError] = useState('');

  async function run(kind: 'senha' | 'google') {
    setBusy(kind); setError('');
    try {
      start(kind === 'senha' ? await api.login(username.trim(), password) : await api.loginGoogle(await signInWithGoogle()));
    } catch (e: any) {
      setError(e?.code === 'auth/popup-closed-by-user' ? '' : e.message);
    } finally { setBusy(''); }
  }

  return (
    <main style={{ minHeight: '100dvh', background: PAGE_BACKGROUND, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ ...card, width: '100%', maxWidth: 400, padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 40 }} aria-hidden="true">🧾</div>
          <h1 style={{ fontSize: 22, fontWeight: 700 }}>Bodogami PDV Mobile</h1>
          <p style={{ fontSize: 13, color: C.textMuted }}>Use o mesmo usuário do sistema. A sessão dura 60 minutos.</p>
        </div>
        {notice && !error && <div style={{ background: '#FFF4E5', color: '#8A5300', borderRadius: 12, padding: '10px 14px', fontSize: 13 }}>{notice}</div>}
        <ErrorBox>{error}</ErrorBox>
        <form onSubmit={(e) => { e.preventDefault(); void run('senha'); }} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input style={inputStyle} placeholder="Usuário" aria-label="Usuário" autoComplete="username" autoCapitalize="none" autoCorrect="off"
            value={username} onChange={(e) => setUsername(e.target.value)} />
          <input style={inputStyle} placeholder="Senha" aria-label="Senha" type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} />
          <Button full type="submit" disabled={!username || !password || !!busy}>{busy === 'senha' ? 'Entrando…' : 'Entrar'}</Button>
        </form>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: C.textMuted, fontSize: 12 }}>
          <span style={{ flex: 1, height: 1, background: C.border }} />ou<span style={{ flex: 1, height: 1, background: C.border }} />
        </div>
        <Button full variant="ghost" disabled={!firebaseEnabled || !!busy} onClick={() => run('google')}>
          {busy === 'google' ? 'Entrando…' : firebaseEnabled ? 'Entrar com Google' : 'Login Google não configurado'}
        </Button>
      </div>
    </main>
  );
}
