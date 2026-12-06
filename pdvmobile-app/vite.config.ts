import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Em desenvolvimento o Vite faz o papel do nginx da VPS: /api/* → backend local /pdv-mobile/*,
// acrescentando a x-api-key (que nunca vai para o navegador).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    server: {
      port: 5177,
      proxy: {
        '/api': {
          target: env.LOCAL_BACKEND_URL || 'http://localhost:3001',
          changeOrigin: true,
          rewrite: (p: string) => p.replace(/^\/api/, '/pdv-mobile'),
          headers: { 'x-api-key': env.LOCAL_API_KEY || '' },
        },
      },
    },
  };
});
