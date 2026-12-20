import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, q } from '../src/db.js';
import { parseKatanaLine, parseJsonl, titleFromBody } from '../src/extract.js';
import { buildArgs } from '../src/katana.js';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'spider-db-')), 'test.db');

test('migrations create the expected tables and FTS index', () => {
  const path = tmpDb();
  const db = openDb(path);
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  for (const t of ['runs', 'pages', 'edges', 'queue', 'events', 'pages_fts', '_migrations']) {
    assert.ok(names.includes(t), `missing table ${t}`);
  }
  db.close();
  rmSync(join(path, '..'), { recursive: true, force: true });
});

test('a run can be created and its status updated', () => {
  const path = tmpDb();
  const db = openDb(path);
  const run = q.createRun(db, { url: 'https://example.test/', depth: 2, maxPages: 10, rateLimit: 5 });
  assert.match(run.public_id, /^run_/);
  assert.equal(run.status, 'running');
  q.setRunStatus(db, run.id, 'done', { finished_at: '2026-01-01T00:00:00Z' });
  const after = db.prepare('SELECT status, finished_at FROM runs WHERE id=?').get(run.id);
  assert.equal(after.status, 'done');
  assert.equal(after.finished_at, '2026-01-01T00:00:00Z');
  db.close();
  rmSync(join(path, '..'), { recursive: true, force: true });
});

test('pages upsert (same url twice keeps one row) and feed the FTS index', () => {
  const path = tmpDb();
  const db = openDb(path);
  const run = q.createRun(db, { url: 'https://e.test/', depth: 1, maxPages: 5, rateLimit: 5 });
  q.insertPage(db, run.id, { url: 'https://e.test/a', statusCode: 200, title: 'Alpha', depth: 0, body: 'unique needletoken here' });
  q.insertPage(db, run.id, { url: 'https://e.test/a', statusCode: 201, title: 'Alpha v2', depth: 0, body: 'unique needletoken here' });
  const rows = db.prepare('SELECT url,status_code,title FROM pages WHERE run_id=?').all(run.id);
  assert.equal(rows.length, 1, 'upsert must not duplicate the page');
  assert.equal(rows[0].status_code, 201);
  const hits = q.search(db, run.id, 'needletoken');
  assert.equal(hits.length, 1);
  assert.match(hits[0].snippet, /needletoken/);
  db.close();
  rmSync(join(path, '..'), { recursive: true, force: true });
});

test('search survives FTS query-syntax input instead of throwing', () => {
  const path = tmpDb();
  const db = openDb(path);
  const run = q.createRun(db, { url: 'https://e.test/', depth: 1, maxPages: 5, rateLimit: 5 });
  q.insertPage(db, run.id, { url: 'https://e.test/kaos-polos', statusCode: 200, title: 'kaos-polos', body: 'kaos-polos hitam' });
  for (const term of ["' OR 1=1 --", '; SELECT 1; --', 'a*b^c:d(e)', '"kaos', 'kaos-polos', '   ']) {
    assert.doesNotThrow(() => q.search(db, run.id, term), `search threw for ${JSON.stringify(term)}`);
  }
  assert.equal(q.search(db, run.id, 'kaos-polos').length, 1);
  db.close();
  rmSync(join(path, '..'), { recursive: true, force: true });
});

test('stats and pagination report real counts', () => {
  const path = tmpDb();
  const db = openDb(path);
  const run = q.createRun(db, { url: 'https://s.test/', depth: 2, maxPages: 5, rateLimit: 5 });
  q.insertPage(db, run.id, { url: 'https://s.test/1', statusCode: 200, depth: 0, contentLength: 100 });
  q.insertPage(db, run.id, { url: 'https://s.test/2', statusCode: 404, depth: 1, parentUrl: 'https://s.test/1' });
  q.addEdge(db, run.id, 'https://s.test/1', 'https://s.test/2');
  const s = q.stats(db, run.id);
  assert.equal(s.pages, 2);
  assert.equal(s.ok, 1);
  assert.equal(s.errors, 1);
  assert.equal(s.edges, 1);
  assert.equal(s.bytes, 100);
  const page1 = q.listPages(db, run.id, { limit: 1, offset: 0 });
  const page2 = q.listPages(db, run.id, { limit: 1, offset: 1 });
  assert.equal(page1[0].url, 'https://s.test/1');
  assert.equal(page2[0].url, 'https://s.test/2');
  assert.equal(q.listPages(db, run.id, { status: 404 })[0].url, 'https://s.test/2');
  db.close();
  rmSync(join(path, '..'), { recursive: true, force: true });
});

test('katana JSONL lines are parsed into page rows', () => {
  const line = JSON.stringify({
    timestamp: '2026-12-20T11:04:16Z',
    request: { method: 'GET', endpoint: 'https://e.test/p', source: 'https://e.test/' },
    response: { status_code: 200, content_length: 42, headers: { 'Content-Type': 'text/html' }, body: '<html><head><title>Hi</title></head></html>' },
  });
  const parsed = parseKatanaLine(line);
  assert.equal(parsed.page.url, 'https://e.test/p');
  assert.equal(parsed.page.statusCode, 200);
  assert.equal(parsed.page.title, 'Hi');
  assert.equal(parsed.page.parentUrl, 'https://e.test/');
  assert.equal(parsed.page.contentType, 'text/html');
  assert.equal(parseKatanaLine('not json'), null);
  assert.equal(parseKatanaLine('{"timestamp":"x"}'), null);
  assert.equal(titleFromBody('<title>\n  A   B \n</title>'), 'A B');
});

test('parseJsonl skips blank and malformed lines', () => {
  const text = [
    JSON.stringify({ request: { endpoint: 'https://e.test/1' }, response: { status_code: 200 } }),
    '',
    'garbage',
    JSON.stringify({ request: { endpoint: 'https://e.test/2' }, response: { status_code: 500 } }),
  ].join('\n');
  const rows = parseJsonl(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].page.statusCode, 500);
});

test('buildArgs passes the engine flags and switches to -resume when a checkpoint is given', () => {
  const a = buildArgs({ url: 'https://e.test/', depth: 2, maxPages: 7, rateLimit: 3, outFile: '/tmp/o.jsonl' });
  assert.equal(a[0], '-u');
  assert.equal(a[1], 'https://e.test/');
  assert.ok(a.includes('-jsonl'));
  assert.equal(a[a.indexOf('-d') + 1], '2');
  assert.equal(a[a.indexOf('-mdp') + 1], '7');
  assert.equal(a[a.indexOf('-o') + 1], '/tmp/o.jsonl');
  const r = buildArgs({ resume: '/tmp/resume.cfg', outFile: '/tmp/o.jsonl' });
  assert.equal(r[0], '-resume');
  assert.equal(r[1], '/tmp/resume.cfg');
  assert.ok(!r.includes('-u'));
  const ua = buildArgs({ url: 'https://e.test/', userAgent: 'VelzxBot/1.0' });
  assert.ok(ua.includes('User-Agent: VelzxBot/1.0'));
});