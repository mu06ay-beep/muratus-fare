// GG Agent passes a tool call's streaming arguments on as a character count only; the provider layer (gg-ai) has
// the text itself. This puts the call's id, name and the new piece of its JSON back on the event, so the sidekick
// can show code while write_file is still being written (codeview.mjs). Run by bundle.sh before bundling; it changes
// nothing if already done, and stops the build if the library moved so the patch no longer fits.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../node_modules/@kenkaiiii/gg-agent/dist/index.js', import.meta.url));
const src = readFileSync(file, 'utf8');
const MARK = 'argsJson: event.argsJson, /* muratus: codeview */';
if (src.includes(MARK)) process.exit(0);
const from = /(type: "toolcall_delta",\s*)(chars: chunkChars\s*\})/g;
const hits = src.match(from)?.length ?? 0;
if (hits !== 1) {
  console.error(`patches/gg-agent-toolcall-args: expected one toolcall_delta yield in gg-agent, found ${hits}`);
  process.exit(1);
}
writeFileSync(file, src.replace(from, `$1id: event.id, name: event.name, ${MARK}\n              $2`));
console.log('patched gg-agent: tool call arguments stream through');
