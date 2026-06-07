/**
 * Marchito — content script
 * Se inyecta en cada plataforma y, sobre las "superficies de contenido corto"
 * (Shorts, Reels, For You de TikTok), aplica:
 *   - Decay: degradación visual progresiva mientras scrolleas.
 *   - Subtítulos honestos: overlay metacognitivo rotativo.
 *   - Conteo: cuenta shorts por cambio de navegación (no por minutos de reloj).
 *   - Bloqueo (opcional): muro de salida + ocultado de carruseles de shorts en feeds.
 *
 * Filosofía técnica: detectar por RUTAS de URL e invariantes de producto
 * (un Short siempre vive en /shorts/, un Reel en /reel(s)/), no por class-names
 * ofuscados que las plataformas rotan cada pocos días.
 */
(() => {
  'use strict';
  if (window.__MARCHITO_LOADED__) return;
  window.__MARCHITO_LOADED__ = true;

  // Compat Chrome/Firefox: browser.* (promesas, Firefox) o chrome.* (Chrome).
  const api = globalThis.browser ?? globalThis.chrome;

  // Clave de día en HORA LOCAL (no UTC): "hoy" coincide con la noche del usuario
  // y no rota a medianoche UTC.
  const dayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  // ---------------------------------------------------------------- Defaults
  const DEFAULT_SETTINGS = {
    enabled: true,
    decaySeconds: 45, // segundos de scroll continuo hasta degradación máxima
    journal: true,    // diario del gatillo: pregunta 1-tap el porqué del impulso
    platforms: {
      youtube:   { on: true, decay: true, captions: true, block: false },
      instagram: { on: true, decay: true, captions: true, block: false },
      tiktok:    { on: true, decay: true, captions: true, block: false },
      facebook:  { on: true, decay: true, captions: true, block: false },
      x:         { on: true, decay: false, captions: true, block: false },
    },
  };

  // ---------------------------------------------------------------- Adapters
  // Cada adapter declara cómo reconocer una superficie de contenido corto en su
  // plataforma usando señales estables (ruta, no clases).
  const ADAPTERS = {
    youtube: {
      test: (h) => /(^|\.)youtube\.com$/.test(h),
      isShort: () => location.pathname.startsWith('/shorts'),
      shortId: () => location.pathname.split('/')[2] || location.pathname,
      home: 'https://www.youtube.com/feed/subscriptions',
      count: 'route', // cada Short cambia la URL (/shorts/ID)
      feedHideCSS: `
        ytd-rich-section-renderer:has(a[href^="/shorts"]),
        ytd-reel-shelf-renderer,
        ytm-shorts-lockup-view-model,
        ytd-rich-item-renderer:has(a[href^="/shorts"]),
        ytd-guide-entry-renderer:has(a[title="Shorts"]),
        ytd-mini-guide-entry-renderer:has(a[title="Shorts"]) { display: none !important; }
      `,
    },
    instagram: {
      test: (h) => /(^|\.)instagram\.com$/.test(h),
      isShort: () => /^\/reels?(\/|$)/.test(location.pathname),
      shortId: () => location.pathname,
      home: 'https://www.instagram.com/',
      count: 'viewport', // el feed de Reels no cambia la URL al scrollear
      // Shortcode del reel activo (a[href*="/reel/CODE"]) — estable frente al blob.
      itemKey: (v) => {
        const scope = (v.closest && v.closest('article, div[role="presentation"], section')) || document;
        const link = scope.querySelector('a[href*="/reel/"]');
        const href = (link && link.getAttribute('href')) || location.pathname;
        const m = href.match(/\/reels?\/([A-Za-z0-9_-]+)/);
        return m ? 'ig:' + m[1] : '';
      },
      feedHideCSS: `
        a[href^="/reels/"],
        a[role="link"][href*="/reel/"] { opacity: 0.06 !important; }
      `,
    },
    tiktok: {
      test: (h) => /(^|\.)tiktok\.com$/.test(h),
      // For You = raíz, /foryou o /explore; un video individual = /@user/video/ID.
      // Además, fallback por DOM: el feed vertical marca cada video con
      // data-e2e="feed-video"/"recommend-list-item-container", así detectamos el
      // feed aunque TikTok cambie la ruta o el locale (p. ej. /es/, /foryou?lang=).
      isShort: () => {
        const p = location.pathname;
        if (/\/video\/\d+/.test(p)) return true;
        if (p === '/' || p.startsWith('/foryou') || p.startsWith('/explore')) return true;
        return !!document.querySelector('[data-e2e="feed-video"],[data-e2e="recommend-list-item-container"]');
      },
      shortId: () => location.pathname,
      home: 'https://www.tiktok.com/following',
      count: 'viewport', // For You no cambia la URL al scrollear
      // Cada video vive en un contenedor con id secuencial estable
      // (one-column-item-N): más fiable que el blob currentSrc.
      itemKey: (v) => {
        const it = v.closest && v.closest('[data-e2e="recommend-list-item-container"]');
        return it && it.id ? 'tt:' + it.id : '';
      },
      feedHideCSS: '',
    },
    facebook: {
      test: (h) => /(^|\.)facebook\.com$/.test(h),
      isShort: () => /^\/reels?(\/|$)/.test(location.pathname),
      shortId: () => location.pathname,
      home: 'https://www.facebook.com/',
      feedHideCSS: '',
      count: 'viewport', // los Reels no cambian la URL al scrollear
      // Permalink del reel (a[href*="/reel/ID"]) dentro de su FeedUnit — estable.
      itemKey: (v) => {
        const scope = (v.closest && v.closest('[data-pagelet^="FeedUnit_"], div[role="article"]')) || document;
        const link = scope.querySelector('a[href*="/reel/"]');
        const m = link && (link.getAttribute('href') || '').match(/\/reel\/(\d+)/);
        return m ? 'fb:' + m[1] : '';
      },
    },
    x: {
      // En X el "contenido corto" no vive en una ruta propia: el MVP solo cuenta
      // y rota subtítulos en la pestaña de video. Mantenemos el decay apagado por
      // defecto para no degradar todo el timeline.
      test: (h) => /(^|\.)(x|twitter)\.com$/.test(h),
      isShort: () => /\/status\/\d+\/video\//.test(location.pathname),
      shortId: () => location.pathname,
      home: 'https://x.com/home',
      count: 'route', // un video vive en /status/ID/video/
      feedHideCSS: '',
    },
  };

  const KEY = Object.keys(ADAPTERS).find((k) => ADAPTERS[k].test(location.hostname));
  if (!KEY) return;
  const A = ADAPTERS[KEY];

  // ---------------------------------------------------------------- Estado
  // Tiempo mínimo de atención (ms) sobre un video para contarlo como visto. Filtra
  // rebotes y scroll de paso. Ajusta aquí para calibrar la sensibilidad del conteo.
  const ATTENTION_MS = 2000;

  let SETTINGS = DEFAULT_SETTINGS;
  let decayStart = 0;        // ts en que empezó la sesión de scroll corto
  let blockSnoozeUntil = 0;  // permiso temporal tras "concédeme 20s"
  let triggerAskedFor = 0;   // decayStart para el que ya preguntamos el gatillo
  let activeVideo = null;    // <video> dominante en viewport (modo viewport)
  let videoObserver = null;
  let todayCount = 0;
  // Conteo unificado por ATENCIÓN (las 5 plataformas): un item cuenta cuando su
  // clave estable lleva ATTENTION_MS continuos en pantalla.
  let curKey = null;         // id del item actualmente en pantalla
  let curSince = 0;          // ts en que ese item pasó a estar en pantalla
  let curCounted = false;    // si ya lo contamos en esta permanencia

  const cfg = () => SETTINGS.platforms[KEY] || {};
  const active = () => SETTINGS.enabled && cfg().on;

  // Mezcla settings guardados sobre los defaults copiando SOLO campos conocidos y
  // con el tipo esperado. No usamos Object.assign sobre el objeto de plataforma
  // porque el storage es dato semiconfiable (manipulable vía DevTools / datos
  // corruptos) y un volcado ciego permitiría asignación masiva / claves basura.
  const PLATFORM_FLAGS = ['on', 'decay', 'captions', 'block'];
  function mergeSettings(saved) {
    const s = saved || {};
    const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    if (typeof s.enabled === 'boolean') out.enabled = s.enabled;
    if (typeof s.journal === 'boolean') out.journal = s.journal;
    // decaySeconds debe ser un número finito y positivo; si no, conserva el default
    // (un valor <= 0 reventaría el cálculo del decay: p = elapsed / decaySeconds).
    if (Number.isFinite(s.decaySeconds) && s.decaySeconds > 0) out.decaySeconds = s.decaySeconds;
    if (s.platforms && typeof s.platforms === 'object') {
      for (const k of Object.keys(out.platforms)) {
        const src = s.platforms[k];
        if (!src || typeof src !== 'object') continue;
        for (const f of PLATFORM_FLAGS) {
          if (typeof src[f] === 'boolean') out.platforms[k][f] = src[f];
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- DOM overlays
  let root, decayEl, grainEl, captionEl, pillEl, blockEl, journalEl, journalTimer;

  const NOISE =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E";

  function ensureOverlay() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'marchito-root';
    root.setAttribute('style', [
      'position:fixed', 'inset:0', 'z-index:2147483646',
      'pointer-events:none', 'overflow:hidden',
    ].join(';'));

    decayEl = document.createElement('div');
    decayEl.setAttribute('style', 'position:absolute;inset:0;transition:backdrop-filter .25s linear;');

    grainEl = document.createElement('div');
    grainEl.setAttribute('style', [
      'position:absolute', 'inset:0', `background-image:url("${NOISE}")`,
      'background-size:200px 200px', 'mix-blend-mode:multiply', 'opacity:0',
      'transition:opacity .25s linear',
    ].join(';'));

    pillEl = document.createElement('div');
    pillEl.setAttribute('style', [
      'position:absolute', 'top:14px', 'right:14px',
      'font:600 13px/1 system-ui,sans-serif', 'color:#3b2a1a',
      'background:rgba(214,196,120,.95)', 'padding:7px 11px', 'border-radius:999px',
      'box-shadow:0 2px 10px rgba(0,0,0,.25)', 'display:none',
    ].join(';'));

    captionEl = document.createElement('div');
    captionEl.setAttribute('style', [
      'position:absolute', 'left:50%', 'bottom:8%', 'transform:translateX(-50%)',
      'max-width:min(560px,86vw)', 'text-align:center',
      'font:600 16px/1.35 system-ui,sans-serif', 'color:#fff',
      'background:rgba(20,16,10,.78)', 'backdrop-filter:blur(4px)',
      'padding:12px 18px', 'border-radius:14px', 'border:1px solid rgba(255,255,255,.15)',
      'box-shadow:0 6px 24px rgba(0,0,0,.45)', 'opacity:0', 'transition:opacity .4s',
    ].join(';'));

    root.append(decayEl, grainEl, captionEl, pillEl);
    (document.documentElement || document.body).appendChild(root);
  }

  function ensureBlock() {
    if (blockEl) return;
    blockEl = document.createElement('div');
    blockEl.id = 'marchito-block';
    blockEl.setAttribute('style', [
      'position:fixed', 'inset:0', 'z-index:2147483647', 'display:none',
      'align-items:center', 'justify-content:center',
      'background:rgba(12,10,7,.92)', 'backdrop-filter:blur(14px)',
      'font-family:system-ui,sans-serif',
    ].join(';'));
    blockEl.innerHTML = `
      <div style="max-width:380px;text-align:center;color:#f3ead6;padding:28px">
        <div style="font-size:54px;line-height:1">🥀</div>
        <h2 style="margin:10px 0 6px;font-size:22px">Este feed está bloqueado</h2>
        <p style="margin:0 0 22px;opacity:.8;font-size:15px;line-height:1.5">
          Lo pediste tú. ¿Seguro que querías estar aquí o solo se abrió en piloto automático?
        </p>
        <button id="marchito-leave" style="cursor:pointer;border:0;border-radius:12px;
          padding:12px 18px;font-weight:700;font-size:15px;background:#d6c478;color:#2a2010;width:100%">
          Salir del feed
        </button>
        <button id="marchito-snooze" style="cursor:pointer;border:0;background:none;
          color:#cdbf9a;margin-top:12px;font-size:13px;text-decoration:underline">
          Concédeme 20 segundos igual
        </button>
      </div>`;
    document.documentElement.appendChild(blockEl);
    blockEl.querySelector('#marchito-leave').addEventListener('click', () => {
      location.href = A.home;
    });
    blockEl.querySelector('#marchito-snooze').addEventListener('click', () => {
      blockSnoozeUntil = Date.now() + 20000;
      blockEl.style.display = 'none';
    });
  }

  // ---------------------------------------------------------------- Diario del gatillo
  // Una vez por sesión de scroll, una pregunta de 1 toque. Registra SOLO la
  // categoría emocional y el conteo, nunca qué viste. Es autoconocimiento, no
  // vigilancia: mide la CAUSA del impulso, no los minutos.
  const TRIGGERS = [
    { k: 'boredom', t: 'Aburrimiento' },
    { k: 'anxiety', t: 'Ansiedad' },
    { k: 'avoidance', t: 'Evito algo' },
    { k: 'reflex', t: 'Reflejo' },
  ];

  function ensureJournal() {
    if (journalEl) return;
    journalEl = document.createElement('div');
    journalEl.id = 'marchito-journal';
    journalEl.setAttribute('style', [
      'position:fixed', 'left:50%', 'top:56px', 'transform:translateX(-50%)',
      'z-index:2147483647', 'display:none', 'max-width:min(440px,92vw)',
      'background:rgba(20,16,10,.95)', 'backdrop-filter:blur(6px)',
      'border:1px solid rgba(255,255,255,.14)', 'border-radius:14px', 'padding:12px 14px',
      'box-shadow:0 8px 30px rgba(0,0,0,.5)', 'font-family:system-ui,sans-serif', 'color:#f3ead6',
    ].join(';'));
    journalEl.innerHTML =
      '<div style="font-size:13px;margin-bottom:9px;opacity:.92">🥀 ¿Qué te trajo aquí?</div>' +
      '<div id="marchito-journal-btns" style="display:flex;gap:6px;flex-wrap:wrap"></div>';
    const btns = journalEl.querySelector('#marchito-journal-btns');
    for (const tr of TRIGGERS) {
      const b = document.createElement('button');
      b.textContent = tr.t;
      b.dataset.k = tr.k;
      b.setAttribute('style', [
        'cursor:pointer', 'border:1px solid rgba(255,255,255,.18)',
        'background:rgba(214,196,120,.16)', 'color:#f3ead6', 'border-radius:999px',
        'padding:7px 12px', 'font-size:12px', 'font-weight:600',
      ].join(';'));
      b.addEventListener('click', () => { recordTrigger(tr.k); hideJournal(); });
      btns.appendChild(b);
    }
    document.documentElement.appendChild(journalEl);
  }

  function showJournal() {
    ensureJournal();
    journalEl.style.display = 'block';
    clearTimeout(journalTimer);
    journalTimer = setTimeout(hideJournal, 8000); // si no respondes, desaparece
  }
  function hideJournal() {
    if (journalEl) journalEl.style.display = 'none';
  }
  function recordTrigger(label) {
    try { api.runtime.sendMessage({ type: 'trigger', label, platform: KEY }); } catch (_) {}
  }

  // ---------------------------------------------------------------- Feed hiding
  let feedStyle;
  function setFeedHiding(on) {
    if (on && A.feedHideCSS) {
      if (!feedStyle) {
        feedStyle = document.createElement('style');
        feedStyle.id = 'marchito-feed-hide';
        feedStyle.textContent = A.feedHideCSS;
        (document.head || document.documentElement).appendChild(feedStyle);
      }
    } else if (feedStyle) {
      feedStyle.remove();
      feedStyle = null;
    }
  }

  // ---------------------------------------------------------------- Render
  function renderDecay(p) {
    ensureOverlay();
    const blur = (p * 5).toFixed(2);
    const sat = (1 - 0.95 * p).toFixed(3);
    const con = (1 - 0.22 * p).toFixed(3);
    const sep = (p * 0.55).toFixed(3);
    const hue = (p * 45).toFixed(0);
    const f = `blur(${blur}px) saturate(${sat}) contrast(${con}) sepia(${sep}) hue-rotate(${hue}deg)`;
    decayEl.style.backdropFilter = f;
    decayEl.style.webkitBackdropFilter = f;
    grainEl.style.opacity = (p * 0.5).toFixed(3);
  }

  function clearDecay() {
    if (!decayEl) return;
    decayEl.style.backdropFilter = 'none';
    decayEl.style.webkitBackdropFilter = 'none';
    grainEl.style.opacity = '0';
  }

  const CAPTIONS = [
    () => 'Esto te lo recomendó el algoritmo para que no cierres la app.',
    (n) => `Llevas ${n} videos cortos hoy. ¿Buscabas algo en concreto?`,
    () => 'Este creador cobra con tu atención. ¿Se la quieres regalar?',
    (n, t) => `${t}s en piloto automático. Tu yo de mañana lo está mirando.`,
    () => 'El scroll infinito no tiene final. Tú sí puedes ponérselo.',
    () => 'Nada de esto lo vas a recordar mañana.',
  ];

  function renderCaption(elapsedS) {
    ensureOverlay();
    const idx = Math.floor(elapsedS / 7) % CAPTIONS.length;
    captionEl.textContent = CAPTIONS[idx](todayCount, Math.floor(elapsedS));
    captionEl.style.opacity = '1';
  }
  function clearCaption() {
    if (captionEl) captionEl.style.opacity = '0';
  }

  function renderPill() {
    ensureOverlay();
    pillEl.textContent = `🥀 ${todayCount} hoy`;
    pillEl.style.display = 'block';
  }
  function clearPill() {
    if (pillEl) pillEl.style.display = 'none';
  }

  // ---------------------------------------------------------------- Conteo
  function countShort() {
    todayCount += 1;
    try {
      api.runtime.sendMessage({ type: 'short_viewed', platform: KEY });
    } catch (_) {}
  }

  // Conteo por viewport: en feeds que NO cambian la URL al scrollear (TikTok For
  // You, Reels) seguimos el <video> dominante en pantalla con un IntersectionObserver
  // y lo identificamos por su clave estable (itemKey). El conteo en sí lo decide
  // trackAttention() según el tiempo en pantalla, no este observer.
  function ensureViewportCounting() {
    if (videoObserver || typeof IntersectionObserver === 'undefined') return;
    videoObserver = new IntersectionObserver((entries) => {
      let best = null, bestRatio = 0;
      for (const e of entries) {
        if (e.isIntersecting && e.intersectionRatio >= 0.6 && e.intersectionRatio > bestRatio) {
          best = e.target;
          bestRatio = e.intersectionRatio;
        }
      }
      if (best) activeVideo = best;
    }, { threshold: [0, 0.6, 1] });
  }

  function observeNewVideos() {
    if (!videoObserver) return;
    for (const v of document.querySelectorAll('video')) {
      if (!v.__marchitoSeen) { v.__marchitoSeen = true; videoObserver.observe(v); }
    }
  }

  // Clave única del item en pantalla. Cada adapter aporta un identificador ESTABLE
  // (id de contenedor en TikTok, shortcode del reel en IG/FB); si no, cae a
  // `currentSrc` (blob, último recurso). En modo 'route' (YouTube/X) la clave es la
  // propia URL del short, que ya es única por video.
  function itemKey(video) {
    if (A.itemKey) {
      const k = A.itemKey(video);
      if (k) return k;
    }
    return video.currentSrc || video.src || '';
  }

  function currentKey() {
    if (A.count === 'viewport') return activeVideo ? itemKey(activeVideo) : '';
    return (A.shortId ? A.shortId() : location.pathname) || '';
  }

  // Conteo unificado por ATENCIÓN: un item cuenta cuando su clave estable lleva
  // ATTENTION_MS continuos en pantalla. Volver a verlo (tras otro) y permanecer el
  // umbral lo cuenta de nuevo (re-consumo real); un rebote o scroll de paso no.
  function trackAttention() {
    const key = currentKey();
    if (!key) return;
    if (key !== curKey) {
      curKey = key;
      curSince = Date.now();
      curCounted = false;
    }
    if (!curCounted && Date.now() - curSince >= ATTENTION_MS) {
      curCounted = true;
      countShort();
    }
  }

  function resetAttention() {
    curKey = null;
    curSince = 0;
    curCounted = false;
  }

  // ---------------------------------------------------------------- Loop
  function applyState() {
    const onShort = active() && A.isShort();

    // 1. Conteo unificado por atención. En 'viewport' (TikTok/IG/FB) seguimos el
    // <video> dominante; en 'route' (YouTube/X) la clave es la URL del short.
    // trackAttention() cuenta cuando el item lleva ATTENTION_MS en pantalla.
    if (onShort) {
      if (A.count === 'viewport') {
        ensureViewportCounting();
        observeNewVideos();
      }
      trackAttention();
    }

    // 2. Ocultado de carruseles de shorts en feeds (modo bloqueo)
    setFeedHiding(active() && cfg().block);

    // 3. Muro de bloqueo
    const wantBlock = onShort && cfg().block && Date.now() > blockSnoozeUntil;
    if (wantBlock) {
      ensureBlock();
      blockEl.style.display = 'flex';
      clearDecay();
      clearCaption();
      hideJournal();
      renderPill();
      return;
    } else if (blockEl) {
      blockEl.style.display = 'none';
    }

    if (!onShort) {
      decayStart = 0;
      triggerAskedFor = 0;
      activeVideo = null;
      resetAttention();
      clearDecay();
      clearCaption();
      clearPill();
      hideJournal();
      return;
    }

    // 4. En superficie corta: decay + captions + pill
    if (!decayStart) decayStart = Date.now();
    const elapsedS = (Date.now() - decayStart) / 1000;
    const p = Math.min(elapsedS / (SETTINGS.decaySeconds || 45), 1);

    if (cfg().decay) renderDecay(p);
    else clearDecay();

    if (cfg().captions) renderCaption(elapsedS);
    else clearCaption();

    renderPill();

    // 5. Diario del gatillo: una vez por sesión, tras ~1.5s en el feed corto.
    if (SETTINGS.journal && elapsedS > 1.5 && triggerAskedFor !== decayStart) {
      triggerAskedFor = decayStart;
      showJournal();
    }
  }

  // ---------------------------------------------------------------- Arranque
  function start() {
    // Hook de navegación SPA: parchea history + escucha popstate.
    const fire = () => applyState();
    for (const m of ['pushState', 'replaceState']) {
      const orig = history[m];
      history[m] = function () {
        const r = orig.apply(this, arguments);
        fire();
        return r;
      };
    }
    window.addEventListener('popstate', fire);
    window.addEventListener('yt-navigate-finish', fire);
    // Tick de render (la degradación necesita actualizarse con el tiempo).
    setInterval(applyState, 250);
    applyState();
  }

  // Cargar settings + counts y arrancar.
  // Estilo promesa (no callback): así funciona igual en Chrome (chrome.*) y en
  // Firefox (browser.*, que ignora callbacks y solo resuelve promesas).
  let booted = false;
  function boot(res) {
    if (booted) return;
    booted = true;
    res = res || {};
    SETTINGS = mergeSettings(res.settings);
    const today = dayKey();
    todayCount = ((res.counts || {})[today] || {})[KEY] || 0;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }
  // Arranca aunque el storage RECHACE (Firefox / extensión temporal): el bug
  // original metía todo el arranque dentro del .then() sin .catch(), así que un
  // rechazo dejaba la página sin overlay y sin error visible. El catch cae a
  // defaults y el overlay aparece igual; si el storage resuelve, usa los settings.
  Promise.resolve()
    .then(() => api.storage.local.get(['settings', 'counts']))
    .then(boot)
    .catch(() => boot({}));

  api.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.settings) SETTINGS = mergeSettings(ch.settings.newValue);
    if (ch.counts) {
      const today = dayKey();
      todayCount = ((ch.counts.newValue || {})[today] || {})[KEY] || todayCount;
    }
    applyState();
  });
})();
