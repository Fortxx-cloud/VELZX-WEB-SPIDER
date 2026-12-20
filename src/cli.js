#!/usr/bin/env node
// VELZX-WEB-SPIDER — CLI. Thin layer over the engine; the crawl itself is katana (upstream).
import { SpiderEngine } from '../src/engine.js';
import { renderFrame, runTui } from '../src/tui.js';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/katana.js';

const argv = process.argv.slice(2);
const cmd = argv[0] || 'help';
const flag = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  if (i === -1) return dflt;
  const v = argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};

function usage() {
  console.log(`VELZX-WEB-SPIDER (engine: projectdiscovery/katana, MIT)

  spider run <url> [--depth 2] [--max-pages 200] [--rate 10] [--tui] [--wait]
  spider api   [--port 8787]
  spider runs
  spider stats  <public_id>
  spider pages  <public_id> [--limit 50] [--status 200]
  spider search <public_id> <query...>
  spider export <public_id> [--format json|csv|jsonl]
`);
}

async function main() {
  if (cmd === 'help' || cmd === '-h' || cmd === '--help') return usage();

  if (cmd === 'api') {
    const port = Number(flag('port', process.env.SPIDER_PORT || 8787));
    const { engine } = await import('../src/api.js').then(m => m.startApi({ port }));
    console.log(`VELZX-WEB-SPIDER API listening on http://127.0.0.1:${port}`);
    process.on('SIGINT', () => { engine.close(); process.exit(0); });
    return;
  }

  const engine = new SpiderEngine();

  if (cmd === 'run') {
    const url = argv[1];
    if (!url) { console.error('url required'); process.exit(2); }
    const r = engine.startRun({
      url,
      depth: Number(flag('depth', 2)),
      maxPages: Number(flag('max-pages', 200)),
      rateLimit: Number(flag('rate', 10)),
      concurrency: Number(flag('concurrency', 5)),
      userAgent: flag('ua', undefined),
    });
    console.log(`run ${r.publicId} pid=${r.pid} jsonl=${r.outFile}`);
    if (flag('tui', false)) {
      await runTui({ engine, runId: r.runId, once: !process.stdout.isTTY });
      return engine.close();
    }
    await new Promise((resolve) => {
      engine.on('exit', () => resolve());
      engine.on('page', ({ page }) => { if (!process.env.SPIDER_QUIET) console.log(`${page.statusCode ?? '---'} ${page.url}`); });
      if (!flag('wait', false) && process.stdout.isTTY) resolve();
    });
    const s = engine.stats(r.runId);
    console.log(renderFrame({ url, stats: s, pages: engine.pages(r.runId, { limit: 10 }) }, 0));
    return engine.close();
  }

  if (cmd === 'runs') {
    for (const r of engine.listRuns(20)) console.log(`${r.public_id}  ${r.status.padEnd(8)} ${r.started_at}  ${r.start_url}`);
    return engine.close();
  }

  const run = argv[1] ? engine.runByPublicId(argv[1]) : null;
  if (['stats', 'pages', 'search', 'export'].includes(cmd)) {
    if (!run) { console.error('run not found'); process.exit(2); }
    if (cmd === 'stats') console.log(JSON.stringify(engine.stats(run.id), null, 2));
    if (cmd === 'pages') {
      const rows = engine.pages(run.id, { limit: Number(flag('limit', 50)), status: flag('status', null) ? Number(flag('status')) : null });
      for (const p of rows) console.log(`${p.status_code ?? '---'} ${String(p.depth).padEnd(2)} ${p.url}`);
    }
    if (cmd === 'search') {
      const term = argv.slice(2).filter(a => !a.startsWith('--')).join(' ');
      const res = engine.search(run.id, term, Number(flag('limit', 25)));
      for (const r of res) console.log(`${r.status_code ?? '---'} ${r.url}\n    ${r.snippet}`);
      console.log(`(${res.length} hasil)`);
    }
    if (cmd === 'export') {
      const fmt = String(flag('format', 'json'));
      const rows = engine.pages(run.id, { limit: Number(flag('limit', 10000)) });
      const outDir = join(ROOT, 'data', 'exports'); mkdirSync(outDir, { recursive: true });
      let file, data;
      if (fmt === 'csv') {
        const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        data = 'url,status_code,title,depth,content_length\n' + rows.map(p => [p.url, p.status_code, p.title, p.depth, p.content_length].map(esc).join(',')).join('\n');
        file = join(outDir, `${run.public_id}.csv`);
      } else if (fmt === 'jsonl') {
        data = rows.map(p => JSON.stringify(p)).join('\n'); file = join(outDir, `${run.public_id}.jsonl`);
      } else {
        data = JSON.stringify(rows, null, 2); file = join(outDir, `${run.public_id}.json`);
      }
      writeFileSync(file, data);
      console.log(`${rows.length} baris → ${file}`);
    }
    return engine.close();
  }

  usage();
  process.exit(2);
}

main().catch((e) => { console.error('ERROR', e.message); process.exit(1); });