# Seguridad: qué se garantiza, qué no y cómo comprobarlo

Este sitio le pide al visitante **su propia** API key de Anthropic. Este documento dice con precisión qué protege la app, qué no puede proteger y cómo verificar cada afirmación. Todo lo que aparece como "comprobado" tiene una prueba automática en el repositorio.

## Resumen

| Afirmación | Estado | Dónde se comprueba |
|---|---|---|
| El sitio no tiene servidor propio, funciones ni base de datos | Garantizado por diseño | `scripts/build-vercel.ts`, `test/server/local-server.test.ts` |
| La key vive solo en la memoria de la pestaña | Comprobado | `test/e2e/ui.e2e.ts` |
| La app manda la key solo a `api.anthropic.com` | Comprobado | `test/web/browser-model.test.ts`, `test/e2e/ui.e2e.ts` |
| Un texto del modelo o del cliente no puede ejecutar código en la página | Comprobado | `test/ui/markdown.test.ts`, `test/e2e/ui.e2e.ts` |
| El navegador bloquea 20 canales por los que un script podría sacar datos | Comprobado | `test/e2e/exfiltracion.e2e.ts` |
| Lo desplegado es exactamente el código de un commit del repositorio | Verificable por cualquiera | `npm run verify:deploy` |
| Nadie puede cambiar el código que recibe el visitante | **No se puede garantizar** | Ver "Límites" |
| Un script malicioso que ya corre en la página no puede sacar la key | **No se puede garantizar** | Ver "Límites" |

## Contra quién protege

| Adversario | Qué puede intentar | Qué lo frena |
|---|---|---|
| **Texto inyectado**: lo que escribe el cliente o responde el modelo | Meter HTML o scripts en la página (XSS), o un enlace a una página falsa que pida la key | Todo dato se escapa antes de dibujarse; `script-src 'self'` sin `unsafe-inline`; Trusted Types; los enlaces del modelo se muestran como texto, sin `<a>` |
| **La red** | Leer o alterar el tráfico | HTTPS y `Strict-Transport-Security`; la key viaja solo por TLS a Anthropic |
| **Otro sitio web** | Embeber la app en un marco o leer sus archivos | `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy` y `Cross-Origin-Resource-Policy` |
| **El propio visitante, por error** | Pegar la key en el chat; dejar la key en un equipo compartido | Un mensaje con forma de key no se envía ni se dibuja; la key no se guarda en disco |
| **Quien controla el despliegue o una dependencia** | Publicar otro código | **No lo frena la app.** Se reduce con CI, dependencias fijadas y verificación del despliegue (ver "Límites") |
| **El equipo del visitante**: extensiones, malware | Leer la página o el teclado | **Fuera del alcance de cualquier página web** |

## Qué se garantiza

### La key vive solo en memoria

La key queda en una variable privada de `public/js/byok.js`. No se escribe en `sessionStorage`, `localStorage`, cookies ni en el DOM, y la app solo muestra sus últimos 4 caracteres.

- Se pierde al **recargar** o cerrar la pestaña, y al pulsar **Olvidar**. No vuelve al restaurar ni al duplicar la pestaña.
- **Detener** y **Olvidar** cortan la llamada a Claude que esté en curso.
- No aparece en la sesión, el historial, el registro, los eventos ni las grabaciones. Si un error la trae, se muestra redactada.

### La app la manda solo a `api.anthropic.com`

`src/web/browser-model.ts` fija el destino y la key al final de las opciones del cliente: ninguna configuración puede cambiarlos. La única petición que lleva la key es `POST https://api.anthropic.com/v1/messages`, y solo al enviar un mensaje.

### El texto del modelo no puede ejecutar código

- Todo dato pasa por `escapeHtml` antes de entrar a la página; el markdown del modelo se escapa primero y solo produce una lista fija de etiquetas.
- La CSP no permite scripts inline ni `eval`.
- Trusted Types: el HTML entra por una única función (`setHtml` / `appendHtml` en `public/js/dom.js`). Cualquier otro `innerHTML` lanza un error en el navegador.
- Una prueba de fuzzing manda 5000 textos hostiles al markdown, y la e2e inyecta `<img onerror>` y `<script>` en cada campo de cada evento.

