import assert from 'node:assert/strict';
import { partialField, createCodeStream } from '../codeview.mjs';

// Reading a field out of JSON that stops anywhere: only whole characters, escapes decoded, never a half escape.
const file = { path: 'C:\\kod\\merhaba.py', content: 'print("Merhaba")\n\tx = "\u00e7"\nçık \\ son' };
const full = JSON.stringify(file);
let prev = '';
for (let n = 0; n <= full.length; n++) {
  const t = partialField(full.slice(0, n), 'content');
  if (t == null) { assert.equal(prev, '', 'content starts once'); continue; }
  assert.ok(t.startsWith(prev), `the text only grows (${n})`);
  prev = t;
}
assert.equal(prev, file.content);
assert.equal(partialField(full, 'path'), file.path);
assert.equal(partialField('{"pa', 'path'), null);
assert.equal(partialField('{"content": "a\\', 'content'), 'a', 'a cut-off escape waits');
assert.equal(partialField('{"content": "a\\u00', 'content'), 'a', 'a cut-off \\u waits');
assert.equal(partialField('{"content": "a\\u00e7"', 'content'), 'aç');
// A key's name inside the content (escaped quotes) isn't the key.
assert.equal(partialField(JSON.stringify({ content: 'x = {"path": 1}', path: 'a.py' }), 'path'), 'a.py');

// The stream: pieces in, the overlay gets only what's new, then the exact final text, then done.
{
  const sent = []; let clock = 0;
  const s = createCodeStream((m) => sent.push(m), { every: 50, now: () => clock });
  for (const p of full.match(/.{1,7}/gs)) { clock += 20; s.delta({ id: 't1', name: 'write_file', argsJson: p }); }
  s.delta({ id: 'x', name: 'read_file', argsJson: '{"path":"a"}' });
  assert.ok(sent.length > 1 && sent.every((m) => m.kind === 'code' && m.id === 't1'), 'other tools are not shown');
  assert.ok(sent.length < full.length / 7, 'at most one message per interval');
  let text = '';
  const apply = (m) => { text = text.slice(0, m.at) + m.add; };
  sent.forEach(apply);
  s.start('t1', 'write_file', file);
  apply(sent.at(-1));
  assert.equal(text, file.content, 'it ends on exactly what is written');
  assert.equal(sent.at(-1).path, 'merhaba.py');
  s.end('t1', false);
  assert.deepEqual([sent.at(-1).done, sent.at(-1).error], [true, false]);
  assert.equal(s.open, 0);
}
// A provider that streams under another id than the call runs with: the waiting one is taken over, sent whole.
{
  const sent = [];
  const s = createCodeStream((m) => sent.push(m), { every: 0 });
  s.delta({ id: 'a', name: 'write_file', argsJson: '{"path":"x.py","content":"ab' });
  s.start('b', 'write_file', { path: 'x.py', content: 'abc' });
  assert.deepEqual([sent.at(-1).id, sent.at(-1).at, sent.at(-1).add], ['b', 0, 'abc']);
  s.finish();
  assert.equal(sent.at(-1).done, true);
  assert.equal(s.open, 0);
}
// No streaming at all (a provider that doesn't): the code still shows, whole, when the call runs.
{
  const sent = [];
  const s = createCodeStream((m) => sent.push(m));
  s.start('c', 'write_file', { path: '/a/b.py', content: 'x=1' });
  assert.deepEqual([sent[0].path, sent[0].add], ['b.py', 'x=1']);
}
console.log('codeview tests: passed');
