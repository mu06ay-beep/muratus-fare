import assert from 'node:assert/strict';
import { GeminiVoice, createPhraseCache, phraseKey, PHRASE_MAX } from '../gemini.mjs';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
// One audio event, as Gemini sends it (checked against the live API).
const audio = (bytes) => `event: step.delta\ndata: ${JSON.stringify({ index: 0, delta: { mime_type: 'audio/l16', data: b64(bytes), channels: 1, sample_rate: 24000, type: 'audio' }, event_type: 'step.delta' })}\n\n`;
const DONE = 'event: done\ndata: [DONE]\n\n';

// A streamed response body the test feeds by hand.
class Body {
  constructor() { this.parts = []; this.over = false; this.wake = null; }
  push(s) { this.parts.push(Buffer.from(s)); this.wake?.(); }
  close() { this.over = true; this.wake?.(); }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (this.parts.length) yield this.parts.shift();
      if (this.over) return;
      await new Promise((r) => { this.wake = r; });
    }
  }
}
// A fake fetch: every call gets its own Body (or the response `answer` gives), and is kept for the test to read.
const run = (opts = {}, answer = null) => {
  const got = { audio: [], ended: 0, errors: [] }, calls = [];
  const fetchImpl = async (url, init) => {
    const call = { url, init, sent: JSON.parse(init.body), body: new Body() };
    calls.push(call);
    return answer?.(call) ?? { ok: true, status: 200, body: call.body };
  };
  const v = new GeminiVoice({ key: 'AIza-test', voice: 'Puck', fetchImpl, onAudio: (a) => got.audio.push([...a]), onEnd: () => got.ended++, onError: (e) => got.errors.push(e), ...opts });
  return { v, got, calls };
};

// Muratus Fare: phrase cache. A short line said once in a voice is played from disk after that, with no request;
// a long one, another voice, or a different line still asks Gemini.
{
  const os = await import('node:os'), fsp = await import('node:fs'), pth = await import('node:path');
  const dir = fsp.mkdtempSync(pth.join(os.tmpdir(), 'phrases-'));
  const cache = createPhraseCache(dir);
  const first = run({ cache });
  first.v.say('Onayladım.'); first.v.end();
  await tick();
  assert.equal(first.calls.length, 1, 'the first time it is asked for');
  first.calls[0].body.push(audio([1, 2, 3, 4])); first.calls[0].body.push(DONE); first.calls[0].body.close();
  await tick(20);
  assert.deepEqual(first.got.audio, [[1, 2, 3, 4]]);
  assert.equal(first.got.ended, 1);
  assert.equal(fsp.readdirSync(dir).filter((n) => n.endsWith('.pcm')).length, 1, 'kept on disk');
  // A new reply (and a fresh cache object, as after a restart) plays it without a request.
  const again = run({ cache: createPhraseCache(dir) });
  again.v.say('onayladım.'); again.v.end();
  await tick(20);
  assert.equal(again.calls.length, 0, 'no request the second time');
  assert.deepEqual(again.got.audio, [[1, 2, 3, 4]]);
  assert.equal(again.got.ended, 1);
  // Another voice is another key.
  const other = run({ cache, voice: 'Charon' });
  other.v.say('Onayladım.'); other.v.end();
  await tick();
  assert.equal(other.calls.length, 1, 'another voice asks again');
  other.v.abort();
  // Long text is never kept.
  const long = 'x'.repeat(PHRASE_MAX + 1);
  assert.notEqual(phraseKey('m', 'v', '', long), null);
  const big = run({ cache });
  big.v.say(long); big.v.end();
  await tick();
  big.calls[0].body.push(audio([5, 6])); big.calls[0].body.push(DONE); big.calls[0].body.close();
  await tick(20);
  assert.equal(fsp.readdirSync(dir).filter((n) => n.endsWith('.pcm')).length, 1, 'long text is not kept');
  // A failed request keeps nothing.
  const bad = run({ cache }, () => ({ ok: false, status: 429, text: async () => '' }));
  bad.v.say('Tamam.'); bad.v.end();
  await tick(20);
  assert.equal(bad.got.errors.length, 1);
  assert.equal(fsp.readdirSync(dir).filter((n) => n.endsWith('.pcm')).length, 1, 'a failure keeps nothing');
  fsp.rmSync(dir, { recursive: true, force: true });
}
console.log('phrase cache tests passed');
