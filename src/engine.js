// VELZX-WEB-SPIDER — run orchestration: katana process + SQLite persistence + events.
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openDb, q } from './db.js';
import { KatanaRun, ROOT, newestResumeFile } from './katana.js';

export class SpiderEngine extends EventEmitter {
  constructor({ dbPath } = {}) {
    super();
    this.db = openDb(dbPath);
    this.active = new Map(); // runId -> KatanaRun
    this.queues = new Map(); // runId -> Set(url state) for the live queue view
    this.runInfo = new Map();
  }

  startRun({ url, depth = 3, maxPages = 200, rateLimit = 10, userAgent, concurrency = 5 }) {
    const run = q.createRun(this.db, { url, depth, maxPages, rateLimit, userAgent });
    const runId = run.id;
    const outFile = join(ROOT, 'data', 'runs', run.public_id + '.jsonl');
    const kr = new KatanaRun({ url, depth, maxPages, rateLimit, userAgent, concurrency, outFile });
    this.active.set(runId, kr);
    this.runInfo.set(runId, { publicId: run.public_id, startUrl: url, outFile, startedAt: Date.now(), pageCount: 0, lastPages: [] });

    kr.on('page', ({ page }) => {
      try {
        q.insertPage(this.db, runId, { ...page, depth: page.depth ?? 0 });
        if (page.parentUrl) q.addEdge(this.db, runId, page.parentUrl, page.url);
        const info = this.runInfo.get(runId);
        info.pageCount++;
        info.lastPages.push({ url: page.url, status: page.statusCode, title: page.title });
        if (info.lastPages.length > 50) info.lastPages.shift();
        this.emit('page', { runId, publicId: run.public_id, page });
      } catch (e) {
        this.emit('log', { runId, message: 'insert failed: ' + e.message });
      }
    });

    kr.on('log', (line) => {
      this.db.prepare('INSERT INTO events(run_id,kind,message) VALUES(?,?,?)').run(runId, 'engine', line);
      this.emit('log', { runId, publicId: run.public_id, message: line });
    });

    kr.on('exit', ({ code, paused, stopped }) => {
      const status = stopped ? 'stopped' : (code === 0 ? 'done' : 'failed');
      q.setRunStatus(this.db, runId, status, { finished_at: new Date().toISOString() });
      this.db.prepare('INSERT INTO events(run_id,kind,message) VALUES(?,?,?)')
        .run(runId, 'exit', `code=${code} paused=${paused} stopped=${stopped}`);
      this.active.delete(runId);
      this.emit('exit', { runId, publicId: run.public_id, code, status });
    });

    kr.on('error', (err) => {
      q.setRunStatus(this.db, runId, 'failed');
      this.emit('error', { runId, message: err.message });
    });

    kr.start();
    this.db.prepare('UPDATE runs SET pid=?, jsonl_path=? WHERE id=?').run(kr.pid, outFile, runId);
    this.emit('start', { runId, publicId: run.public_id, pid: kr.pid, args: kr.args });
    return { runId, publicId: run.public_id, pid: kr.pid, outFile, args: kr.args };
  }

  pause(runId) { const k = this.active.get(runId); if (!k) return false; const ok = k.pause(); if (ok) q.setRunStatus(this.db, runId, 'paused'); return ok; }
  resume(runId) { const k = this.active.get(runId); if (!k) return false; const ok = k.resume(); if (ok) q.setRunStatus(this.db, runId, 'running'); return ok; }
  stop(runId) { const k = this.active.get(runId); if (!k) return false; const ok = k.stop(); if (ok) q.setRunStatus(this.db, runId, 'stopped'); return ok; }
  isActive(runId) { return this.active.has(runId); }

