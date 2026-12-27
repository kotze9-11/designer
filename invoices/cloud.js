// Runs My invoices as a normal website: sign-in and storage through the same Supabase
// project as the DB Board Designer, a copy on the device for when there is no internet,
// PDF sharing and the browser's own speech-to-text.
(() => {
  const cfg = window.DBB_CONFIG, COLS = ['settings', 'invoices', 'clients', 'items', 'expenses'];
  const sb = window.supabase?.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  const $ = s => document.querySelector(s);
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  let uid = '', email = '', cache = null, queue = [], subs = {}, busy = false, state = 'Loading', openDb;
  const dbReady = new Promise(r => openDb = r);
  const keep = () => { write('inv-cache-' + uid, cache); write('inv-queue-' + uid, queue) };
  const emit = c => subs[c]?.({ docs: Object.entries(cache[c]).map(([id, d]) => ({ id, data: () => structuredClone(d) })), metadata: { fromCache: false } });
  const offline = e => !navigator.onLine || /fetch|network|load failed|timeout/i.test(e?.message || '');
  const say = t => { state = t; const n = $('#syncstate'); if (n) n.textContent = t };

  // Send waiting changes one at a time, in order. What fails for lack of internet stays in the queue.
  async function flush() {
    while (queue.length) {
      const q = queue[0], t = sb.from('invoice_docs');
      const { error } = q.del ? await t.delete().match({ user_id: uid, col: q.c, id: q.id })
        : await t.upsert({ user_id: uid, col: q.c, id: q.id, data: q.d, updated_at: new Date().toISOString() });
      if (error) throw error;
      queue.shift(); keep();
    }
  }
  async function pull() {
    const fresh = Object.fromEntries(COLS.map(c => [c, {}]));
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('invoice_docs').select('col,id,data').order('col').order('id').range(from, from + 999);
      if (error) throw error;
      for (const r of data) if (fresh[r.col]) fresh[r.col][r.id] = r.data;
      if (data.length < 1000) break;
    }
    for (const q of queue) q.del ? delete fresh[q.c][q.id] : fresh[q.c][q.id] = q.d;
    for (const c of COLS) if (JSON.stringify(sorted(fresh[c])) !== JSON.stringify(sorted(cache[c]))) { cache[c] = fresh[c]; emit(c) }
    keep();
  }
  const sorted = o => o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map(k => [k, sorted(o[k])])) : Array.isArray(o) ? o.map(sorted) : o;
  // Customer orders and their private links. Quietly off until orders.sql has been run.
  const shop = { on: false, orders: [], links: {} };
  async function shopData() {
    const [o, l] = await Promise.all([sb.from('orders').select('*').order('created_at', { ascending: false }).limit(200), sb.from('order_links').select('key,client_id,active')]);
    if (o.error || l.error) { console.warn(o.error || l.error); return }
    const was = JSON.stringify(shop);
    shop.on = true; shop.orders = o.data; shop.links = Object.fromEntries(l.data.map(x => [x.client_id, x]));
    if (JSON.stringify(shop) !== was) window.INV_CLOUD.changed?.();
  }
  const must = ({ error }) => { if (error) throw error };
  let again = false;
  async function sync() {
    if (!uid) return;
    if (busy) { again = true; return }
    busy = true;
    try { await flush(); await pull(); say('Saved online'); banner(''); await shopData() }
    catch (e) {
      console.warn(e);
      if (offline(e)) say(queue.length ? queue.length + ' changes waiting for internet' : 'No internet, showing the saved copy');
      else { say('Not saving online'); banner(/invoice_docs|PGRST205|42P01/.test((e.code || '') + e.message) ? 'One setup step is left: run invoices.sql in Supabase. Until then your work is only on this device.' : 'Your changes are only on this device for now. Check your internet, or sign out and in again.') }
    } finally { busy = false; if (again) { again = false; sync() } }
  }
  const banner = t => { let b = $('#syncbar'); if (!b) { b = document.createElement('div'); b.id = 'syncbar'; b.setAttribute('role', 'status'); b.style.cssText = 'background:#ffe08a;color:#1b1b1b;padding:10px 16px;font-weight:600;font-size:14px'; document.body.prepend(b) } b.textContent = t; b.hidden = !t };

  const db = {
    collection: c => ({ onSnapshot(cb) { subs[c] = cb; setTimeout(() => emit(c), 0) } }),
    doc(p) {
      const [c, id] = p.split('/');
      const change = q => { queue = queue.filter((x, i) => (busy && i === 0) || x.c !== c || x.id !== id); queue.push(q); q.del ? delete cache[c][id] : cache[c][id] = q.d; keep(); emit(c); clearTimeout(db.t); db.t = setTimeout(sync, 250) };
      return { set: async d => change({ c, id, d }), delete: async () => change({ c, id, del: true }) };
    }
  };
  async function save({ filename, data }) {
    const a = document.createElement('a'), u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: /pdf$/.test(filename) ? 'application/pdf' : /csv$/.test(filename) ? 'text/csv' : 'application/json' }));
    a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    return { status: 'saved' };
  }
  // The phone's own share sheet, with the PDF attached. Returns false where the browser can't do it.
  window.INV_SHARE = async (filename, bytes, text) => {
    const f = new File([bytes], filename, { type: 'application/pdf' });
    if (!navigator.canShare?.({ files: [f] })) return false;
    try { await navigator.share({ files: [f], text }) } catch (e) { if (e.name !== 'AbortError') return false }
    return true;
  };
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  function speech() {
    if (!SR) return null;
    let st = () => {}, fi = () => {}, pa = () => {}, rec = null, reason = 'stopped', ended = null;
    return {
      onState: f => st = f, onFinal: f => fi = f, onPartial: f => pa = f,
      async start() {
        if (rec) return;
        rec = new SR(); rec.lang = 'en-ZA'; rec.interimResults = true; rec.continuous = !/Android/i.test(navigator.userAgent); reason = 'stopped';
        let done = 0;
        rec.onresult = e => { let live = ''; for (let i = done; i < e.results.length; i++) { const t = e.results[i][0].transcript.trim(); if (e.results[i].isFinal) { done = i + 1; if (t) fi({ text: ' ' + t }) } else live += ' ' + t } pa({ text: live }) };
        rec.onerror = e => { reason = /not-allowed|service/.test(e.error) ? 'not_granted' : /no-speech|aborted/.test(e.error) ? 'stopped' : 'upstream_error' };
        const over = new Promise(r => ended = r);
        rec.onend = () => { rec = null; pa({ text: '' }); st({ state: 'idle', reason }); ended() };
        rec.over = over; rec.start(); st({ state: 'listening' });
      },
      async stop() { if (!rec) return; const o = rec.over; rec.stop(); await o }
    };
  }
  window.claude = { use: async n => n === 'db' ? dbReady : n === 'downloads' ? { save } : n === 'dictation' ? speech() : null };

  function enter(user) {
    if (uid === user.id) return;
    uid = user.id; email = user.email || '';
    cache = read('inv-cache-' + uid, null) || {}; for (const c of COLS) cache[c] ??= {};
    queue = read('inv-queue-' + uid, []);
    const first = !localStorage.getItem('inv-cache-' + uid);
    const go = () => { $('#gate').hidden = true; openDb(db) };
    if (first) sync().then(go); else { go(); sync() }
    navigator.storage?.persist?.();
  }
  window.INV_CLOUD = {
    info: () => ({ email, state }), sync, shop,
    async setOrder(id, patch) { must(await sb.from('orders').update(patch).eq('id', id)); await shopData() },
    async setLink(client_id, on) {
      const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');
      must(await (on ? sb.from('order_links').upsert({ key, client_id, active: true, user_id: uid }, { onConflict: 'user_id,client_id' }) : sb.from('order_links').delete().match({ user_id: uid, client_id })));
      await shopData();
    },
    async call(body) {
      const { data, error } = await sb.functions.invoke('orders', { body });
      if (!error) return data;
      let j = null; try { j = await error.context.json() } catch {}
      throw Error(j?.error || (error.name === 'FunctionsFetchError' ? 'No internet, or the "orders" function is not set up in Supabase yet.' : 'The "orders" function in Supabase is not working yet.'));
    },
    async signOut() {
      await sync();
      if (queue.length) return queue.length + ' changes have not been saved online yet. Get internet first, then sign out.';
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      localStorage.removeItem('inv-cache-' + uid); localStorage.removeItem('inv-queue-' + uid); localStorage.removeItem('inv-draft');
      location.reload();
    }
  };
  addEventListener('online', sync); addEventListener('focus', sync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync() });
  setInterval(() => { if (!document.hidden) sync() }, 60000);

  document.addEventListener('DOMContentLoaded', async () => {
    const msg = t => $('#g-msg').textContent = t, form = $('#g-form');
    form.addEventListener('submit', async e => {
      e.preventDefault(); const make = e.submitter?.id === 'g-new', em = $('#g-email').value.trim(), pw = $('#g-pass').value;
      if (make && pw.length < 8) return msg('Choose a password of at least 8 characters.');
      form.querySelectorAll('button').forEach(b => b.disabled = true); msg('One moment…');
      try {
        const { data, error } = make ? await sb.auth.signUp({ email: em, password: pw, options: { emailRedirectTo: location.href.split('#')[0] } }) : await sb.auth.signInWithPassword({ email: em, password: pw });
        if (error) msg(/invalid/i.test(error.message) ? 'Wrong email or password. Use the same ones as your DB Board Designer.' : /confirm/i.test(error.message) ? 'Click the link in the email you were sent first, then sign in.' : error.message);
        else if (data.session) { $('#g-pass').value = ''; msg(''); enter(data.session.user) }
        else msg('Check your email and click the link, then sign in here.');
      } catch { msg('No internet connection. Try again.') }
      form.querySelectorAll('button').forEach(b => b.disabled = false);
    });
    if (!sb) return msg('The app could not load. Check your internet and open it again.');
    const { data } = await sb.auth.getSession().catch(() => ({ data: {} }));
    if (data?.session) return enter(data.session.user);
    $('#g-wait').hidden = true; form.hidden = false;
    sb.auth.onAuthStateChange((_, s) => { if (s?.user) setTimeout(() => enter(s.user), 0) });
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
