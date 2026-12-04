// Spoken replies through Gemini's text-to-speech (the Interactions API, with the user's own AI Studio key).
// There's no live socket: each sentence is its own streaming request, started the moment it's said (first audio
// in ~0.8-1.1 s, measured Nov 2026), a few at a time. Audio is handed on strictly in the order the sentences were
// said: the first one plays as it streams, the ones behind it are held until it's their turn. Raw 16-bit mono
// PCM at 24 kHz comes back as base64 in server-sent events. Same shape as FishVoice, so the speaker can use either.
import { CUE, VOICE_CUES } from './speech.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
// Priciest first, like Fish's: a reply that fails on Flash before any audio is tried again on Flash Lite.
export const GEMINI_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
// The one used unless the user picks the other: the fast, cheap one.
export const GEMINI_MODEL = 'gemini-3.8-flash-lite-tts';
// The two the user picks between (Settings > Voice in the panel). per10s: USD for ten seconds of speech, from
// Google's pricing page (Nov 2026, the price through 2026; it doubles on Jan 1, 2027). Both have a free tier.
export const GEMINI_CHOICES = [
  { id: 'gemini-3.8-flash-lite-tts', name: 'Flash Lite', per10s: 0.0015 },
  { id: 'gemini-3.8-flash-tts', name: 'Flash', per10s: 0.00225 },
];
export const GEMINI_RATE = 24000;
// Played a little fast so the voice sits higher: 1.06 is about one semitone up (and 6% quicker).
// ponytail: tape-style speed-up, pitch and tempo move together; a real pitch shifter if tempo must stay.
export const GEMINI_PITCH = 1.06;
// Left alone Gemini talks slowly. This goes on every sentence's style, after its mood: about 20% quicker (measured).
export const GEMINI_PACE = 'speaking quickly';
export const GEMINI_DEFAULT_VOICE = 'Kore';
// Each look's own Gemini voice until the user picks another for it (as each has its own Fish Audio voice).
export const GEMINI_LOOK_VOICES = { jarvis: 'Charon', glayos: 'Erinome', ultren: 'Algenib', sarah: 'Sulafat', adrian: 'Achird', rita: 'Despina' };
// The prebuilt voices and how Google describes each (AI Studio speech generation docs, Nov 2026).
export const GEMINI_VOICES = [
  ['Zephyr', 'Bright'], ['Puck', 'Upbeat'], ['Charon', 'Informative'], ['Kore', 'Firm'], ['Fenrir', 'Excitable'], ['Leda', 'Youthful'],
  ['Orus', 'Firm'], ['Aoede', 'Breezy'], ['Callirrhoe', 'Easy-going'], ['Autonoe', 'Bright'], ['Enceladus', 'Breathy'], ['Iapetus', 'Clear'],
  ['Umbriel', 'Easy-going'], ['Algieba', 'Smooth'], ['Despina', 'Smooth'], ['Erinome', 'Clear'], ['Algenib', 'Gravelly'], ['Rasalgethi', 'Informative'],
  ['Laomedeia', 'Upbeat'], ['Achernar', 'Soft'], ['Alnilam', 'Firm'], ['Schedar', 'Even'], ['Gacrux', 'Mature'], ['Pulcherrima', 'Forward'],
  ['Achird', 'Friendly'], ['Zubenelgenubi', 'Casual'], ['Vindemiatrix', 'Gentle'], ['Sadachbia', 'Lively'], ['Sadaltager', 'Knowledgeable'], ['Sulafat', 'Warm'],
].map(([id, style]) => ({ id, style }));
// Sentences being made at once. Eight at a time went through fine, but the free tier's limits aren't published.
const MAX_IN_FLIGHT = 1; // Muratus Fare: one at a time (was 3), so a reply doesn't burst past the per-minute limit

// Muratus Fare: phrase cache. Short lines come back again and again ("Onayladım.", "Tamam."), each one a paid request
// that counts against the daily limit; said once in a voice, they're kept and played from disk after that.
export const PHRASE_MAX = 60; // characters: longer text is rarely said twice word for word
const PHRASE_KEEP = 300; // files kept; the oldest go first
export const phraseKey = (model, voice, style, text) =>
  createHash('sha1').update(JSON.stringify([model, voice, style ?? '', String(text).trim().toLocaleLowerCase('tr')])).digest('hex');
