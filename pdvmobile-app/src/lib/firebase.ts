// Login com Google — mesmas contas cadastradas no Admin. O Firebase é carregado sob demanda.
const config = {
  apiKey:     import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:  import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId:      import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseEnabled = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

async function load() {
  const [{ initializeApp, getApps }, auth] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
  const app = getApps()[0] ?? initializeApp(config);
  return { auth, instance: auth.getAuth(app) };
}

export async function signInWithGoogle(): Promise<string> {
  if (!firebaseEnabled) throw new Error('Login com Google não está configurado.');
  const { auth, instance } = await load();
  const provider = new auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' }); // aparelhos compartilhados
  const result = await auth.signInWithPopup(instance, provider);
  return result.user.getIdToken();
}

export async function googleSignOut(): Promise<void> {
  if (!firebaseEnabled) return;
  try { const { auth, instance } = await load(); await auth.signOut(instance); } catch { /* sem rede */ }
}
