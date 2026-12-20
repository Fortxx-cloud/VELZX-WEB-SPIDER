import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spiderArt, renderFrame, webMap, queueLines, statsBox } from '../src/tui.js';

test('spider art has two distinct poses (animation is real, not a static logo)', () => {
  const a = spiderArt(0), b = spiderArt(1);
  assert.notEqual(a, b, 'frame 0 and frame 1 must differ');
  assert.equal(spiderArt(2), a, 'frames cycle');
  assert.ok(a.includes('(o)(o)'), 'spider body present');
});

test('renderFrame produces a full frame with url, stats and queue', () => {
  const state = {
    url: 'https://example.test/',
    stats: { pages: 4, ok: 3, errors: 1, edges: 3, bytes: 900, status: 'running', active: true, elapsedMs: 2500,
      byStatus: [{ code: 200, n: 3 }, { code: 404, n: 1 }] },
    pages: [{ url: 'https://example.test/a', status_code: 200 }, { url: 'https://example.test/b', status_code: 404 }],
    queue: [{ url: 'https://example.test/c', done: true }, { url: 'https://example.test/d', active: true }],
  };
  const out = renderFrame(state, 1);
  assert.match(out, /VELZX WEB SPIDER/);
  assert.match(out, /https:\/\/example\.test\//);
  assert.match(out, /pages=4 ok=3 errors=1/);
  assert.match(out, /200 \/a/);
  assert.match(out, /✓ https:\/\/example\.test\/c/);
  assert.match(out, /> https:\/\/example\.test\/d/);
  assert.match(out, /\[p\] pause/);
});

test('webMap renders one node per page and marks status', () => {
  const out = webMap([{ url: 'https://x.test/ok', status_code: 200 }, { url: 'https://x.test/bad', status_code: 500 }]);
  assert.match(out, /\[OK\] 200 \/ok/);
  assert.match(out, /\[ERR\] 500 \/bad/);
  assert.match(out, /VELZX WEB SPIDER/);
});

test('webMap handles empty page list without throwing', () => {
  assert.match(webMap([]), /waiting for first page/);
});

test('queueLines keeps the newest entries and truncates long urls', () => {
  const long = 'https://x.test/' + 'a'.repeat(120);
  const out = queueLines([{ url: long, active: true }], 60);
  assert.equal(out.length, 1);
  assert.ok(out[0].endsWith('...'));
});

test('statsBox shows byte and status breakdown', () => {
  const line = statsBox({ pages: 1, ok: 1, errors: 0, edges: 0, bytes: 12, status: 'done', active: false, elapsedMs: 1000,
    byStatus: [{ code: 200, n: 1 }] });
  assert.match(line[0], /bytes=12/);
  assert.match(line[1], /200:1/);
});