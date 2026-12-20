// VELZX-WEB-SPIDER — SQLite storage layer (node:sqlite, no native deps)
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

export function openDb(path = process.env.SPIDER_DB || join(ROOT, 'data', 'spider.db')) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db, dir = join(ROOT, 'migrations')) {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations(
    name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  const done = new Set(db.prepare('SELECT name FROM _migrations').all().map(r => r.name));
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    db.exec('BEGIN');
    try {
      db.exec(readFileSync(join(dir, f), 'utf8'));
      db.prepare('INSERT INTO _migrations(name) VALUES(?)').run(f);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${f}: ${e.message}`);
    }
  }
}

export const q = {
  createRun(db, { url, depth, maxPages, rateLimit, userAgent }) {
    const publicId = 'run_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    db.prepare(`INSERT INTO runs(public_id,start_url,depth,max_pages,rate_limit,user_agent,status,started_at)
                VALUES(?,?,?,?,?,?,'running',datetime('now'))`)
      .run(publicId, url, depth, maxPages, rateLimit, userAgent ?? null);
    return db.prepare('SELECT * FROM runs WHERE public_id=?').get(publicId);
  },
  setRunStatus(db, id, status, extra = {}) {
    const fields = ['status=?'];
    const vals = [status];
    for (const [k, v] of Object.entries(extra)) { fields.push(`${k}=?`); vals.push(v); }
    vals.push(id);
    db.prepare(`UPDATE runs SET ${fields.join(',')}, updated_at=datetime('now') WHERE id=?`).run(...vals);
  },
  insertPage(db, runId, p) {
    const r = db.prepare(`INSERT INTO pages(run_id,url,status_code,title,depth,content_length,
        content_type,parent_url,error,body)
      VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(run_id,url) DO UPDATE SET status_code=excluded.status_code, title=excluded.title,
        content_length=excluded.content_length, content_type=excluded.content_type, error=excluded.error
      RETURNING id`)
      .get(runId, p.url, p.statusCode ?? null, p.title ?? null, p.depth ?? 0,
           p.contentLength ?? null, p.contentType ?? null, p.parentUrl ?? null, p.error ?? null, p.body ?? null);
    // FTS5 has no UPSERT: delete the row first, then insert (both inside the caller's flow).
    db.prepare('DELETE FROM pages_fts WHERE rowid=?').run(r.id);
    db.prepare('INSERT INTO pages_fts(rowid,url,title,body) VALUES(?,?,?,?)')
      .run(r.id, p.url, p.title ?? '', p.body ?? '');
    return r.id;
  },
  addEdge(db, runId, fromUrl, toUrl) {
    db.prepare(`INSERT OR IGNORE INTO edges(run_id,from_url,to_url) VALUES(?,?,?)`).run(runId, fromUrl, toUrl);
  },
  stats(db, runId) {
    const one = (sql) => db.prepare(sql).get(runId)?.n ?? 0;
    const byStatus = db.prepare(`SELECT COALESCE(status_code,0) AS code, COUNT(*) AS n
        FROM pages WHERE run_id=? GROUP BY code ORDER BY n DESC`).all(runId);
    return {
      pages: one('SELECT COUNT(*) n FROM pages WHERE run_id=?'),
      ok: one('SELECT COUNT(*) n FROM pages WHERE run_id=? AND status_code BETWEEN 200 AND 299'),
      errors: one('SELECT COUNT(*) n FROM pages WHERE run_id=? AND (status_code>=400 OR status_code IS NULL)'),
      edges: one('SELECT COUNT(*) n FROM edges WHERE run_id=?'),
      byStatus,
      bytes: db.prepare('SELECT COALESCE(SUM(content_length),0) n FROM pages WHERE run_id=?').get(runId).n,
    };
  },
  listPages(db, runId, { limit = 50, offset = 0, status = null } = {}) {
    if (status) {
      return db.prepare(`SELECT id,url,status_code,title,depth,content_length,parent_url FROM pages
        WHERE run_id=? AND status_code=? ORDER BY id LIMIT ? OFFSET ?`).all(runId, status, limit, offset);
    }
    return db.prepare(`SELECT id,url,status_code,title,depth,content_length,parent_url FROM pages
      WHERE run_id=? ORDER BY id LIMIT ? OFFSET ?`).all(runId, limit, offset);
  },
  search(db, runId, term, limit = 25) {
    const tokens = String(term).trim().split(/\s+/).filter(Boolean).map(t => `"${t.replace(/"/g, '""')}"`);
    if (!tokens.length) return [];
    const match = tokens.join(' AND ');
    // FTS5: snippet() must be evaluated on the FTS table itself (inside the subquery),
    // and rank is only addressable when aliased there.
    return db.prepare(`SELECT p.id, p.url, p.status_code, p.title, f.snippet, f.fts_rank
      FROM (SELECT rowid, rank AS fts_rank,
              snippet(pages_fts, 2, '[', ']', ' … ', 12) AS snippet
            FROM pages_fts WHERE pages_fts MATCH ?) f
      JOIN pages p ON p.id = f.rowid
      WHERE p.run_id = ?
      ORDER BY f.fts_rank LIMIT ?`).all(match, runId, limit);
  },
};