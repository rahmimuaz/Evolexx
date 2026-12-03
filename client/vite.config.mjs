import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'REACT_APP_');
  return {
    plugins: [react()],
    define: Object.fromEntries(['REACT_APP_API_BASE_URL', 'REACT_APP_CLIENT_URL', 'REACT_APP_WHATSAPP_NUMBER'].map(key => [`process.env.${key}`, JSON.stringify((key === 'REACT_APP_API_BASE_URL' ? '' : env[key]) || '')])),
    server: { port: 3000, proxy: { '/api': 'http://localhost:5001' } },
    build: { outDir: 'build', sourcemap: false },
  };
});
