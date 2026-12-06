// Code as it's written: while the model streams a write_file call, the file's path and its content so far are read
// out of the unfinished JSON and sent to the overlay, which shows them in a code window beside the sidekick
// (jarvis/codeview.js). The library passes the pieces on thanks to patches/gg-agent-toolcall-args.mjs.
// Messages: { kind: 'code', id, path, at, add } (the text from offset `at` on is `add`), then one with done: true
// (and error: true if the write failed). Only the new part travels each time, at most every `every` ms.
import path from 'node:path';

// A JSON string field's value from JSON that may stop anywhere: the decoded text so far, or null if the field hasn't
// started. An escape cut off at the end is left out until the rest of it arrives, so the text only ever grows.
export function partialField(json, key) {
  const re = new RegExp(`(^|[^\\\\])"${key}"\\s*:\\s*"`, 'g');
  const m = re.exec(json);
  if (!m) return null;
  let i = m.index + m[0].length, out = '';
  while (i < json.length) {
    const c = json[i];
    if (c === '"') return out;
    if (c !== '\\') { out += c; i++; continue; }
    const n = json[i + 1];
    if (n === undefined) break;
    if (n === 'u') {
      const hex = json.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      out += String.fromCharCode(parseInt(hex, 16) || 0);
      i += 6;
      continue;
    }
    out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' }[n] ?? n;
    i += 2;
  }
  return out;
}

export function createCodeStream(send, { every = 60, now = () => Date.now() } = {}) {
  const calls = new Map(); // tool call id → { json, path, sent (chars sent), last (when) }
  const flush = (id, c, extra = {}) => {
    const text = partialField(c.json, 'content');
    if (text == null && !extra.done) return;
    const p = partialField(c.json, 'path') ?? c.path ?? '';
    const t = text ?? '';
    const at = Math.min(c.sent, t.length);
    send({ kind: 'code', id, path: path.basename(p), at, add: t.slice(at), ...extra });
    c.sent = t.length; c.last = now();
  };
  return {
    // A streamed piece of a tool call's arguments (the patched toolcall_delta event).
    delta(e) {
      if (e?.name !== 'write_file' || typeof e.argsJson !== 'string') return;
      const id = e.id ?? 'write_file';
      let c = calls.get(id);
      if (!c) calls.set(id, (c = { json: '', path: null, sent: 0, last: 0 }));
      c.json += e.argsJson;
      if (now() - c.last >= every) flush(id, c);
    },
    // The call is complete and runs now: its full arguments, so the window ends on exactly what is written.
    start(id, name, args) {
      if (name !== 'write_file') return;
      // Streamed under another id (a provider that names calls differently): the one still waiting is this one.
      let c = calls.get(id);
      if (!c) { const w = [...calls].find(([, v]) => !v.started); if (w) { calls.delete(w[0]); c = w[1]; c.sent = 0; } }
      c ??= { json: '', path: null, sent: 0, last: 0 };
      c.started = true;
      calls.set(id, c);
      c.json = JSON.stringify({ path: args?.path ?? '', content: String(args?.content ?? '') });
      flush(id, c);
    },
    // It finished (or failed): the window says so and closes by itself a little later.
    end(id, isError) {
      const c = calls.get(id);
      if (!c) return;
      calls.delete(id);
      flush(id, c, { done: true, error: !!isError });
    },
    // The turn is over (finished, stopped or failed): close any window still open.
    finish() { for (const [id, c] of [...calls]) { calls.delete(id); flush(id, c, { done: true, error: false }); } },
    get open() { return calls.size; },
  };
}
