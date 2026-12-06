// The code window: a file the sidekick is writing, shown beside it as the model writes it (the sidecar's codeview.mjs
// reads write_file's streaming arguments). Dark glass with the stepped pixel frame, the file's name, line numbers,
// simple colours for Python and the like, a caret at the end while it writes, and it follows to the newest line.
// It only shows: click-through like the rest of the overlay. It fades a few seconds after the file is saved.
// Messages: { kind: 'code', id, path, at, add, done?, error? }: the text from offset `at` on is `add`.
// API: Jarvis.codeView.handle(m), .open
(() => {
  const R = window.Jarvis;
  if (typeof document === 'undefined') return;

  const KEEP = 9000; // ms on screen after it's saved
  const SHOW = 400; // lines drawn at most (the newest), so a long file stays quick
  const css = `
.cv { --s: 2px; --ink: #f2ebdd; --dim: #8c90a8; --frame: #c9bfa9;
  --notch: polygon(
    calc(var(--s) * 2) 0, calc(100% - var(--s) * 2) 0, calc(100% - var(--s) * 2) var(--s), calc(100% - var(--s)) var(--s),
    calc(100% - var(--s)) calc(var(--s) * 2), 100% calc(var(--s) * 2), 100% calc(100% - var(--s) * 2),
    calc(100% - var(--s)) calc(100% - var(--s) * 2), calc(100% - var(--s)) calc(100% - var(--s)),
    calc(100% - var(--s) * 2) calc(100% - var(--s)), calc(100% - var(--s) * 2) 100%, calc(var(--s) * 2) 100%,
    calc(var(--s) * 2) calc(100% - var(--s)), var(--s) calc(100% - var(--s)), var(--s) calc(100% - var(--s) * 2),
    0 calc(100% - var(--s) * 2), 0 calc(var(--s) * 2), var(--s) calc(var(--s) * 2), var(--s) var(--s), calc(var(--s) * 2) var(--s));
  position: fixed; left: 0; top: 0; z-index: 5; width: 470px; max-width: calc(100vw - 24px); box-sizing: border-box; padding: 2px;
  background: var(--frame); clip-path: var(--notch); pointer-events: none; will-change: transform;
  opacity: 0; visibility: hidden; transition: opacity .25s ease, visibility 0s .25s; }
.cv.on { opacity: 1; visibility: visible; transition: opacity .2s ease; }
.cv-in { background: rgba(12, 14, 30, .96); color: var(--ink); clip-path: var(--notch); font: 12px/18px 'Martian Mono', ui-monospace, Consolas, monospace; }
.cv-head { display: flex; align-items: center; gap: 8px; padding: 7px 12px 6px; border-bottom: 1px solid rgba(201, 191, 169, .25); }
.cv-dot { flex: none; width: 6px; height: 6px; background: var(--ink); box-shadow: 0 0 6px var(--ink); }
.cv.writing .cv-dot { animation: cv-blink 1s steps(2, start) infinite; }
.cv-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.cv-state { flex: none; color: var(--dim); font-size: 11px; }
.cv.err .cv-state { color: #ff9a8a; }
.cv-body { max-height: 306px; overflow: hidden; padding: 6px 0 8px; }
.cv-body pre { margin: 0; white-space: pre; tab-size: 4; }
.cv-ln { display: inline-block; width: 3.2em; padding-right: 10px; text-align: right; color: #4b5070; user-select: none; }
.cv-caret { display: inline-block; width: 7px; height: 13px; margin-left: 1px; vertical-align: -2px; background: var(--ink); animation: cv-blink 1s steps(2, start) infinite; }
.cv-k { color: #ffb86b; } .cv-s { color: #a8e6a1; } .cv-c { color: #7d84a6; font-style: italic; } .cv-n { color: #f2a3d8; } .cv-f { color: #8fd3ff; }
@keyframes cv-blink { to { visibility: hidden; } }`;
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  const el = document.createElement('div');
  el.className = 'cv';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="cv-in"><div class="cv-head"><span class="cv-dot"></span><span class="cv-name"></span><span class="cv-state"></span></div><div class="cv-body"><pre></pre></div></div>';
  const $ = (s) => el.querySelector(s);
  const mount = () => document.body.appendChild(el);
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);

  // Colours: keywords of Python and JavaScript, strings, comments (# or //), numbers, and a name before "(".
  const KW = new Set(('False None True and as assert async await break class continue def del elif else except finally for from global if import in is ' +
    'lambda nonlocal not or pass raise return try while with yield print self const let var function new this typeof of export default switch case null undefined true false').split(' '));
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const TOKEN = /(#.*$|\/\/.*$)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)(?=\s*\()|([A-Za-z_]\w*)/gm;
  const paint = (line) => {
    let out = '', last = 0, m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(line))) {
      out += esc(line.slice(last, m.index));
      const [t, com, str, num, fn, word] = m;
      out += com ? `<span class="cv-c">${esc(t)}</span>` : str ? `<span class="cv-s">${esc(t)}</span>` : num ? `<span class="cv-n">${t}</span>`
        : fn ? (KW.has(fn) ? `<span class="cv-k">${fn}</span>` : `<span class="cv-f">${fn}</span>`) : KW.has(word) ? `<span class="cv-k">${word}</span>` : esc(t);
      last = m.index + t.length;
      if (!t.length) TOKEN.lastIndex++;
    }
    return out + esc(line.slice(last));
  };

  let cur = null, text = '', dirty = false, hideAt = 0, near = null;
  const render = () => {
    dirty = false;
    const lines = text.split('\n'), from = Math.max(0, lines.length - SHOW);
    const writing = cur && !cur.done;
    $('pre').innerHTML = lines.slice(from).map((l, i) => `<span class="cv-ln">${from + i + 1}</span>${paint(l)}`).join('\n') + (writing ? '<span class="cv-caret"></span>' : '');
    const body = $('.cv-body');
    body.scrollTop = body.scrollHeight; // the newest line in view
    $('.cv-name').textContent = cur?.path || 'yeni dosya';
    $('.cv-state').textContent = !cur ? '' : cur.error ? 'kaydedilemedi' : cur.done ? `kaydedildi · ${lines.length} satır` : `yazıyorum · ${lines.length} satır`;
    el.classList.toggle('writing', !!writing);
    el.classList.toggle('err', !!cur?.error);
  };

  // Beside the sidekick, on the roomier side, kept on screen. The agent layer hands us the kit (agent-cards.js does
  // the same), so it follows the body as it moves.
  const place = () => {
    if (!el.classList.contains('on')) return;
    const w = el.offsetWidth, h = el.offsetHeight, S = R.safe ?? { left: 0, right: 0, top: 0, bottom: 0 };
    const l = S.left + 12, r = innerWidth - S.right - 12, t = S.top + 12, b = innerHeight - S.bottom - 12;
    let x, y;
    if (near) {
      const gap = near.R * 2 + 18, right = near.x < (l + r) / 2;
      const fits = (v) => v >= l && v + w <= r;
      x = right ? near.x + gap : near.x - gap - w;
      if (!fits(x)) x = right ? near.x - gap - w : near.x + gap; // no room there: the other side
      y = near.y - h * 0.45;
      // No room on either side (a narrow screen): under the head, or over it near the bottom.
      if (!fits(x)) { x = near.x - w / 2; y = near.y + near.R * 2.4; if (y + h > b) y = near.y - near.R * 2.4 - h; }
    } else { x = r - w; y = b - h; }
    x = Math.max(l, Math.min(x, r - w)); y = Math.max(t, Math.min(y, b - h));
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };
  const orig = R.agentPlugin;
  if (orig) R.agentPlugin = (k) => {
    const p = orig(k);
    if (!p) return p;
    const { update } = p;
    p.update = (dt, env) => { update?.(dt, env); near = { x: k.m.x, y: k.m.y, R: k.R }; place(); };
    return p;
  };
  const tick = () => {
    if (dirty) render();
    if (hideAt && Date.now() > hideAt) { hideAt = 0; el.classList.remove('on'); cur = null; }
    place();
    if (el.classList.contains('on') || dirty) requestAnimationFrame(tick); else ticking = false;
  };
  let ticking = false;
  const wake = () => { if (!ticking) { ticking = true; requestAnimationFrame(tick); } };

  R.codeView = {
    handle(m) {
      if (!cur || cur.id !== m.id) { cur = { id: m.id, path: '', done: false, error: false }; text = ''; } // a new file: start over
      text = text.slice(0, m.at ?? text.length) + (m.add ?? '');
      if (m.path) cur.path = m.path;
      if (m.done) { cur.done = true; cur.error = !!m.error; hideAt = Date.now() + KEEP; } else hideAt = 0;
      el.classList.add('on');
      dirty = true;
      wake();
    },
    get open() { return el.classList.contains('on'); },
  };
})();