/** A phrase cache in `dir`: get(key) → [Buffer] or null, set(key, [Buffer]). Never throws on a read. */
export function createPhraseCache(dir, { keep = PHRASE_KEEP } = {}) {
  const mem = new Map();
  const file = (key) => path.join(dir, `${key}.pcm`);
  return {
    get(key) {
      if (mem.has(key)) return [mem.get(key)];
      try { const b = readFileSync(file(key)); if (b.length) { mem.set(key, b); return [b]; } } catch { /* not kept */ }
      return null;
    },
    set(key, chunks) {
      const b = Buffer.concat(chunks);
      if (!b.length) return;
      mem.set(key, b);
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(key), b);
      const names = readdirSync(dir).filter((n) => n.endsWith('.pcm'));
      if (names.length <= keep) return;
      names.map((n) => ({ n, t: statSync(path.join(dir, n)).mtimeMs })).sort((a, b2) => a.t - b2.t)
        .slice(0, names.length - keep).forEach(({ n }) => { try { unlinkSync(path.join(dir, n)); mem.delete(n.slice(0, -4)); } catch { /* gone */ } });
    },
  };
}

// Gemini reads its text word for word, so the Fish voice cues ("[warm] Hello") must not be in it. They're taken
// out: the first one that's a mood or a tone becomes the sentence's style, and a sound or a pause that Gemini has an
// inline tag for becomes that tag ("[laughing] Ha" → "<laugh> Ha"; tags from Google's speech generation docs, Nov 2026).
const LEAD = /^\s*\[([a-z]+(?:[ ,-]+[a-z]+){0,3})\]\s*/; // a free description at the start ("[quietly proud]")
const NOT_STYLE = new Set([...VOICE_CUES.sounds, ...VOICE_CUES.effects, 'emphasis']);
export const GEMINI_TAGS = {
  laughing: 'laugh', chuckling: 'giggle', sobbing: 'sob', 'crying loudly': 'cry', sighing: 'sigh', groaning: 'groan',
  panting: 'pant', gasping: 'gasp', yawning: 'yawn', 'clear throat': 'throat-clearing', break: 'short pause', 'long-break': 'long pause',
};
export function plain(text) {
  let s = String(text ?? ''), style = null;
  const cue = (c) => {
    const tag = GEMINI_TAGS[c.toLowerCase()];
    if (tag) return `<${tag}> `;
    if (!style && !NOT_STYLE.has(c.toLowerCase())) style = c;
    return '';
  };
  const lead = s.match(LEAD);
  if (lead) s = cue(lead[1]) + s.slice(lead[0].length);
  s = s.replace(CUE, (m) => cue(m.slice(1, -1))).replace(/\s{2,}/g, ' ').trim();
  return { text: s, style };
}

export const speechRequest = (text, { voice = GEMINI_DEFAULT_VOICE, model = GEMINI_MODEL, style = null } = {}) => ({
  model,
  input: [{ type: 'user_input', content: [{ type: 'text', text, ...(style ? { annotations: [{ type: 'speech_metadata', style }] } : {}) }] }],
  response_format: { type: 'audio' },
  generation_config: { speech_config: [{ voice }] },
  stream: true,
});

