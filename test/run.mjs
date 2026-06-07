/**
 * Pruebas de Marchito en "los dos navegadores":
 * ejecuta el código REAL (content script + service worker) dentro de un DOM
 * simulado (jsdom) y bajo dos formas de la API de extensiones:
 *   - chrome  → global `chrome.*`  (estilo Chrome/Edge)
 *   - firefox → global `browser.*` (estilo Firefox, solo promesas)
 *
 *   node test/run.mjs
 */
import { JSDOM } from 'jsdom';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const CONTENT = readFileSync(new URL('../src/content/marchito.js', import.meta.url), 'utf8');
const SW = readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');

// ---------------------------------------------------------------- mini-runner
let pass = 0, fail = 0;
const fails = [];
function ok(name, cond) {
  if (cond) { pass++; }
  else { fail++; fails.push(name); console.log('  ✗ ' + name); }
}
function eq(name, a, b) { ok(`${name} (esperado ${JSON.stringify(b)}, obtenido ${JSON.stringify(a)})`, a === b); }
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await tick(); };
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------------------------------------------------------------- mock API
function makeApi(mode) {
  const store = {};
  const onChanged = [];
  const messageHandlers = [];
  const installed = [];
  const sent = [];
  const tabs = [];
  const isFirefox = mode === 'firefox';

  const pick = (keys) => {
    const list = keys == null ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
    const out = {};
    for (const k of list) if (k in store) out[k] = store[k];
    return out;
  };

  const local = {
    get(keys, cb) {
      const res = pick(keys);
      if (isFirefox) return Promise.resolve(res); // Firefox: ignora callback
      if (typeof cb === 'function') { cb(res); return undefined; }
      return Promise.resolve(res);
    },
    set(obj, cb) {
      const changes = {};
      for (const k of Object.keys(obj)) changes[k] = { newValue: obj[k], oldValue: store[k] };
      Object.assign(store, obj);
      for (const l of onChanged) l(changes, 'local');
      if (isFirefox) return Promise.resolve();
      if (typeof cb === 'function') { cb(); return undefined; }
      return Promise.resolve();
    },
  };

  return {
    __store: store, __sent: sent, __tabs: tabs,
    __onChanged: onChanged, __messageHandlers: messageHandlers, __installed: installed,
    storage: { local, onChanged: { addListener: (fn) => onChanged.push(fn) } },
    runtime: {
      id: 'marchito-test',
      onInstalled: { addListener: (fn) => installed.push(fn) },
      onMessage: { addListener: (fn) => messageHandlers.push(fn) },
      sendMessage: (msg) => {
        sent.push(msg);
        for (const h of messageHandlers) h(msg, { id: 'marchito-test' }, () => {});
        return Promise.resolve();
      },
      getURL: (p) => 'chrome-extension://test/' + p,
    },
    tabs: { create: (o) => { tabs.push(o); return Promise.resolve(o); } },
  };
}

// ---------------------------------------------------------------- boot content
async function bootContent({ url, mode, settings, counts }) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url, runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const win = dom.window;
  const api = makeApi(mode);
  if (settings) api.__store.settings = settings;
  if (counts) api.__store.counts = counts;
  if (mode === 'firefox') win.browser = api; else win.chrome = api;
  // jsdom no implementa IntersectionObserver: lo mockeamos para poder dirigir el
  // conteo por viewport (TikTok For You / Reels) de forma determinista.
  const observers = [];
  win.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; this.targets = new Set(); observers.push(this); }
    observe(el) { this.targets.add(el); }
    unobserve(el) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); }
  };
  const clock = { t: 100000 };
  win.Date.now = () => clock.t;
  await tick(); // deja que readyState llegue a 'complete'
  vm.runInContext(CONTENT, dom.getInternalVMContext());
  await flush();
  const nav = (path) => { win.history.pushState(null, '', path); };
  const fireNav = () => win.dispatchEvent(new win.Event('yt-navigate-finish'));
  const q = (sel) => win.document.querySelector(sel);
  // Helpers de viewport: añadir un <video> y simular que entra en pantalla.
  const addVideo = (src = '') => { const v = win.document.createElement('video'); if (src) v.src = src; win.document.body.appendChild(v); return v; };
  const seeVideo = (el, ratio = 1) => {
    for (const o of observers) {
      if (o.targets.has(el)) o.cb([{ target: el, isIntersecting: ratio > 0, intersectionRatio: ratio }], o);
    }
  };
  // Permanecer ATTENTION_MS (2s) en el item actual para que cuente: registra la
  // clave (1er applyState), avanza el reloj y vuelve a aplicar (2º applyState).
  const dwell = (ms = 2000) => { fireNav(); clock.t += ms; fireNav(); };
  return { dom, win, api, clock, nav, fireNav, q, addVideo, seeVideo, dwell };
}

