import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';

/**
 * Serves the Vercel-style functions in /api during `vite dev`, so the whole app
 * (including the Gemini proxy) runs locally with one command.
 */
function devApi() {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        const match = url.pathname.match(/^\/api\/([a-z-]+)$/);
        if (!match) return next();
        try {
          const mod = await server.ssrLoadModule(`/api/${match[1]}.js`);
          const handler = mod[req.method];
          if (!handler) {
            res.statusCode = 405;
            return res.end();
          }
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
          const request = new Request(url.href, {
            method: req.method,
            headers,
            body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
          });
          const response = await handler(request);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          server.config.logger.error(String(err?.stack || err));
          res.statusCode = 500;
          res.end('{"error":"dev api crashed"}');
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Make server-only vars (GEMINI_API_KEY, SESSION_SECRET, ...) visible to the dev API.
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''));
  return {
    plugins: [tailwindcss(), devApi()],
    build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  };
});