// Muratus Fare: every text-to-speech model the key can use, asked from Google once (names are never guessed), goes
// after the two above, newest first and Pro last. Each has its own daily quota (about 100 a day on Tier 1), so when one
// runs out a reply moves on to the next before the Windows voice takes over.
let ttsListed = false;
export async function addTtsModels(key, fetchImpl = fetch) {
  if (ttsListed || !key) return GEMINI_MODELS;
  const found = [];
  let page = '';
  for (let i = 0; i < 5; i++) {
    const r = await fetchImpl(`${GEMINI_API}/models?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return GEMINI_MODELS;
    const j = await r.json();
    for (const m of j.models ?? []) { const id = String(m.name ?? '').replace(/^models\//, ''); if (/-tts/.test(id)) found.push(id); }
    page = j.nextPageToken;
    if (!page) break;
  }
  ttsListed = true;
  const ver = (id) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0);
  const extra = found.filter((id) => !GEMINI_MODELS.includes(id))
    .sort((a, b) => (/pro/.test(a) - /pro/.test(b)) || ver(b) - ver(a) || (/lite/.test(a) - /lite/.test(b)) || a.localeCompare(b));
  GEMINI_MODELS.push(...extra);
  return GEMINI_MODELS;
}

/** Is the key good? Never throws. Same answer shape as fishAccount; Gemini has no credit to read. */
export async function geminiAccount(key, { fetchImpl = fetch, timeout = 6000 } = {}) {
  try {
    const r = await fetchImpl(`${GEMINI_API}/models?pageSize=1`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(timeout) });
    // A bad key is a 400 ("API_KEY_INVALID"), not a 401; this request has nothing else that could be invalid.
    if (r.status === 400 || r.status === 401 || r.status === 403) return { ok: false, reason: 'key' };
    if (!r.ok) return { ok: false, reason: 'network' };
    addTtsModels(key, fetchImpl).catch(() => {}); // Muratus Fare: more voice models, more daily quota
    return { ok: true, credit: null };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/**
 * One reply's voice. say() as many times as needed, then end(). abort() stops at once, silently.
 * onAudio(Uint8Array) gets PCM (whole 16-bit samples); onEnd() once after the last audio; onError(err) instead
 * of onEnd when it fails (heard = whether any audio had arrived; status = the HTTP status, if there was one).
 * It never says a failure is the key's fault: a 400 is also what an unknown voice gets. The speaker checks.
 */
export class GeminiVoice {
  constructor({ key, voice = GEMINI_DEFAULT_VOICE, model = GEMINI_MODEL, fetchImpl = fetch, onAudio, onEnd, onError, audioTimeout = 8000, maxInFlight = MAX_IN_FLIGHT, cache = null }) {
    Object.assign(this, { key, voice, model, fetchImpl, onAudio, onEnd, onError, audioTimeout, maxInFlight, cache });
    this.jobs = []; // one per sentence, in the order said: { text, style, chunks, state: waiting → running → done }
    this.head = 0; // the sentence whose audio is being handed on now
    this.state = 'open'; // open → ending → done
    this.heard = false;
    this.stopper = new AbortController();
  }

  open() { return this; } // nothing to connect ahead of time

  say(text) {
    if (this.state !== 'open') return;
    const p = plain(text);
    if (!/[\p{L}\p{N}]/u.test(p.text.replace(/<[^>]*>/g, ''))) return; // nothing to say ("…", a lone cue or tag): asking would get no audio and fail the reply
    this.jobs.push({ ...p, chunks: [], state: 'waiting', odd: null, timer: null });
    this.pump();
  }

  end() {
    if (this.state !== 'open') return;
    this.state = 'ending';
    this.drain();
  }

  abort() { this.close(); }

  // Start the sentences that are waiting, up to the limit.
  pump() {
    this.merge();
    let running = this.jobs.filter((j) => j.state === 'running').length;
    for (const j of this.jobs) {
      if (running >= this.maxInFlight) break;
      if (j.state === 'waiting') { running++; this.run(j); }
    }
  }

  async run(job) {
    job.state = 'running';
    // Muratus Fare: a short line said before in this voice ("Onayladım.") plays from the phrase cache, no request.
    const key = this.cache && job.text.length <= PHRASE_MAX ? phraseKey(this.model, this.voice, job.style, job.text) : null;
    const kept = key ? this.cache.get(key) : null;
    if (kept?.length) {
      job.chunks.push(...kept);
      job.state = 'done';
      queueMicrotask(() => { if (this.state === 'done') return; this.pump(); this.drain(); });
      return;
    }
    const all = key ? [] : null;
    const arm = () => { clearTimeout(job.timer); job.timer = setTimeout(() => this.fail(new Error('Gemini stopped sending audio')), this.audioTimeout); };
    arm();
    try {
      const r = await this.fetchImpl(`${GEMINI_API}/interactions`, {
        method: 'POST', headers: { 'x-goog-api-key': this.key, 'content-type': 'application/json' },
        body: JSON.stringify(speechRequest(job.text, { voice: this.voice, model: this.model, style: [job.style, GEMINI_PACE].filter(Boolean).join(', ') })), signal: this.stopper.signal,
      });
      if (!r.ok) {
        const said = (await r.text().catch(() => '')).match(/"message"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1];
        throw Object.assign(new Error(r.status === 429 ? 'Gemini is rate limiting (the free allowance may be used up for now)' : `Gemini: ${said ?? `error ${r.status}`}`), { status: r.status });
      }
      const text = new TextDecoder();
      let rest = '', got = false;
      const line = (l) => {
        // Server-sent events: only the "data:" lines matter ("event:" repeats what's in them; "[DONE]" ends it).
        const s = l.replace(/^data:\s*/, '').trim();
        if (s[0] !== '{') return;
        let m;
        try { m = JSON.parse(s); } catch { return; }
        if (m.error) throw new Error(`Gemini: ${m.error.message ?? 'error'}`);
        if (m.delta?.type !== 'audio' || !m.delta.data) return;
        const pcm = this.whole(job, Buffer.from(m.delta.data, 'base64'));
        if (!pcm.length) return;
        got = true; arm();
        job.chunks.push(pcm);
        all?.push(pcm);
        this.drain();
      };
      for await (const part of r.body) {
        if (this.state === 'done') return;
        const lines = (rest + text.decode(part, { stream: true })).split('\n');
        rest = lines.pop();
        for (const l of lines) line(l);
      }
      line(rest);
      if (!got) throw new Error('Gemini sent no audio');
    } catch (e) {
      return this.fail(e);
    }
    if (this.state === 'done') return;
    clearTimeout(job.timer);
    job.state = 'done';
    if (all?.length && job.odd == null) { try { this.cache.set(key, all); } catch { /* a cache that can't be written is no reason to fail the reply */ } }
    this.pump();
    this.drain();
  }

  // Muratus Fare: the sentences waiting in a row are joined into the first of them (up to about 400 characters), so a
  // reply takes one or two requests instead of one per sentence. The joined ones are left empty and done.
  merge() {
    if (this.maxInFlight !== 1) return;
    const i = this.jobs.findIndex((j) => j.state === 'waiting');
    if (i < 0) return;
    const first = this.jobs[i];
    for (let k = i + 1; k < this.jobs.length; k++) {
      const j = this.jobs[k];
      if (j.state !== 'waiting' || first.text.length + j.text.length > 400) break;
      first.text = `${first.text} ${j.text}`;
      j.text = ''; j.state = 'done';
    }
  }

  // Hand on what's ready, in the order said; a sentence still streaming holds back the ones after it.
  drain() {
    while (this.state !== 'done' && this.head < this.jobs.length) {
      const j = this.jobs[this.head];
      for (const pcm of j.chunks.splice(0)) { this.heard = true; this.onAudio?.(pcm); }
      if (j.state !== 'done') return;
      this.head++;
    }
    if (this.state === 'ending') { this.close(); this.onEnd?.(); }
  }

  // PCM samples are 2 bytes; a chunk can end mid-sample, so carry the odd byte into the sentence's next one.
  whole(job, b) {
    if (job.odd != null) { b = Buffer.concat([Buffer.from([job.odd]), b]); job.odd = null; }
    if (b.length % 2) { job.odd = b[b.length - 1]; b = b.subarray(0, b.length - 1); }
    return b;
  }

  close() {
    if (this.state === 'done') return;
    this.state = 'done';
    for (const j of this.jobs) clearTimeout(j.timer);
    this.stopper.abort();
  }

  fail(err) {
    if (this.state === 'done') return;
    this.close();
    err.heard = this.heard;
    err.unsaid = this.jobs.slice(this.head).map((j) => j.text).filter(Boolean); // Muratus Fare: for the Windows voice to say instead
    this.onError?.(err);
  }
}