// ---------------------------------------------------------------- boot SW
function bootSW(mode) {
  const api = makeApi(mode);
  const sandbox = { Promise, Date, console, setTimeout, queueMicrotask };
  if (mode === 'firefox') sandbox.browser = api; else sandbox.chrome = api;
  vm.createContext(sandbox);
  vm.runInContext(SW, sandbox);
  return api;
}

// ================================================================ TESTS
async function testContentYouTube(mode) {
  console.log(`\n[content/${mode}] YouTube`);
  const t = await bootContent({ url: 'https://www.youtube.com/', mode });

  ok('arranca sin overlay en home', t.q('#marchito-root') === null);

  t.nav('/shorts/AAA');
  eq('no cuenta al instante (espera atención)', t.api.__sent.length, 0);
  ok('crea overlay al entrar al short', t.q('#marchito-root') !== null);
  t.dwell(); // permanece 2s
  eq('cuenta el short tras 2s de atención', t.api.__sent.length, 1);
  ok('mensaje es short_viewed/youtube',
    t.api.__sent[0]?.type === 'short_viewed' && t.api.__sent[0]?.platform === 'youtube');

  t.nav('/shorts/BBB'); t.dwell();
  eq('cuenta 2do short', t.api.__sent.length, 2);

  // rebote: pasar por un short sin permanecer 2s NO cuenta
  t.nav('/shorts/CCC');
  t.nav('/shorts/DDD'); // cambió antes de cumplir el umbral
  eq('un short que no llega a 2s no cuenta', t.api.__sent.length, 2);
  t.dwell(); // DDD permanece 2s
  eq('el short que sí permanece cuenta', t.api.__sent.length, 3);

  // volver a un short ya visto y permanecer cuenta otra vez (re-consumo real)
  t.nav('/shorts/AAA'); t.dwell();
  eq('re-ver un short (2s) cuenta de nuevo', t.api.__sent.length, 4);

  // decay: avanzar el reloj hasta degradación máxima
  const grain = t.win.document.querySelector('#marchito-root').children[1];
  const before = parseFloat(grain.style.opacity || '0');
  t.clock.t += 45000;
  t.fireNav();
  const after = parseFloat(grain.style.opacity || '0');
  ok(`decay progresa con el tiempo (${before} → ${after})`, after > before && after >= 0.45);

  // salir del feed corto limpia el decay
  t.nav('/');
  eq('decay se limpia al salir', parseFloat(grain.style.opacity || '0'), 0);

  t.dom.window.close();
}

async function testContentBlock(mode) {
  console.log(`\n[content/${mode}] modo Bloqueo`);
  const settings = {
    enabled: true, decaySeconds: 45,
    platforms: { youtube: { on: true, decay: true, captions: true, block: true } },
  };
  const t = await bootContent({ url: 'https://www.youtube.com/', mode, settings });
  t.nav('/shorts/CCC');
  await flush();
  const block = t.q('#marchito-block');
  ok('muestra muro de bloqueo', !!block && block.style.display === 'flex');
  t.dom.window.close();
}

async function testContentJournal(mode) {
  console.log(`\n[content/${mode}] diario del gatillo`);
  const t = await bootContent({ url: 'https://www.youtube.com/', mode });

  t.nav('/shorts/AAA');                 // entra al feed corto (elapsed 0)
  let j = t.q('#marchito-journal');
  ok('no pregunta al instante', !j || j.style.display === 'none');

  t.clock.t += 2000;                    // >1.5s en el feed
  t.fireNav();
  j = t.q('#marchito-journal');
  ok('pregunta el gatillo tras ~2s', !!j && j.style.display === 'block');

  t.win.document.querySelector('#marchito-journal [data-k="boredom"]').click();
  ok('al responder envía trigger/boredom',
    t.api.__sent.some((m) => m.type === 'trigger' && m.label === 'boredom' && m.platform === 'youtube'));
  ok('se oculta tras responder', t.q('#marchito-journal').style.display === 'none');

  t.clock.t += 3000;                    // sigue en la misma sesión
  t.fireNav();
  ok('no vuelve a preguntar en la misma sesión', t.q('#marchito-journal').style.display === 'none');

  t.nav('/');                           // sale del feed corto
  t.nav('/shorts/BBB');                 // nueva sesión
  t.clock.t += 2000;
  t.fireNav();
  ok('vuelve a preguntar en una sesión nueva', t.q('#marchito-journal').style.display === 'block');

  t.dom.window.close();
}

