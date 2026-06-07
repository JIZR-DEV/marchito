/**
 * Marchito — service worker (MV3)
 * Centraliza la escritura del conteo diario para evitar carreras entre pestañas.
 * Esquema en api.storage.local:
 *   settings: { enabled, decaySeconds, journal, platforms:{...} }
 *   counts:   { "YYYY-MM-DD": { youtube: N, instagram: N, ... } }
 *   triggers: { "YYYY-MM-DD": { boredom: N, anxiety: N, avoidance: N, reflex: N } }
 */

// Compat Chrome/Firefox: browser.* (promesas, Firefox) o chrome.* (Chrome).
const api = globalThis.browser ?? globalThis.chrome;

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

// Clave de día en HORA LOCAL (no UTC), para que el "día" del contador rote a la
// medianoche del usuario y no a la de UTC.
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Allowlists: las claves de plataforma/gatillo se usan como CLAVES de storage y
// luego se renderizan, así que solo aceptamos valores conocidos.
const VALID_PLATFORMS = ['youtube', 'instagram', 'tiktok', 'facebook', 'x'];
const VALID_LABELS = ['boredom', 'anxiety', 'avoidance', 'reflex'];

api.runtime.onInstalled.addListener(async () => {
  const { settings } = await api.storage.local.get('settings');
  if (!settings) await api.storage.local.set({ settings: DEFAULT_SETTINGS });
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;
  // Solo mensajes de esta misma extensión. Sin externally_connectable nada
  // externo llega aquí, pero validar el remitente es defensa en profundidad.
  if (sender && sender.id && sender.id !== api.runtime.id) return false;

  if (msg.type === 'short_viewed' && VALID_PLATFORMS.includes(msg.platform)) {
    bump('counts', msg.platform);
    return false;
  }
  if (msg.type === 'trigger' && VALID_LABELS.includes(msg.label)) {
    bump('triggers', msg.label);
    return false;
  }
  if (msg.type === 'get_stats') {
    api.storage.local.get(['counts', 'triggers']).then((r) => sendResponse(r));
    return true; // respuesta asíncrona
  }
  return false;
});

let writing = Promise.resolve();
// Incrementa store[hoy][key] de forma atómica (read-modify-write seriado),
// sirviendo tanto para 'counts' (por plataforma) como 'triggers' (por gatillo).
function bump(store, key) {
  // .catch(()=>{}) impide que un rechazo "envenene" la cadena y descarte todos
  // los incrementos posteriores; el try/catch interno registra el fallo puntual.
  writing = writing.catch(() => {}).then(async () => {
    try {
      const data = (await api.storage.local.get(store))[store] || {};
      const d = today();
      data[d] = data[d] || {};
      data[d][key] = (data[d][key] || 0) + 1;
      const keep = Object.keys(data).sort().slice(-35); // ~35 días
      const trimmed = {};
      for (const k of keep) trimmed[k] = data[k];
      await api.storage.local.set({ [store]: trimmed });
    } catch (e) {
      console.error('Marchito: fallo al persistir el conteo', e);
    }
  });
}