### La CSP bloquea 20 canales de salida

`test/e2e/exfiltracion.e2e.ts` levanta un servidor "atacante" real y, desde la página, intenta mandarle un valor por cada canal. No se confía en lo que dice la página: se cuenta lo que recibe el servidor.

Bloqueados: `fetch`, `XMLHttpRequest`, `sendBeacon`, WebSocket, EventSource, imágenes, imágenes de fondo en CSS, fuentes, `<script>`, `<link rel="stylesheet">`, `<link rel="prefetch">`, `<iframe>`, `<object>`, `<audio>` y formularios hacia otro origen. Hacia el propio sitio: `fetch`, imágenes, `<script>` armado a mano, workers y service workers.

## Límites: lo que no se puede garantizar

### 1. Confías en el código publicado

La CSP llega desde el mismo lugar que el código. Quien pueda publicar en el sitio (la cuenta de Vercel, el repositorio, o una dependencia comprometida que entre al build) puede cambiar el código **y** la CSP. Ninguna página web puede protegerse de quien la sirve.

Lo que reduce ese riesgo:

- El código es abierto y el sitio muestra el commit del que salió.
- `npm run verify:deploy -- <url>` compila ese commit y compara el SHA-256 de cada archivo con producción.
- El CI corre las pruebas en cada cambio, y `build:vercel` no despliega si fallan.
- Una sola dependencia de runtime (el SDK de Anthropic), con versión exacta y en su propio PR de Dependabot.

### 2. Un script que ya corre en la página tiene salidas que la CSP no cubre

Esto no lo puede usar un texto inyectado: requiere que el código malicioso llegue por el despliegue o por una dependencia (el punto anterior). Si llegara, `test/e2e/exfiltracion.e2e.ts` confirma que estos canales **sí** dejan salir un dato:

| Canal | Por qué no se puede cerrar |
|---|---|
| Navegación (`location.href = …`) y `window.open` | La CSP no tiene una directiva que limite a dónde navega la página |
| WebRTC (paquetes UDP a un servidor elegido por el script) | La directiva `webrtc 'block'` existe en el estándar, pero Chromium no la aplica (se probó) |
| `import()` y hojas de estilo del propio sitio | La página necesita cargar sus scripts y estilos; la URL quedaría en los logs del hosting |
| `api.anthropic.com` con la key de otra cuenta | Es el único destino permitido, y también sirve para subir datos a una cuenta ajena |

Además, ese script podría leer la key directamente cuando la escribes. Por eso la defensa real es el punto 1, no la CSP.

### 3. Tu navegador y tu equipo

Las extensiones con permiso para leer páginas, el malware y quien mire la pantalla están fuera del alcance de la app.

## Qué puede hacer el visitante

- Crear una key de **corta duración** (3 horas o 1 día), limitada a **un solo workspace** con **límite de gasto**. La pestaña *API key* de la app explica cómo.
- Pulsar **Olvidar** al terminar, y desactivar o borrar la key en la Console.
- Comprobarlo: F12 → *Red*, enviar un mensaje, y ver que la única petición con la key va a `api.anthropic.com/v1/messages`.

## Cómo comprobar el despliegue

```bash
npm run verify:deploy -- https://agente-reclamos-ts.vercel.app
```

Revisa los headers de seguridad en una página que existe y en un 404, la CSP del `<meta>`, que el commit desplegado exista en el repositorio y, si tu copia está en ese commit, que cada archivo del sitio sea idéntico byte a byte al que se compila aquí. También avisa si el sourcemap no se puede descargar o si no hay grabaciones.

## Para quien opera el sitio

- 2FA en GitHub y en Vercel.
- Proteger `master`: exigir que el CI pase antes de mezclar.
- Revisar a mano cada actualización del SDK de Anthropic.
- No definir `ANTHROPIC_API_KEY` en Vercel: el sitio no la usa.
- Correr `verify:deploy` después de cada despliegue.