async function testContentDetection() {
  console.log(`\n[content] detección de plataforma + conteo por viewport`);
  // TikTok For You: sigue el <video> dominante; cuenta tras 2s de atención.
  const tk = await bootContent({ url: 'https://www.tiktok.com/', mode: 'chrome' });
  eq('TikTok no cuenta hasta ver un video', tk.api.__sent.length, 0);
  const tv1 = tk.addVideo('https://cdn/a.mp4');
  tk.fireNav();                          // applyState engancha el nuevo <video>
  tk.seeVideo(tv1);                      // dominante en viewport
  eq('TikTok no cuenta antes de 2s', tk.api.__sent.length, 0);
  tk.dwell();                            // permanece 2s → cuenta
  eq('TikTok cuenta 1er video tras 2s', tk.api.__sent.length, 1);
  ok('plataforma tiktok', tk.api.__sent[0]?.platform === 'tiktok');
  tk.dwell();                            // mismo video sigue → NO recuenta
  eq('no recuenta el mismo video', tk.api.__sent.length, 1);
  const tv2 = tk.addVideo('https://cdn/b.mp4');
  tk.fireNav(); tk.seeVideo(tv2); tk.dwell();  // src distinto, 2s → cuenta
  eq('TikTok cuenta 2do video (src distinto)', tk.api.__sent.length, 2);
  // REUSO real de TikTok: el MISMO elemento carga un src nuevo → nueva clave.
  tv1.src = 'https://cdn/c.mp4';
  tk.seeVideo(tv1); tk.dwell();
  eq('reuso de <video> con src nuevo SÍ cuenta', tk.api.__sent.length, 3);
  tk.dom.window.close();

  // Instagram: home NO es short; en /reels/ cuenta por video en viewport.
  const ig = await bootContent({ url: 'https://www.instagram.com/', mode: 'firefox' });
  eq('Instagram home no cuenta', ig.api.__sent.length, 0);
  ig.nav('/reels/');
  const iv1 = ig.addVideo('https://cdn/r1.mp4');
  ig.fireNav(); ig.seeVideo(iv1); ig.dwell();
  eq('Instagram /reels/ cuenta tras 2s', ig.api.__sent.length, 1);
  ok('plataforma instagram', ig.api.__sent[0]?.platform === 'instagram');
  ig.dom.window.close();

  // Facebook reels (viewport) + regex anclada: un perfil "/reel*" NO cuenta.
  const fb = await bootContent({ url: 'https://www.facebook.com/', mode: 'chrome' });
  fb.nav('/reel/999');
  const fv1 = fb.addVideo('https://cdn/f1.mp4');
  fb.fireNav(); fb.seeVideo(fv1); fb.dwell();
  eq('Facebook /reel/ cuenta tras 2s', fb.api.__sent.length, 1);
  fb.nav('/reelstar');                   // perfil cuyo nombre empieza por "reel"
  const fv2 = fb.addVideo('https://cdn/f2.mp4');
  fb.fireNav(); fb.seeVideo(fv2); fb.dwell();
  eq('Facebook /reelstar (perfil) no cuenta', fb.api.__sent.length, 1);
  fb.dom.window.close();
}

