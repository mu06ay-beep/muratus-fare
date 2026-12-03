// What Jarvis is doing and has done, in plain words, for the panel: "Reading notes.md" while a tool runs,
// then "Read notes.md" in the recent list. Only names a file, app or site,
// never a path, a command or what was typed.
// Either slash, whatever the OS: a Windows path must never show in full on a Mac, or the other way round.
const base = (p) => String(p ?? '').split(/[\\/]+/).filter(Boolean).at(-1) || 'bir klasör';
const host = (u) => { try { return new URL(String(u)).hostname.replace(/^www\./, ''); } catch { return 'bir sayfa'; } };
const short = (s, n = 28) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const appOf = (t) => { t = String(t ?? '').trim(); return !t || t === 'screen' || t === 'front' || t.startsWith('window:') ? '' : short(t, 20); };

// [while it runs, once it's done] for a tool call; null for the ones that aren't worth a line.
export function describe(name, args = {}) {
  // Muratus Fare: Turkish, written as "Verb: thing" so no suffix has to agree with a name.
  switch (name) {
    case 'take_screenshot': { const a = appOf(args.target); return a ? [`Bakıyorum: ${a}`, `Bakıldı: ${a}`] : ['Ekranına bakıyorum', 'Ekranına bakıldı']; }
    case 'list_windows': return ['Pencerelerini kontrol ediyorum', 'Pencereler kontrol edildi'];
    case 'read_window': { const a = appOf(args.target); return a ? [`Okuyorum: ${a}`, `Okundu: ${a}`] : ['Bir pencereyi okuyorum', 'Bir pencere okundu']; }
    case 'act_in_app': { const a = appOf(args.target); return a ? [`Çalışıyorum: ${a}`, `Çalışıldı: ${a}`] : ['Bir uygulamada çalışıyorum', 'Bir uygulamada çalışıldı']; }
    case 'draw': return (args.beats ?? []).length ? ['Ekranına çiziyorum', 'Ekranına çizildi'] : ['Çizimi değiştiriyorum', 'Çizim değiştirildi'];
    case 'see_photo': return args.url ? [`Resme bakıyorum: ${host(args.url)}`, `Resme bakıldı: ${host(args.url)}`] : ['Bir resme bakıyorum', 'Bir resme bakıldı'];
    case 'noledge_ask': return ['Belgelerine bakıyorum (noledge)', 'Belgelerine bakıldı (noledge)'];
    case 'noledge_add': { const n = args.path ? short(base(args.path)) : String(args.title ?? 'bir not').slice(0, 40); return [`noledge'e ekliyorum: ${n}`, `noledge'e eklendi: ${n}`]; }
    case 'read_file': return [`Okuyorum: ${short(base(args.path))}`, `Okundu: ${short(base(args.path))}`];
    case 'list_files': return [`İçine bakıyorum: ${short(base(args.dir))}`, `İçine bakıldı: ${short(base(args.dir))}`];
    case 'search_files': return ['Dosyalarında arıyorum', 'Dosyalarında arandı'];
    case 'write_file': return [`Kaydediyorum: ${short(base(args.path))}`, `Kaydedildi: ${short(base(args.path))}`];
    case 'run_command': return ['Bir komut çalıştırıyorum', 'Bir komut çalıştırıldı'];
    case 'web_fetch': return [`Açıyorum: ${host(args.url)}`, `Okundu: ${host(args.url)}`];
    case 'web_search': return ['İnternette arıyorum', 'İnternette arandı'];
    case 'remember_commitment': return ['Hatırlatma ekliyorum', 'Hatırlatma eklendi'];
    case 'update_commitment': return ['Hatırlatmayı güncelliyorum', 'Hatırlatma güncellendi'];
    case 'forget_fact': return ['Unutuyorum', 'Unutuldu'];
    case 'start_focus': return ['Odak bloğu başlatıyorum', 'Odak bloğu başlatıldı'];
    case 'stop_focus': return ['Odak bloğunu bitiriyorum', 'Odak bloğu bitti'];
    case 'snooze_reminder': return ['Hatırlatmayı erteliyorum', 'Hatırlatma ertelendi'];
    case 'use_skill': return [`Uyguluyorum: ${short(args.name)}`, `Uygulandı: ${short(args.name)}`];
    case 'save_skill': return [`Öğreniyorum: ${short(args.name)}`, `Öğrenildi: ${short(args.name)}`];
    case 'forget_skill': return ['Bir beceriyi unutuyorum', 'Bir beceri unutuldu'];
    case 'add_connection': return args.name ? [`Bağlanıyorum: ${short(args.name)}`, `Bağlandı: ${short(args.name)}`] : ['Bağlantıları kontrol ediyorum', 'Bağlantılar kontrol edildi'];
    case 'remove_connection': return [`Kaldırıyorum: ${short(args.name)}`, `Kaldırıldı: ${short(args.name)}`];
    case 'connection_tools': return [`Kontrol ediyorum: ${short(args.server)}`, `Kontrol edildi: ${short(args.server)}`];
    case 'use_connection': return [`Kullanıyorum: ${short(args.server)}`, `Kullanıldı: ${short(args.server)}`];
    case 'schedule_job': return [`Zamanlıyorum: ${short(args.title)}`, `Zamanlandı: ${short(args.title)}`];
    case 'update_job': return args.action === 'run_now' ? ['Bir işi başlatıyorum', 'Bir iş başlatıldı'] : ['Bir işi güncelliyorum', 'Bir iş güncellendi'];
    case 'open': {
      const t = String(args.target ?? '');
      const what = /^https?:\/\//i.test(t) ? host(t) : short(base(t));
      return [`Açıyorum: ${what}`, `Açıldı: ${what}`];
    }
    default: return null;
  }
}

// The recent list: newest first, at most `max` lines. A failed tool says so.
export function createActivity({ max = 12, now = () => Date.now() } = {}) {
  const recent = [];
  const running = new Map();
  const add = (kind, text) => { recent.unshift({ at: now(), kind, text }); recent.length = Math.min(recent.length, max); };
  return {
    recent,
    asked(text) { add('ask', short(text, 80)); },
    // A drawing handed part of the work on: said in the list like anything else it did.
    handoff(task) { add('did', `Devredildi: ${short(task, 60)}`); },
    // A skill the learning pass kept, so nothing is learned silently.
    learned(name, updated = false) { add('did', `${updated ? 'İyileştirildi' : 'Öğrenildi'}: ${short(name, 60)}`); },
    // Every tool is tracked, even ones with no line, so stopped() can say which never finished.
    start(id, name, args) { const d = describe(name, args); running.set(id, d); return d?.[0] ?? null; },
    end(id, isError) { const d = running.get(id); running.delete(id); if (d) add(isError ? 'bad' : 'did', isError ? `Bitirilemedi: ${d[1]}` : d[1]); },
    // What it's doing right now (the newest tool still running), or null.
    doing() { return [...running.values()].filter(Boolean).at(-1)?.[0] ?? null; },
    // The request ended: the ids of tools that never reported back (it was cancelled mid-call).
    stopped() { const left = [...running.keys()]; running.clear(); return left; },
  };
}
