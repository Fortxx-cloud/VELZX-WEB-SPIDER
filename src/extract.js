// VELZX-WEB-SPIDER — parse katana JSONL result lines into page rows.
export function titleFromBody(body) {
  if (!body) return null;
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  if (!m) return null;
  return m[1].replace(/\s+/g, ' ').trim().slice(0, 200) || null;
}

// Returns {page, links[]} or null when the line is not a JSON object with a request endpoint.
export function parseKatanaLine(line) {
  let j;
  try { j = JSON.parse(line); } catch { return null; }
  const req = j.request || {};
  const url = req.endpoint || req.url;
  if (!url) return null;
  const res = j.response || {};
  const body = typeof res.body === 'string' ? res.body : null;
  const headers = res.headers || {};
  const contentType = headers['Content-Type'] || headers['content-type'] || null;
  const page = {
    url,
    statusCode: typeof res.status_code === 'number' ? res.status_code : null,
    title: titleFromBody(body),
    contentLength: typeof res.content_length === 'number' ? res.content_length
      : (typeof headers['Content-Length'] === 'string' ? Number(headers['Content-Length']) || null : null),
    contentType,
    parentUrl: req.source || null,
    error: j.error || null,
    body: body ? body.slice(0, 20000) : null,
    method: req.method || 'GET',
    ts: j.timestamp || null,
  };
  return { page, links: [] };
}

// Parse a katana JSONL file into an array of parsed rows (used by import/tests).
export function parseJsonl(text) {
  const out = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    const r = parseKatanaLine(line);
    if (r) out.push(r);
  }
  return out;
}