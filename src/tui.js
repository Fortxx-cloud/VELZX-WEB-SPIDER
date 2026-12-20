// VELZX-WEB-SPIDER — terminal visualization: animated ASCII spider, web & node map, live stats, URL queue.
// All rendering is pure functions so it can be unit-tested without a TTY.

const W = 78;

// Spider frames: the body stays, the 8 legs alternate between two poses.
const SPIDER_FRAMES = [
  [
    '     \\  /       ',
    '  .--""--.      ',
    ' / (o)(o) \\     ',
    ' \\.  ..  ./     ',
    '  `--||--`      ',
    '  \\  ||  /      ',
  ],
  [
    '    /  \\        ',
    '  .--""--.      ',
    ' / (o)(o) \\     ',
    ' \\.  ..  ./     ',
    '  `--||--`      ',
    '  /  ||  \\      ',
  ],
];

export function spiderArt(frame = 0) {
  return SPIDER_FRAMES[Math.abs(frame) % SPIDER_FRAMES.length].join('\n');
}

// Web map: one node per page (max 10), the source page connects to its children.
export function webMap(pages) {
  const recent = pages.slice(-10);
  const lines = [];
  lines.push('    ______  ELIX __________________________________');
  lines.push('   /      \\    |    \\      /    |     \\    |      \\ ');
  for (const p of recent) {
    const path = shortPath(p.url);
    const status = p.status_code ?? '---';
    const mark = status >= 200 && status < 300 ? '[OK]' : status >= 300 && status < 400 ? '[->]' : '[ERR]';
    const label = `${mark} ${String(status).padEnd(3)} ${path}`;
    lines.push(`   |-> (${label.slice(0, 52).padEnd(52)})`);
  }
  if (!recent.length) lines.push('   |-> (waiting for first page…)');
  lines.push('   \\___________________________[ VELZX WEB SPIDER ]___/');
  return lines.join('\n');
}

function shortPath(url) {
  try {
    const u = new URL(url);
    return (u.pathname + u.search).slice(0, 40) || '/';
  } catch { return String(url).slice(0, 40); }
}

// Queue view: the last N queued/discovered URLs with their state glyph.
export function queueLines(entries, width = W) {
  if (!entries.length) return ['  (queue empty)'];
  return entries.slice(-8).map((e, i) => {
    const glyph = e.active ? '>' : e.done ? '✓' : e.failed ? '✗' : '·';
    const label = `${glyph} ${e.url}`;
    return '  ' + (label.length > width - 4 ? label.slice(0, width - 7) + '...' : label);
  });
}

export function statsBox(s) {
  const pct = s.byStatus ? s.byStatus.map(b => `${b.code}:${b.n}`).join(' ') : '';
  return [
    `pages=${s.pages} ok=${s.ok} errors=${s.errors} edges=${s.edges} bytes=${s.bytes}`,
    `status: ${pct || '—'}  run=${s.status} active=${s.active} elapsed=${s.elapsedMs != null ? (s.elapsedMs / 1000).toFixed(1) + 's' : '—'}`,
  ];
}

// Render the whole frame. Pure: (state, frameIdx) -> string. No ANSI colours so snapshots are testable.
export function renderFrame(state, frameIdx = 0) {
  const s = state.stats || {};
  const lines = [];
  lines.push('='.repeat(W));
  lines.push('  VELZX WEB SPIDER  —  URL: ' + (state.url || '—'));
  lines.push('='.repeat(W));
  const art = spiderArt(frameIdx).split('\n');
  const stats = statsBox(s);
  for (let i = 0; i < Math.max(art.length, stats.length); i++) {
    const left = (art[i] || '').padEnd(20);
    const right = stats[i] || '';
    lines.push('  ' + left + '  |  ' + right);
  }
  lines.push('-'.repeat(W));
  lines.push('  WEB + PAGES');
  lines.push(webMap(state.pages || []));
  lines.push('-'.repeat(W));
  lines.push('  QUEUE / LAST DISCOVERED');
  lines.push(...queueLines(state.queue || []));
  lines.push('-'.repeat(W));
  lines.push('  [p] pause  [r] resume  [s] stop  [q] quit');
  return lines.join('\n') + '\n';
}

// A minimal terminal driver: prints frames in place. Kept separate from the pure renderer.
export async function runTui({ engine, runId, intervalMs = 140, input = process.stdin, output = process.stdout, once = false } = {}) {
  let frame = 0;
  let running = true;
  const wasRaw = input.isTTY ? input.isRaw : false;
  if (input.isTTY) input.setRawMode(true);
  input.resume();
  const onData = (buf) => {
    const k = buf.toString().trim();
    if (k === 'q' || (buf.length === 1 && buf[0] === 3)) { running = false; }
    else if (k === 'p') engine.pause(runId);
    else if (k === 'r') engine.resume(runId);
    else if (k === 's') { engine.stop(runId); }
  };
  input.on('data', onData);

  const draw = () => {
    const run = engine.db.prepare('SELECT * FROM runs WHERE id=?').get(runId);
    const pages = engine.pages(runId, { limit: 500 });
    const stats = engine.stats(runId);
    const queue = [];
    for (const p of pages.slice(-8)) queue.push({ url: p.url, done: true, status: p.status_code });
    const state = { url: run?.start_url, stats, pages: pages.map(p => ({ url: p.url, status_code: p.status_code })), queue };
    const frameText = renderFrame(state, frame++);
    if (once) { output.write(frameText + '\n'); return; }
    output.write('\x1b[2J\x1b[H' + frameText);
  };

  const timer = setInterval(draw, intervalMs);
  draw();
  await new Promise((resolve) => {
    const check = setInterval(() => {
      if (!running || !engine.isActive(runId)) { clearInterval(check); resolve(); }
    }, 100);
  });
  clearInterval(timer);
  input.removeListener('data', onData);
  if (input.isTTY) input.setRawMode(!!wasRaw);
  return true;
}