  // Resume a stopped run: katana -resume <cfg> continues from its checkpoint file.
  resumeFromCheckpoint(runId) {
    const run = this.db.prepare('SELECT * FROM runs WHERE id=?').get(runId);
    if (!run) return { ok: false, error: 'run not found' };
    if (this.active.has(runId)) return { ok: false, error: 'run is active' };
    const resumeFile = run.resume_path || newestResumeFile();
    if (!resumeFile || !existsSync(resumeFile)) return { ok: false, error: 'no resume checkpoint found' };
    const outFile = join(ROOT, 'data', 'runs', run.public_id + '.jsonl');
    const kr = new KatanaRun({ resume: resumeFile, depth: run.depth, maxPages: run.max_pages,
      rateLimit: run.rate_limit, userAgent: run.user_agent, concurrency: 5, outFile });
    this.active.set(runId, kr);
    this.runInfo.set(runId, { publicId: run.public_id, startUrl: run.start_url, outFile, startedAt: Date.now(), pageCount: 0, lastPages: [] });
    this._wire(runId, kr, run.public_id);
    kr.start();
    q.setRunStatus(this.db, runId, 'running', { resume_path: resumeFile, pid: kr.pid });
    this.emit('start', { runId, publicId: run.public_id, pid: kr.pid, resume: resumeFile, args: kr.args });
    return { ok: true, runId, publicId: run.public_id, pid: kr.pid, resume: resumeFile };
  }

  _wire(runId, kr, publicId) {
    kr.on('page', ({ page }) => {
      try {
        q.insertPage(this.db, runId, { ...page, depth: page.depth ?? 0 });
        if (page.parentUrl) q.addEdge(this.db, runId, page.parentUrl, page.url);
        const info = this.runInfo.get(runId);
        info.pageCount++;
        info.lastPages.push({ url: page.url, status: page.statusCode, title: page.title });
        if (info.lastPages.length > 50) info.lastPages.shift();
        this.emit('page', { runId, publicId, page });
      } catch (e) {
        this.emit('log', { runId, message: 'insert failed: ' + e.message });
      }
    });
    kr.on('log', (line) => {
      this.db.prepare('INSERT INTO events(run_id,kind,message) VALUES(?,?,?)').run(runId, 'engine', line);
      this.emit('log', { runId, publicId, message: line });
    });
    kr.on('exit', ({ code, paused, stopped }) => {
      const status = paused ? 'paused' : stopped ? 'stopped' : (code === 0 ? 'done' : 'failed');
      q.setRunStatus(this.db, runId, status, { finished_at: new Date().toISOString() });
      this.db.prepare('INSERT INTO events(run_id,kind,message) VALUES(?,?,?)')
        .run(runId, 'exit', `code=${code} paused=${paused} stopped=${stopped}`);
      this.active.delete(runId);
      this.emit('exit', { runId, publicId, code, status });
    });
    kr.on('error', (err) => {
      q.setRunStatus(this.db, runId, 'failed');
      this.emit('error', { runId, message: err.message });
    });
  }

  stats(runId) {
    const base = q.stats(this.db, runId);
    const info = this.runInfo.get(runId);
    const run = this.db.prepare('SELECT * FROM runs WHERE id=?').get(runId);
    return {
      ...base,
      status: run?.status,
      publicId: run?.public_id,
      startUrl: run?.start_url,
      elapsedMs: info ? Date.now() - info.startedAt : null,
      active: this.isActive(runId),
      recent: info?.lastPages.slice(-12) ?? [],
    };
  }

  runByPublicId(publicId) { return this.db.prepare('SELECT * FROM runs WHERE public_id=?').get(publicId); }
  listRuns(limit = 20) { return this.db.prepare('SELECT id,public_id,start_url,status,depth,max_pages,started_at,finished_at FROM runs ORDER BY id DESC LIMIT ?').all(limit); }
  pages(runId, opts) { return q.listPages(this.db, runId, opts); }
  search(runId, term, limit) { return q.search(this.db, runId, term, limit); }

  close() {
    this.closed = true;
    for (const k of this.active.values()) { k.removeAllListeners(); k.kill(); }
    this.active.clear();
    this.db.close();
  }
}