/* Marchito — popup. Lee/escribe settings y muestra conteo + gatillos. */

const api = globalThis.browser ?? globalThis.chrome;

const PLATFORMS = [
  { key: 'youtube', name: 'YouTube Shorts' },
  { key: 'instagram', name: 'Instagram Reels' },
  { key: 'tiktok', name: 'TikTok' },
  { key: 'facebook', name: 'Facebook Reels' },
  { key: 'x', name: 'X (video)' },
];
const MODES = [
  { key: 'decay', label: 'Marchitar' },
  { key: 'captions', label: 'Subtítulos' },
  { key: 'block', label: 'Bloquear' },
];
const TR_NAMES = { boredom: 'Aburrimiento', anxiety: 'Ansiedad', avoidance: 'Evito algo', reflex: 'Reflejo' };

const DEFAULT_SETTINGS = {
  enabled: true,
  decaySeconds: 45,
  journal: true,
  platforms: {
    youtube:   { on: true, decay: true, captions: true, block: false },
    instagram: { on: true, decay: true, captions: true, block: false },
    tiktok:    { on: true, decay: true, captions: true, block: false },
    facebook:  { on: true, decay: true, captions: true, block: false },
    x:         { on: true, decay: false, captions: true, block: false },
  },
};

const $ = (s) => document.querySelector(s);
// Clave de día en HORA LOCAL (coincide con la que escribe el service worker).
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let settings = DEFAULT_SETTINGS;
let counts = {};
let triggers = {};

async function load() {
  const r = await api.storage.local.get(['settings', 'counts', 'triggers']);
  settings = mergeSettings(r.settings);
  counts = r.counts || {};
  triggers = r.triggers || {};
  render();
}

const PLATFORM_FLAGS = ['on', 'decay', 'captions', 'block'];
// Copia solo campos conocidos y bien tipados desde el storage (semiconfiable):
// evita asignación masiva y settings basura. Debe coincidir con el merge del
// content script (src/content/marchito.js).
function mergeSettings(s) {
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if (!s) return out;
  if (typeof s.enabled === 'boolean') out.enabled = s.enabled;
  if (typeof s.journal === 'boolean') out.journal = s.journal;
  if (Number.isFinite(s.decaySeconds) && s.decaySeconds > 0) out.decaySeconds = s.decaySeconds;
  if (s.platforms && typeof s.platforms === 'object') for (const k of Object.keys(out.platforms)) {
    const src = s.platforms[k];
    if (!src || typeof src !== 'object') continue;
    for (const f of PLATFORM_FLAGS) if (typeof src[f] === 'boolean') out.platforms[k][f] = src[f];
  }
  return out;
}

async function save() {
  await api.storage.local.set({ settings });
}

function todayCount(key) {
  return ((counts[today()] || {})[key]) || 0;
}
function weekTotal() {
  const days = Object.keys(counts).sort().slice(-7);
  let t = 0;
  for (const d of days) for (const k of Object.keys(counts[d])) t += counts[d][k];
  return t;
}
function weekTriggers() {
  const days = Object.keys(triggers).sort().slice(-7);
  const out = {};
  for (const d of days) for (const k of Object.keys(triggers[d])) out[k] = (out[k] || 0) + triggers[d][k];
  return out;
}

function render() {
  $('#enabled').checked = settings.enabled;
  $('#journal').checked = settings.journal;
  $('#decaySeconds').value = settings.decaySeconds;
  $('#decayVal').textContent = settings.decaySeconds;

  let totalToday = 0;
  for (const p of PLATFORMS) totalToday += todayCount(p.key);
  $('#todayTotal').textContent = totalToday;
  $('#weekLine').textContent = `${weekTotal()} esta semana`;

  const box = $('#platforms');
  box.innerHTML = '';
  for (const p of PLATFORMS) {
    const ps = settings.platforms[p.key];
    const card = document.createElement('div');
    card.className = 'pcard' + (ps.on ? '' : ' off');
    card.innerHTML = `
      <div class="phead">
        <span class="pname"><span class="dot"></span>${p.name}</span>
        <span class="pcount">${todayCount(p.key)} hoy</span>
      </div>
      <div class="modes">
        <label><input type="checkbox" data-k="${p.key}" data-m="on"><span>${ps.on ? 'Activo' : 'Inactivo'}</span></label>
        ${MODES.map((m) => `
          <label><input type="checkbox" data-k="${p.key}" data-m="${m.key}"><span>${m.label}</span></label>
        `).join('')}
      </div>`;
    box.appendChild(card);
    card.querySelector('[data-m="on"]').checked = ps.on;
    for (const m of MODES) card.querySelector(`[data-m="${m.key}"]`).checked = !!ps[m.key];
  }

  renderTriggers();
}

function renderTriggers() {
  const data = weekTriggers();
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const section = $('#triggersSection');
  if (entries.length === 0) { section.hidden = true; return; }
  section.hidden = false;
  const max = entries[0][1] || 1;
  $('#triggersBox').innerHTML = entries.map(([k, n]) => `
    <div class="trow">
      <span class="tn">${TR_NAMES[k] || esc(k)}</span>
      <span class="bar"><i style="width:${Math.round((n / max) * 100)}%"></i></span>
      <span class="tc">${n}</span>
    </div>`).join('');
}

// ------- eventos -------
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'enabled') { settings.enabled = t.checked; await save(); return; }
  if (t.id === 'journal') { settings.journal = t.checked; await save(); return; }
  if (t.id === 'decaySeconds') {
    settings.decaySeconds = +t.value;
    $('#decayVal').textContent = t.value;
    await save();
    return;
  }
  if (t.dataset && t.dataset.k) {
    settings.platforms[t.dataset.k][t.dataset.m] = t.checked;
    await save();
    // Actualiza solo la tarjeta afectada en vez de reconstruir todo el popup
    // (evita parpadeo y pérdida de foco). El conteo no cambia al togglear un modo.
    if (t.dataset.m === 'on') {
      const card = t.closest('.pcard');
      if (card) card.classList.toggle('off', !t.checked);
      const lbl = t.parentElement && t.parentElement.querySelector('span');
      if (lbl) lbl.textContent = t.checked ? 'Activo' : 'Inactivo';
    }
  }
});

$('#receipt').addEventListener('click', () => {
  api.tabs.create({ url: api.runtime.getURL('src/receipt/receipt.html') });
});

$('#export').addEventListener('click', async () => {
  const all = await api.storage.local.get(['settings', 'counts', 'triggers']);
  const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `marchito-datos-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$('#reset').addEventListener('click', async () => {
  if (!confirm('¿Borrar todos tus datos de Marchito (ajustes, conteo y gatillos)?')) return;
  await api.storage.local.clear();
  await api.storage.local.set({ settings: DEFAULT_SETTINGS });
  await load();
});

load();
