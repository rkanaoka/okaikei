import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, readSession, Session, SESSION_KEY, setUnauthorizedHandler } from './api';
import { googleSignOut } from './firebase';

interface SessionState {
  session: Session | null;
  /** Aviso mostrado na tela de login (ex.: sessão expirada). */
  notice: string;
  /** Segundos restantes da sessão de 60 minutos. */
  secondsLeft: number;
  start: (s: Session) => void;
  logout: (notice?: string) => void;
}

const Ctx = createContext<SessionState | null>(null);
const left = (s: Session | null) => (s ? Math.max(0, Math.floor((new Date(s.expiresAt).getTime() - Date.now()) / 1000)) : 0);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(readSession);
  const [notice, setNotice] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(() => left(readSession()));

  const logout = useCallback((msg = '') => {
    try { localStorage.removeItem(SESSION_KEY); } catch { /* armazenamento indisponível */ }
    void googleSignOut();
    setSession(null);
    setNotice(msg);
  }, []);

  const start = useCallback((s: Session) => {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch { /* segue só em memória */ }
    setNotice('');
    setSecondsLeft(left(s));
    setSession(s);
  }, []);

  useEffect(() => { setUnauthorizedHandler((m) => logout(m)); }, [logout]);

  // Confirma no servidor que a sessão guardada ainda vale (usuário desativado, etc.) e atualiza as
  // permissões do usuário (ex.: "PDV Mobile – Cardápio" concedida depois do login)
  useEffect(() => {
    if (!readSession()) return;
    api.me().then((me) => {
      const s = readSession();
      if (!s) return;
      const next = { ...s, user: { ...s.user, canEditMenu: !!me.canEditMenu } };
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(next)); } catch { /* segue só em memória */ }
      setSession(next);
    }).catch(() => {});
  }, []);

  // Expiração fixa de 60 min: confere a cada segundo (e ao voltar para a aba)
  useEffect(() => {
    if (!session) return;
    const tick = () => {
      const s = left(session);
      setSecondsLeft(s);
      if (s <= 0) logout('Sua sessão de 60 minutos expirou. Entre novamente.');
    };
    tick();
    const t = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [session, logout]);

  return <Ctx.Provider value={{ session, notice, secondsLeft, start, logout }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession fora do SessionProvider');
  return v;
}
