// noledge: the user's own document brain (github.com/KenKaiii/noledge), a separate Next.js app on this computer.
// Jarvis talks to it over its local HTTP API: /api/chat to ask (answered from the user's documents) and
// /api/documents to add a file or a piece of text. When it isn't running, Jarvis starts it hidden in its folder
// (JARVIS_NOLEDGE_DIR, default ~/noledge) and waits for it. Nothing here leaves the computer except what noledge
// itself sends to the user's own AI provider.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const NOLEDGE_URL = (process.env.JARVIS_NOLEDGE_URL || 'http://localhost:3000').replace(/\/+$/, '');
export const NOLEDGE_DIR = process.env.JARVIS_NOLEDGE_DIR || path.join(os.homedir(), 'noledge');
const MAX_BYTES = 25 * 1024 * 1024; // noledge's own upload cap
const START_WAIT_MS = 90_000;
const ASK_TIMEOUT_MS = 180_000;

const MIME = {
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.markdown': 'text/markdown',
  '.html': 'text/html', '.htm': 'text/html', '.csv': 'text/csv', '.json': 'application/json',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text', '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.rtf': 'application/rtf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};
export const mimeFor = (name) => MIME[path.extname(String(name)).toLowerCase()] || 'application/octet-stream';

/** Is noledge set up on this computer (its folder, or an address the user set)? The tools only show when it is. */
export const noledgeInstalled = () => !!process.env.JARVIS_NOLEDGE_URL || existsSync(path.join(NOLEDGE_DIR, 'package.json'));

/** Is noledge answering? Its /api/models returns JSON; anything else on the port doesn't count. */
export async function noledgeUp(timeout = 2500) {
  try {
    const r = await fetch(`${NOLEDGE_URL}/api/models`, { signal: AbortSignal.timeout(timeout) });
    if (!r.ok) return false;
    await r.json();
    return true;
  } catch { return false; }
}

let starting = null;
/** Make sure noledge runs: start it hidden in its folder if needed, then wait until it answers. */
export function ensureNoledge() {
  if (starting) return starting;
  starting = (async () => {
    if (await noledgeUp()) return;
    if (!existsSync(path.join(NOLEDGE_DIR, 'package.json'))) {
      throw new Error(`noledge isn't installed: there's no ${NOLEDGE_DIR}. Install it there first (git clone + npm install).`);
    }
    const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
    const child = process.platform === 'win32'
      ? spawn('cmd.exe', ['/d', '/s', '/c', 'npm run dev'], { cwd: NOLEDGE_DIR, env, detached: true, windowsHide: true, stdio: 'ignore' })
      : spawn('npm', ['run', 'dev'], { cwd: NOLEDGE_DIR, env, detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    const end = Date.now() + START_WAIT_MS;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 1500));
      if (await noledgeUp()) return;
    }
    throw new Error('noledge was started but did not answer within 90 seconds.');
  })().finally(() => { starting = null; });
  return starting;
}

/** Read noledge's SSE stream ("data: {json}\n\n" frames) into { text, sources, error }. */
export async function readChatStream(body) {
  const dec = new TextDecoder();
  let buf = '', text = '', error = '';
  const sources = [];
  const take = (frame) => {
    for (const line of frame.split('\n')) {
      if (!line.startsWith('data:')) continue;
      let c;
      try { c = JSON.parse(line.slice(5).trim()); } catch { continue; }
      if (c.type === 'text') text += c.text;
      else if (c.type === 'source' && c.source?.title) sources.push(c.source.title);
      else if (c.type === 'error') error = c.message || 'noledge reported an error.';
    }
  };
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 2); }
  }
  if (buf.trim()) take(buf);
  return { text: text.trim(), sources: [...new Set(sources)], error };
}

/** Ask noledge a question; it searches the user's documents and answers from them. */
export async function askNoledge(question) {
  await ensureNoledge();
  const r = await fetch(`${NOLEDGE_URL}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      messages: [{ id: `j-${Date.now().toString(36)}`, role: 'user', parts: [{ type: 'text', text: String(question) }] }],
      title: `Jarvis: ${String(question).slice(0, 50)}`,
      thinking: false,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    }),
    signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(`noledge couldn't answer: ${j.error || r.status}`);
  }
  const out = await readChatStream(r.body);
  if (out.error && !out.text) throw new Error(out.error);
  if (!out.text) return 'noledge gave no answer.';
  return out.text + (out.sources.length ? `\n\nSources in Beyin: ${out.sources.slice(0, 8).join('; ')}` : '');
}

async function upload(data, filename, mime, title) {
  if (data.length > MAX_BYTES) throw new Error('That file is over noledge\'s 25 MB limit.');
  await ensureNoledge();
  const form = new FormData();
  form.append('file', new Blob([data], { type: mime }), filename);
  if (title) form.append('title', title);
  const r = await fetch(`${NOLEDGE_URL}/api/documents`, { method: 'POST', body: form, signal: AbortSignal.timeout(10 * 60_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`noledge couldn't add it: ${j.error || r.status}`);
  return j.duplicate
    ? `"${title || filename}" was already in Beyin; nothing new added.`
    : `Added "${title || filename}" to Beyin (${j.chunks} pieces). It can be asked about now.`;
}

/** Add a file (already checked as safe to read) to noledge. */
export async function addFileToNoledge(file, title) {
  const st = await fs.stat(file);
  if (!st.isFile()) throw new Error('That is a folder, not a file. Add the files in it one by one.');
  if (st.size > MAX_BYTES) throw new Error('That file is over noledge\'s 25 MB limit.');
  return upload(await fs.readFile(file), path.basename(file), mimeFor(file), title);
}

/** Add a piece of text (a web page's text, notes) to noledge as a Markdown document. */
export async function addTextToNoledge(text, title, url) {
  const t = String(title || 'Note from Jarvis').trim().slice(0, 150);
  const body = `# ${t}\n\n${url ? `Source: ${url}\n\n` : ''}${String(text)}`;
  const safe = t.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'note';
  return upload(Buffer.from(body, 'utf8'), `${safe}.md`, 'text/markdown', t);
}