async function testContentSettingsRobustness(mode) {
  console.log(`\n[content/${mode}] settings corruptos no rompen el decay`);

  // decaySeconds negativo (dato manipulado en storage) NO debe romper el decay:
  // mergeSettings lo descarta y se usa el default (45s). Antes del fix, p = elapsed
  // / -10 daba un valor negativo y el grain se quedaba a opacidad 0.
  const t = await bootContent({
    url: 'https://www.youtube.com/', mode,
    settings: { enabled: true, decaySeconds: -10, platforms: {} },
  });
  t.nav('/shorts/AAA');
  const grain = t.q('#marchito-root').children[1];
  t.clock.t += 45000;
  t.fireNav();
  const op = parseFloat(grain.style.opacity || '0');
  ok(`decaySeconds<0 cae al default y el decay progresa (op=${op})`, op >= 0.45);
  t.dom.window.close();

  // Un flag de plataforma con tipo inválido (on:0 en vez de boolean) se ignora y
  // se conserva el default (on:true), en lugar de copiarse a ciegas (on:0 → off).
  const t2 = await bootContent({
    url: 'https://www.youtube.com/', mode,
    settings: { enabled: true, platforms: { youtube: { on: 0 } } },
  });
  t2.nav('/shorts/ZZZ'); t2.dwell();
  eq('flag de plataforma mal tipado (on:0) se ignora → sigue contando', t2.api.__sent.length, 1);
  t2.dom.window.close();

  // Un flag bien tipado (on:false) SÍ desactiva la plataforma (no cuenta).
  const t3 = await bootContent({
    url: 'https://www.youtube.com/', mode,
    settings: { enabled: true, platforms: { youtube: { on: false } } },
  });
  t3.nav('/shorts/YYY'); t3.dwell();
  eq('flag booleano válido (on:false) desactiva → no cuenta', t3.api.__sent.length, 0);
  t3.dom.window.close();
}

async function testTikTokFeed(mode) {
  console.log(`\n[content/${mode}] TikTok: id de item estable + detección por DOM`);
  // Crea un item del feed como el TikTok real: <article data-e2e="recommend-list-
  // item-container" id="one-column-item-N"><video>…</article>
  const addItem = (t, n, src) => {
    const art = t.win.document.createElement('article');
    art.setAttribute('data-e2e', 'recommend-list-item-container');
    art.id = 'one-column-item-' + n;
    const v = t.win.document.createElement('video');
    if (src) v.src = src;
    art.appendChild(v);
    t.win.document.body.appendChild(art);
    return v;
  };

  // A) Conteo por id de item: estable aunque TikTok recargue el blob currentSrc.
  const a = await bootContent({ url: 'https://www.tiktok.com/foryou', mode });
  const v0 = addItem(a, 0, 'blob:tt/aaa');
  a.fireNav(); a.seeVideo(v0); a.dwell();
  eq('cuenta el item 0', a.api.__sent.length, 1);
  v0.src = 'blob:tt/aaa-rebuffer'; a.seeVideo(v0); a.dwell();
  eq('mismo item (id estable) NO recuenta aunque cambie el blob', a.api.__sent.length, 1);
  const v1 = addItem(a, 1, 'blob:tt/bbb');
  a.fireNav(); a.seeVideo(v1); a.dwell();
  eq('item 1 (id distinto) cuenta', a.api.__sent.length, 2);
  a.dom.window.close();

  // B) Detección por DOM: ruta no listada pero con feed marcado → activa y cuenta.
  const b = await bootContent({ url: 'https://www.tiktok.com/messages', mode });
  const vm = addItem(b, 0, 'blob:tt/zzz');
  b.fireNav(); b.seeVideo(vm); b.dwell();
  eq('ruta no listada con feed en DOM: detecta y cuenta', b.api.__sent.length, 1);
  b.dom.window.close();
}

