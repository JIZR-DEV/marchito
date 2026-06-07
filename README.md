# 🥀 Marchito

> Tu feed de contenido corto se **marchita mientras lo ves**.

Extensión de navegador (Manifest V3, Chrome/Edge + Firefox) que no te bloquea de
golpe: deja pasar Shorts, Reels y TikTok, pero los **degrada visualmente** cuanto
más scrolleas, te recuerda con honestidad lo que haces, **cuenta** lo que consumes
(por videos, no por minutos), te pregunta **por qué** abriste el feed y al final te
entrega un **recibo** del coste real.

La idea nace de un análisis de ~60 extensiones existentes: casi todas son
bloqueadores DOM frágiles o limitadores de reloj. Marchito ataca los huecos que
nadie cubre — intervenir *dentro* del scroll, medir la unidad real de adicción
(videos, no minutos) y usar desencanto en vez de prohibición (que dispara
reactancia y desinstalación).

![antes](test/shot-fresh.png) ![después](test/shot-decayed.png)

*(Izq.) recién entrado: vívido. (Der.) a los segundos: marchito, con el contador,
el diario del gatillo y el subtítulo honesto.*

## Qué hace

| Función | Descripción |
|---|---|
| 🥀 **Marchitar (decay)** | El video pierde color, nitidez y se "enferma" progresivamente mientras sigues en el feed corto. Se recupera al instante al salir. |
| 💬 **Subtítulos honestos** | Overlay metacognitivo rotativo que rompe el trance ("Llevas 23 videos hoy. ¿Buscabas algo?"). |
| 🧠 **Diario del gatillo** | Una vez por sesión, pregunta de 1 toque *"¿Qué te trajo aquí?"* (Aburrimiento / Ansiedad / Evito algo / Reflejo). Registra **solo** la categoría, nunca qué viste. |
| 🔢 **Conteo por items** | Cuenta cada short por cambio de navegación, no por minutos de reloj inflables. |
| 🚫 **Bloquear (opcional)** | Muro de salida en la superficie corta + ocultado de carruseles de Shorts en los feeds. |
| 🧾 **Brain Rot Receipt** | Recibo semanal estilo ticket: consumo traducido a coste de oportunidad + desglose de gatillos. Copiable/compartible. |
| 🔒 **Tus datos, tuyos** | Exportar (JSON) o borrar todo desde el popup. Sin cuentas, sin backend, sin coerción. |

Todo **100 % local**: solo pide `storage` y acceso a las 5 plataformas.

## Plataformas

YouTube Shorts · Instagram Reels · TikTok (For You) · Facebook Reels · X (video, soporte ligero)

La detección usa **rutas de URL e invariantes de producto** (`/shorts/`,
`/reel(s)/`, For You), no class-names ofuscados que las plataformas rotan — así
sobrevive mejor a los cambios de UI que rompen a otras extensiones.

## Instalación

### Chrome / Edge / Brave / Opera
1. Abre `chrome://extensions` (o `edge://extensions`).
2. Activa **Modo de desarrollador**.
3. **Cargar descomprimida** → selecciona esta carpeta (la raíz, con `manifest.json`).

O usa el paquete: descomprime `dist/marchito-chrome-v1.0.0.zip` y carga esa carpeta.

### Firefox (121+)
```bash
npm run build:firefox
```
1. Abre `about:debugging#/runtime/this-firefox`.
2. **Cargar complemento temporal…** → `build/firefox/manifest.json`.

> El complemento temporal se descarga al cerrar Firefox; para algo permanente hay
> que firmarlo en addons.mozilla.org.

## Desarrollo

```bash
npm test            # 59 pruebas de lógica (jsdom) en modo Chrome y Firefox
npm run test:browser # 11 pruebas en Chromium real (Playwright) + screenshots
npm run test:dist    # verifica que el .zip empaquetado carga en un navegador real
npm run build:firefox # genera build/firefox/
npm run build:dist    # genera dist/marchito-{chrome,firefox}-vX.zip
npm run icons         # regenera los iconos PNG
```

### Cómo se prueba "en el navegador" sin navegador gráfico
`test/browser.mjs` levanta un **Chromium real** con la extensión cargada y mapea
`www.youtube.com` a un servidor HTTPS local con una página-señuelo. Así el navegador
activa la extensión por su `match` real, pero el contenido es controlado y
determinista: se mide el `backdrop-filter` aplicado por el motor, el conteo
persistido y el diario, y se capturan screenshots del antes/después.

## Estructura

```
manifest.json           manifest para Chrome/Edge (service_worker)
manifest.firefox.json   manifest para Firefox (background.scripts + gecko.id)
icons/                  iconos PNG (generados por tools/make_icons.py)
src/
  content/marchito.js   motor: detección + decay + subtítulos + conteo + diario
  background/service-worker.js   conteo/gatillos diarios persistentes (atómico)
  popup/                panel de control + gatillos + exportar/borrar
  receipt/              Brain Rot Receipt
test/                   run.mjs (jsdom) · browser.mjs · verify-dist.mjs
tools/                  make_icons.py · build-firefox.mjs · build-dist.mjs
```

## Ajustes (popup)

- **Marchitado máximo a los N s** (10–120 s).
- **Diario del gatillo** on/off.
- Por plataforma: activar/desactivar + Marchitar / Subtítulos / Bloquear (combinables).
- **Exportar datos** (JSON) · **Borrar todo**.

## Esquema de datos (`chrome.storage.local`)

```
settings: { enabled, decaySeconds, journal, platforms:{ <p>:{on,decay,captions,block} } }
counts:   { "YYYY-MM-DD": { youtube: N, ... } }      // ~35 días
triggers: { "YYYY-MM-DD": { boredom: N, anxiety: N, avoidance: N, reflex: N } }
```

## Roadmap

- [x] Decay + subtítulos + conteo por items
- [x] Modo bloqueo + ocultado de carruseles
- [x] Brain Rot Receipt
- [x] Diario del gatillo (medir la causa, no los minutos)
- [x] Chrome + Firefox desde un mismo código
- [x] Suite de pruebas (jsdom + navegador real + artefacto)
- [ ] Poda del JSON de las APIs internas (robustez máxima ante cambios de DOM)
- [ ] Presupuesto unificado anti-evasión entre navegadores/dispositivos
- [ ] Doppelgänger Feed: rellenar el For You con tus propios shorts ya vistos
- [ ] Firma y publicación en las stores

## Privacidad

Sin analytics, sin backend, sin cuentas, sin dark patterns. `chrome.storage.local`
guarda solo tus ajustes y contadores agregados por día (~35 días). El diario
registra categorías abstractas, nunca contenido. Exportar/borrar en un clic.
Desinstalar lo elimina todo.

## Licencia

MIT
