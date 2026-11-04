import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv, Plugin} from 'vite';
import compression from 'vite-plugin-compression';
import crypto from 'crypto';

// ─── Local API Dev Server Plugin ─────────────────────────────────────────────
// Replicates the Vercel serverless functions locally so that features like
// profile photo upload (Cloudinary signing) work on localhost without needing
// a separate server process.
function localApiPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        // ── POST /api/v1/cloudinary/sign ──────────────────────────────────
        if (req.method === 'POST' && req.url === '/api/v1/cloudinary/sign') {
          let body = '';
          req.on('data', (chunk: Buffer) => { body += chunk; });
          req.on('end', () => {
            try {
              const { paramsToSign } = JSON.parse(body || '{}');
              if (!paramsToSign || typeof paramsToSign !== 'object') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing paramsToSign' }));
                return;
              }

              // Load Cloudinary credentials from env (account 1 or fallback)
              const cloudName = env.CLOUDINARY_CLOUD_NAME_1 || env.CLOUDINARY_CLOUD_NAME || env.VITE_CLOUDINARY_CLOUD_NAME || '';
              const apiKey    = env.CLOUDINARY_API_KEY_1    || env.CLOUDINARY_API_KEY    || '';
              const apiSecret = env.CLOUDINARY_API_SECRET_1 || env.CLOUDINARY_API_SECRET || '';

              if (!cloudName || !apiKey || !apiSecret) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  error: 'Cloudinary credentials not found. Check CLOUDINARY_CLOUD_NAME_1, CLOUDINARY_API_KEY_1, CLOUDINARY_API_SECRET_1 in .env.local'
                }));
                return;
              }

              // Generate SHA-1 signature (same algorithm as Vercel function)
              const sortedParams = Object.keys(paramsToSign)
                .sort()
                .map((k: string) => `${k}=${paramsToSign[k]}`)
                .join('&');

              const signature = crypto
                .createHash('sha1')
                .update(sortedParams + apiSecret)
                .digest('hex');

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                signature,
                apiKey,
                cloudName,
                timestamp: paramsToSign.timestamp,
                accountIndex: 1,
              }));
            } catch (err: any) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message || 'Internal error' }));
            }
          });
          return; // handled
        }

        next();
      });
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss(), compression({ algorithm: 'gzip', ext: '.gz' }), localApiPlugin(env)],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: false,
      allowedHosts: true,
    },
    build: {
      // Raise the chunk-size warning threshold to 1000 KB so we see only real outliers.
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          manualChunks: (id) => {
            // ── Heavy third-party libs → their own cached chunks ──────────────────
            // xlsx / jspdf / html2canvas are only used inside lazy-loaded pages
            // so they already get their own async chunks from dynamic import().
            // We still name them so they're long-term-cacheable across deploys.
            if (id.includes('node_modules/xlsx'))             return 'xlsx';
            if (id.includes('node_modules/jspdf'))            return 'jspdf';
            if (id.includes('node_modules/html2canvas'))      return 'html2canvas';
            if (id.includes('node_modules/recharts'))         return 'recharts';
            // motion is used in Login.tsx (eagerly loaded) so it ends up in the
            // initial bundle - split it so it downloads in parallel with the app.
            if (id.includes('node_modules/motion'))           return 'motion';
            if (id.includes('node_modules/dompurify'))        return 'dompurify';
            // Split @google/genai away from the main Firebase chunk
            if (id.includes('node_modules/@google/genai'))    return 'genai';
            // Keep all Firebase modules together in one cacheable chunk
            if (id.includes('node_modules/firebase') ||
                id.includes('node_modules/@firebase'))        return 'firebase';
            // React + router → tiny, stable chunk that rarely changes
            if (id.includes('node_modules/react') ||
                id.includes('node_modules/react-dom') ||
                id.includes('node_modules/react-router'))     return 'react-vendor';
          },
        },
      },
    },
  };
});
