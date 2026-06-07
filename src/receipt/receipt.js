/* Marchito — recibo. Traduce el consumo en coste de oportunidad concreto. */

// Compat Chrome/Firefox: browser.* (promesas, Firefox) o chrome.* (Chrome).
const api = globalThis.browser ?? globalThis.chrome;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SECONDS_PER_SHORT = 30;      // estimación media por video corto
const MIN_WAGE_PER_HOUR = 7.25;    // USD; ajustable
const AUDIOBOOK_MIN = 600;         // ~10 h por audiolibro
const NAMES = {
  youtube: 'YouTube Shorts',
  instagram: 'Instagram Reels',
  tiktok: 'TikTok',
  facebook: 'Facebook Reels',
  x: 'X (video)',
};

function fmtTime(min) {
  const tot = Math.round(min); // redondear primero evita "1h 60m"
  const h = Math.floor(tot / 60);
  const m = tot % 60;
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
}

const TR = { boredom: 'Aburrimiento', anxiety: 'Ansiedad', avoidance: 'Evito algo', reflex: 'Reflejo' };

async function main() {
  let counts = {}, triggers = {};
  try {
    ({ counts = {}, triggers = {} } = await api.storage.local.get(['counts', 'triggers']));
  } catch (e) {
    console.error('Marchito: no se pudo leer el almacenamiento', e);
  }
  const days = Object.keys(counts).sort().slice(-7);

  const perPlatform = {};
  let total = 0;
  for (const d of days) {
    for (const k of Object.keys(counts[d])) {
      perPlatform[k] = (perPlatform[k] || 0) + counts[d][k];
      total += counts[d][k];
    }
  }

  const rows = document.getElementById('rows');
  const entries = Object.entries(perPlatform).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    rows.innerHTML = `<div class="row"><span class="d">Sin consumo registrado</span><span>0</span></div>`;
  } else {
    rows.innerHTML = entries
      .map(([k, n]) => `<div class="row"><span class="d">${NAMES[k] || esc(k)}</span><span>${n} ud.</span></div>`)
      .join('');
  }

  const totalMin = (total * SECONDS_PER_SHORT) / 60;
  const cost = (totalMin / 60) * MIN_WAGE_PER_HOUR;
  const audiobooks = totalMin / AUDIOBOOK_MIN;

  document.getElementById('totalCount').textContent = total;
  document.getElementById('time').textContent = fmtTime(totalMin);
  document.getElementById('cost').textContent = `$${cost.toFixed(2)} de tu vida`;

  const oppo = document.getElementById('oppo');
  oppo.innerHTML = [
    `<div class="row"><span class="d">= audiolibros no leídos</span><span>${audiobooks.toFixed(1)}</span></div>`,
    `<div class="row"><span class="d">= golpes de dopamina</span><span>${total}</span></div>`,
    `<div class="row"><span class="d">= recuerdos guardados</span><span>0</span></div>`,
  ].join('');

  // Desglose de gatillos: por qué abriste (porcentajes).
  const trAgg = {};
  for (const d of Object.keys(triggers).sort().slice(-7))
    for (const k of Object.keys(triggers[d])) trAgg[k] = (trAgg[k] || 0) + triggers[d][k];
  const trEntries = Object.entries(trAgg).sort((a, b) => b[1] - a[1]);
  const trTotal = trEntries.reduce((s, [, n]) => s + n, 0);
  if (trTotal > 0) {
    document.getElementById('triggersBlock').hidden = false;
    document.getElementById('triggers').innerHTML = trEntries.map(([k, n]) =>
      `<div class="row"><span class="d">${TR[k] || esc(k)}</span><span>${Math.round((n / trTotal) * 100)}%</span></div>`
    ).join('');
  }

  document.getElementById('stamp').textContent =
    new Date().toLocaleDateString('es', { day: '2-digit', month: 'long', year: 'numeric' });

  // ---- acciones ----
  document.getElementById('close').addEventListener('click', () => window.close());
  document.getElementById('copy').addEventListener('click', () => {
    const text = [
      '🥀 MARCHITO — Recibo de atención (7 días)',
      '────────────────────',
      ...entries.map(([k, n]) => `${NAMES[k] || k}: ${n}`),
      '────────────────────',
      `Total: ${total} videos cortos = ${fmtTime(totalMin)}`,
      `Precio real: $${cost.toFixed(2)} · ${audiobooks.toFixed(1)} audiolibros no leídos`,
      ...(trTotal ? ['Por qué: ' + trEntries.map(([k, n]) => `${TR[k] || k} ${Math.round((n / trTotal) * 100)}%`).join(', ')] : []),
      'No hay reembolsos de tiempo.',
    ].join('\n');
    navigator.clipboard.writeText(text).then(() => {
      const b = document.getElementById('copy');
      b.textContent = '✓ Copiado';
      setTimeout(() => (b.textContent = '📋 Copiar como texto'), 1500);
    }).catch((e) => {
      // clipboard puede fallar (permiso denegado, contexto no seguro): avisa al
      // usuario en vez de dejar la promesa rechazada sin manejar y el botón colgado.
      console.error('Marchito: no se pudo copiar al portapapeles', e);
      const b = document.getElementById('copy');
      b.textContent = '✗ No se pudo copiar';
      setTimeout(() => (b.textContent = '📋 Copiar como texto'), 1500);
    });
  });
}

main();
