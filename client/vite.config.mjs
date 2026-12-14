import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'REACT_APP_');
  // Deployment environment comes from Vercel, never a browser flag or hostname alone.
  env.REACT_APP_DEPLOYMENT_ENV = process.env.VERCEL_ENV || '';
  return {
    plugins: [react()],
    define: Object.fromEntries(['REACT_APP_API_BASE_URL', 'REACT_APP_CLIENT_URL', 'REACT_APP_WHATSAPP_NUMBER', 'REACT_APP_GA_MEASUREMENT_ID', 'REACT_APP_ANALYTICS_ENABLED', 'REACT_APP_CLOUDFLARE_WEB_ANALYTICS_TOKEN', 'REACT_APP_META_PIXEL_ID', 'REACT_APP_META_PIXEL_ENABLED', 'REACT_APP_META_PIXEL_CONSENT_MODE', 'REACT_APP_META_CAPI_ENABLED', 'REACT_APP_DEPLOYMENT_ENV'].map(key => [`process.env.${key}`, JSON.stringify((key === 'REACT_APP_API_BASE_URL' ? '' : env[key]) || '')])),
    server: { port: 3000, proxy: { '/api': 'http://localhost:5001' } },
    build: { outDir: 'build', sourcemap: false },
  };
});