async function testReelItemKey(mode) {
  console.log(`\n[content/${mode}] Instagram/Facebook: conteo por shortcode de reel`);

  // Instagram: <article><a href="/reel/CODE"/><video/></article>
  const ig = await bootContent({ url: 'https://www.instagram.com/reels/', mode });
  const addReelIG = (code, src) => {
    const art = ig.win.document.createElement('article');
    const a = ig.win.document.createElement('a'); a.setAttribute('href', '/reel/' + code + '/'); art.appendChild(a);
    const v = ig.win.document.createElement('video'); if (src) v.src = src; art.appendChild(v);
    ig.win.document.body.appendChild(art); return v;
  };
  const r0 = addReelIG('ABC123', 'blob:ig/a');
  ig.fireNav(); ig.seeVideo(r0); ig.dwell();
  eq('IG cuenta reel ABC123', ig.api.__sent.length, 1);
  r0.src = 'blob:ig/a-rebuffer'; ig.seeVideo(r0); ig.dwell();
  eq('IG mismo reel (shortcode) NO recuenta aunque cambie el blob', ig.api.__sent.length, 1);
  const r1 = addReelIG('XYZ789', 'blob:ig/b');
  ig.fireNav(); ig.seeVideo(r1); ig.dwell();
  eq('IG nuevo reel (shortcode distinto) cuenta', ig.api.__sent.length, 2);
  ig.dom.window.close();

  // Facebook: <div data-pagelet="FeedUnit_*"><a href="/reel/ID"/><video/></div>
  const fb = await bootContent({ url: 'https://www.facebook.com/reel/100', mode });
  const addReelFB = (id, src) => {
    const unit = fb.win.document.createElement('div'); unit.setAttribute('data-pagelet', 'FeedUnit_' + id);
    const a = fb.win.document.createElement('a'); a.setAttribute('href', '/reel/' + id); unit.appendChild(a);
    const v = fb.win.document.createElement('video'); if (src) v.src = src; unit.appendChild(v);
    fb.win.document.body.appendChild(unit); return v;
  };
  const f0 = addReelFB('111', 'blob:fb/a');
  fb.fireNav(); fb.seeVideo(f0); fb.dwell();
  eq('FB cuenta reel 111', fb.api.__sent.length, 1);
  f0.src = 'blob:fb/a-rebuffer'; fb.seeVideo(f0); fb.dwell();
  eq('FB mismo reel NO recuenta aunque cambie el blob', fb.api.__sent.length, 1);
  const f1 = addReelFB('222', 'blob:fb/b');
  fb.fireNav(); fb.seeVideo(f1); fb.dwell();
  eq('FB nuevo reel cuenta', fb.api.__sent.length, 2);
  fb.dom.window.close();
}

async function testFirefoxCallbackIgnored() {
  console.log(`\n[api/firefox] callbacks ignorados (solo promesas)`);
  const api = makeApi('firefox');
  let cbCalled = false;
  const r = api.storage.local.get('x', () => { cbCalled = true; });
  ok('get devuelve promesa', typeof r?.then === 'function');
  await flush();
  ok('callback NO se invoca en Firefox', cbCalled === false);
}

async function testSW(mode) {
  console.log(`\n[sw/${mode}] conteo persistente`);
  const api = bootSW(mode);

  // onInstalled siembra settings por defecto
  await Promise.all(api.__installed.map((fn) => fn()));
  await flush();
  ok('onInstalled crea settings', !!api.__store.settings);

  const handler = api.__messageHandlers[0];
  ok('registra onMessage', typeof handler === 'function');

  handler({ type: 'short_viewed', platform: 'youtube' }, {}, () => {});
  await flush();
  eq('1 short → youtube=1', api.__store.counts?.[today()]?.youtube, 1);

  handler({ type: 'short_viewed', platform: 'youtube' }, {}, () => {});
  await flush();
  eq('2 shorts → youtube=2', api.__store.counts?.[today()]?.youtube, 2);

  handler({ type: 'short_viewed', platform: 'tiktok' }, {}, () => {});
  await flush();
  eq('otra plataforma → tiktok=1', api.__store.counts?.[today()]?.tiktok, 1);

  // gatillos (diario del gatillo)
  handler({ type: 'trigger', label: 'boredom' }, {}, () => {});
  handler({ type: 'trigger', label: 'boredom' }, {}, () => {});
  handler({ type: 'trigger', label: 'anxiety' }, {}, () => {});
  await flush();
  eq('gatillo boredom=2', api.__store.triggers?.[today()]?.boredom, 2);
  eq('gatillo anxiety=1', api.__store.triggers?.[today()]?.anxiety, 1);

  // get_stats responde con counts + triggers
  let resp = null;
  const ret = handler({ type: 'get_stats' }, {}, (r) => { resp = r; });
  ok('get_stats devuelve true (async)', ret === true);
  await flush();
  ok('get_stats responde con counts', resp?.counts?.[today()]?.youtube === 2);
  ok('get_stats responde con triggers', resp?.triggers?.[today()]?.boredom === 2);
}

// ================================================================ RUN
(async () => {
  for (const mode of ['chrome', 'firefox']) {
    await testContentYouTube(mode);
    await testContentBlock(mode);
    await testContentJournal(mode);
    await testSW(mode);
    await testContentSettingsRobustness(mode);
    await testTikTokFeed(mode);
    await testReelItemKey(mode);
  }
  await testContentDetection();
  await testFirefoxCallbackIgnored();

  console.log(`\n────────────────────────`);
  console.log(`RESULTADO: ${pass} OK, ${fail} fallos`);
  if (fail) { console.log('Fallos:\n - ' + fails.join('\n - ')); process.exit(1); }
  process.exit(0);
})();
