# Justificación de permisos (para revisores de Chrome Web Store / Firefox AMO)

Marchito procesa todo localmente y no transmite datos. Cada permiso es mínimo y
está justificado por una función visible para el usuario.

## `storage`
Guarda localmente los ajustes del usuario y el conteo diario de videos cortos
(`storage.local`). Sin él, la extensión no podría recordar preferencias ni el
recibo semanal. No se usa `storage.sync` ni almacenamiento remoto.

## `host_permissions` / `content_scripts.matches`
Lista cerrada de los cinco sitios cuyo feed de contenido corto interviene la
extensión:

| Dominio | Para qué |
|---|---|
| `*://*.youtube.com/*` | Detectar Shorts (`/shorts/`), aplicar el marchitado y contar. |
| `*://*.instagram.com/*` | Detectar Reels (`/reels/`), aplicar el marchitado y contar. |
| `*://*.tiktok.com/*` | Detectar el For You, aplicar el marchitado y contar. |
| `*://*.facebook.com/*` | Detectar Reels (`/reel/`), aplicar el marchitado y contar. |
| `*://*.x.com/*`, `*://*.twitter.com/*` | Detectar video (`/status/…/video/`) y contar. |

El content script solo se inyecta en esos dominios. Dentro de ellos solo actúa
sobre las superficies de contenido corto: superpone un overlay visual, muestra un
contador y un mensaje, y registra un número. **No** lee el contenido del feed,
**no** accede a credenciales, mensajes ni datos de cuenta, y **no** hace
peticiones de red.

## Permisos que NO se piden
`tabs` (salvo `tabs.create` para abrir la propia página de recibo de la
extensión), `webRequest`, `cookies`, `scripting` dinámico, `<all_urls>`,
analíticas o servidores remotos. Nada de eso es necesario.

## Política de privacidad
https://jizr-dev.github.io/marchito/privacy.html
