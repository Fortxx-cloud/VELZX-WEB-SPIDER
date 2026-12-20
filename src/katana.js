// VELZX-WEB-SPIDER — spawn & control the unmodified katana binary.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, statSync, openSync, readSync, closeSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { parseKatanaLine } from './extract.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..');

export function katanaPath() {
  const candidates = [
    process.env.KATANA_BIN,
    join(ROOT, 'upstream', 'katana', 'bin', 'katana'),
    join(ROOT, 'bin', 'katana'),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('katana binary not found; build it with `npm run build:engine`');
}

// Build the katana argv. The engine keeps its own flags; we only pass what the run needs.
export function buildArgs({ url, resume, depth = 3, maxPages = 200, rateLimit = 10, userAgent, outFile, concurrency = 5 }) {
  const args = resume ? ['-resume', resume] : ['-u', url];
  args.push(
    '-d', String(depth),
    '-jsonl',
    '-silent',
    '-nc',
    '-duc',
    '-mdp', String(maxPages),
    '-rl', String(rateLimit),
    '-c', String(concurrency),
    '-timeout', '15',
    '-retry', '1',
  );
  if (userAgent) args.push('-H', `User-Agent: ${userAgent}`);
  if (outFile) args.push('-o', outFile);
  return args;
}

export function newestResumeFile() {
  const dir = join(process.env.HOME || '.', '.config', 'katana');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter(f => /^resume-.*\.cfg$/.test(f))
    .map(f => ({ f, m: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
  return files.length ? join(dir, files[0].f) : null;
}

export class KatanaRun extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.child = null;
    this.paused = false;
    this.stopped = false;
    this.pages = 0;
    this.pos = 0;
    this.partial = '';
    this.timer = null;
    this.closed = false;
  }

  start() {
    const bin = katanaPath();
    const outFile = this.opts.outFile;
    mkdirSync(dirname(outFile), { recursive: true });
    const args = buildArgs({ ...this.opts, outFile });
    this.args = args;
    this.child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    this.pid = this.child.pid;
    this.stderrTail = [];

    this.child.stderr.on('data', (buf) => {
      for (const line of buf.toString().split('\n')) {
        const s = line.trim();
        if (!s) continue;
        this.stderrTail.push(s);
        if (this.stderrTail.length > 400) this.stderrTail.shift();
        this.emit('log', s);
      }
    });

    this.child.on('error', (err) => { this.emit('error', err); });

    this.child.on('exit', (code, signal) => {
      // Drain whatever the engine appended after the last poll, then report the exit.
      this._drainSync();
      this._stopTail();
      this.emit('exit', { code, signal, paused: this.paused, stopped: this.stopped, pages: this.pages });
    });

    this._poll();
    return this;
  }

  // Incremental read: only bytes appended since the previous poll are parsed.
  _drainSync() {
    const file = this.opts.outFile;
    if (!existsSync(file)) return;
    const size = statSync(file).size;
    if (size <= this.pos) return;
    const length = size - this.pos;
    const buf = Buffer.allocUnsafe(length);
    const fd = openSync(file, 'r');
    try { readSync(fd, buf, 0, length, this.pos); } finally { closeSync(fd); }
    this.pos = size;
    this.partial += buf.toString('utf8');
    const lines = this.partial.split('\n');
    this.partial = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const parsed = parseKatanaLine(line);
      if (parsed) { this.pages++; this.emit('page', parsed); }
    }
  }

  _poll() {
    if (this.closed) return;
    try { this._drainSync(); } catch (e) { this.emit('log', 'tail error: ' + e.message); }
    this.timer = setTimeout(() => this._poll(), 120);
  }

  _stopTail() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
  }

  pause() {
    if (!this.child || this.child.exitCode !== null) return false;
    this.paused = true;
    // SIGSTOP freezes the engine without killing it; the run can be resumed in place.
    this.child.kill('SIGSTOP');
    this.emit('paused');
    return true;
  }

  resume() {
    if (!this.child || this.child.exitCode !== null) return false;
    this.paused = false;
    this.child.kill('SIGCONT');
    this.emit('resumed');
    return true;
  }

  // Graceful stop: the engine writes its resume.cfg on SIGINT and exits 0.
  stop() {
    if (!this.child || this.child.exitCode !== null) return false;
    this.stopped = true;
    this.child.kill('SIGINT');
    return true;
  }

  kill() {
    this._stopTail();
    if (this.child && this.child.exitCode === null) this.child.kill('SIGKILL');
  }
}