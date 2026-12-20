// VELZX-WEB-SPIDER — local HTTP API (127.0.0.1) so Hermes can control the crawler and read results.
import { createServer } from 'node:http';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SpiderEngine } from './engine.js';
import { ROOT } from './katana.js';

const PORT = Number(process.env.SPIDER_PORT || 8787);
const HOST = '127.0.0.1';

export function startApi({ port = PORT, dbPath } = {}) {
  const engine = new SpiderEngine({ dbPath });

  const json = (res, status, body) => {
    const data = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
    res.end(data);
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e6) { req.destroy(); reject(new Error('body too large')); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });

  const server = createServer(async (req, res) => {
    try {
      const u = new URL(req.url, `http://${HOST}:${port}`);
      const p = u.pathname;
      if (req.method === 'GET' && p === '/health') return json(res, 200, { ok: true, service: 'velzx-web-spider', active: engine.active.size });

      if (req.method === 'POST' && p === '/runs') {
        const b = await readBody(req);
        if (!b.url || !/^https?:\/\//i.test(b.url)) return json(res, 400, { error: 'url required (http/https)' });
        const r = engine.startRun({ url: b.url, depth: b.depth ?? 2, maxPages: b.maxPages ?? 200, rateLimit: b.rateLimit ?? 10, userAgent: b.userAgent, concurrency: b.concurrency ?? 5 });
        return json(res, 201, { run: r });
      }

      if (req.method === 'GET' && p === '/runs') return json(res, 200, { runs: engine.listRuns(Number(u.searchParams.get('limit') || 20)) });

      let m;
      if ((m = /^\/runs\/([\w-]+)$/.exec(p)) && req.method === 'GET') {
        const run = engine.runByPublicId(m[1]);
        if (!run) return json(res, 404, { error: 'run not found' });
        return json(res, 200, { run, stats: engine.stats(run.id) });
      }
      if ((m = /^\/runs\/([\w-]+)\/(stats|pages|search|export|pause|resume|stop)$/.exec(p))) {
        const run = engine.runByPublicId(m[1]);
        if (!run) return json(res, 404, { error: 'run not found' });
        const action = m[2];
        if (action === 'stats' && req.method === 'GET') return json(res, 200, engine.stats(run.id));
        if (action === 'pages' && req.method === 'GET') {
          const limit = Math.min(Number(u.searchParams.get('limit') || 50), 500);
          const offset = Number(u.searchParams.get('offset') || 0);
          const status = u.searchParams.get('status') ? Number(u.searchParams.get('status')) : null;
          const pages = engine.pages(run.id, { limit, offset, status });
          return json(res, 200, { count: pages.length, offset, limit, pages });
        }
        if (action === 'search' && req.method === 'GET') {
          const term = u.searchParams.get('q') || '';
          const limit = Math.min(Number(u.searchParams.get('limit') || 25), 200);
          return json(res, 200, { q: term, results: engine.search(run.id, term, limit) });
        }
        if (action === 'export' && (req.method === 'GET' || req.method === 'POST')) {
          const format = (u.searchParams.get('format') || 'json').toLowerCase();
          const body = await (req.method === 'POST' ? readBody(req).catch(() => ({})) : Promise.resolve({}));
          const fmt = (body.format || format);
          const pages = engine.pages(run.id, { limit: Number(body.limit || u.searchParams.get('limit') || 10000), status: null });
          let data, type = 'application/json', ext = 'json';
          if (fmt === 'csv') {
            const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
            data = 'url,status_code,title,depth,content_length\n' + pages.map(pg => [pg.url, pg.status_code, pg.title, pg.depth, pg.content_length].map(esc).join(',')).join('\n');
            type = 'text/csv'; ext = 'csv';
          } else if (fmt === 'jsonl') {
            data = pages.map(pg => JSON.stringify(pg)).join('\n'); type = 'application/x-ndjson'; ext = 'jsonl';
          } else { data = JSON.stringify(pages, null, 2); }
          const outDir = join(ROOT, 'data', 'exports'); mkdirSync(outDir, { recursive: true });
          const fname = `${run.public_id}.${ext}`;
          writeFileSync(join(outDir, fname), data);
          return json(res, 200, { run: run.public_id, format: fmt, count: pages.length, file: join('data', 'exports', fname), content: data.slice(0, 200000), truncated: data.length > 200000 });
        }
        if (['pause', 'resume', 'stop'].includes(action) && req.method === 'POST') {
          const ok = engine[action](run.id);
          return json(res, ok ? 200 : 409, { ok, action, run: run.public_id, status: engine.stats(run.id).status });
        }
      }
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      return json(res, 500, { error: e.message });
    }
  });

  server.listen(port, HOST);
  return { server, engine };
}

if (process.argv[1] && process.argv[1].endsWith('api.js')) {
  const { engine } = startApi();
  console.log(JSON.stringify({ api: `http://${HOST}:${PORT}`, health: `http://${HOST}:${PORT}/health` }));
  process.on('SIGINT', () => { engine.close(); process.exit(0); });
}