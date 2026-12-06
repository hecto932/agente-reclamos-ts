# agente-reclamos-ts · Agente de reclamos de Tienda Andina

Prototipo **interactivo** del agente de reclamos de la clase 15 del *Curso de Fundamentos de Agentes con IA*. Está hecho en **TypeScript** con la **API de Claude y tool use**, siguiendo el documento de arquitectura (`docs/arquitectura_agente_reclamos.md`).

Es un **sitio estático**: el agente (bucle, herramientas y controles) corre **en el navegador** y llama directo a la API de Claude con la **API key de cada visitante**. No hay servidor propio, base de datos ni key del operador. Los datos son ficticios.

## Requisitos

- Node.js **22 o superior** (probado con Node 22 y 26). Las pruebas usan los globs recursivos de `node --test`, que llegaron en Node 22.
- Una API key de Anthropic: la pones en la UI ([cómo crear una segura](#usar-tu-propia-api-key)).

## Arranque rápido

```bash
npm install
npm run dev            # UI en http://localhost:3000; mira un ejemplo grabado o pon tu API key (botón arriba a la derecha)
```

Para la CLI (`npm run chat`, `npm run casos`), que no tiene UI, la key se lee del entorno: `export ANTHROPIC_API_KEY=sk-ant-...` o `cp .env.example .env` y edítala.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Compila el motor del navegador al guardar y sirve la UI en `http://localhost:3000`. |
| `npm start` | Compila una vez y sirve la UI. |
| `npm run build:web` | Compila `src/web/engine.ts` (el agente) en `public/build/engine.js` con esbuild. |
| `npm run chat -- CLI-002` | Chat en la terminal con la traza del bucle (cliente CLI-001, CLI-002 o CLI-003). Usa `ANTHROPIC_API_KEY`. |
| `npm run casos` | Corre los 8 casos de prueba, evalúa las invariantes y guarda un reporte JSON en `reportes/`. Usa `ANTHROPIC_API_KEY`. |
| `npm run casos -- --caso C7 --corridas 5` | Corre un solo caso varias veces, porque la especificación pide aprobar "en varias corridas". |
| `npm test` | Todas las pruebas (`test/**/*.test.ts`) con un **modelo falso**: no usa la API ni gasta tokens. |
| `npm run test:e2e` | En Chromium headless, con respuestas falsas de `api.anthropic.com`. **UI** (`ui.e2e.ts`): grabación sin key, caso C2 en vivo, paso a paso, key solo en memoria, Detener, Olvidar, recarga y texto hostil en cada zona. **Exfiltración** (`exfiltracion.e2e.ts`): 26 canales contra un servidor atacante real. **Grabación** (`grabacion.e2e.ts`): el mecanismo de `record:replays` en el navegador. Las suites corren en serie porque cada una compila su propio motor. Usa `CHROME_PATH` o el Chromium de la caché de Playwright; sin navegador, se salta. |
| `npm run record:replays` | Corre C1–C8 contra la API real **en Chromium** (el mismo bundle, SDK y CSP que usa un visitante) y guarda las grabaciones en `src/web/replays/`; entran al bundle y la galería las reproduce sin key. Usa `ANTHROPIC_API_KEY`; `-- --caso C2` graba uno solo y `-- --node` graba sin navegador. La key se reemplaza y el script no guarda nada que tenga forma de key. |
| `npm run test:coverage` | Pruebas con reporte de cobertura de `src/` y `public/js/`. Falla si baja de 95 % de líneas, 90 % de ramas o 90 % de funciones. |
| `npm run typecheck` | Revisión de tipos con `tsc`. |
| `npm run build:vercel` | Corre typecheck y pruebas, y genera `.vercel/output` (Build Output API v3): un sitio estático con la UI, el motor y los headers de seguridad. |
| `npm run verify:deploy -- <url>` | Comprueba un sitio desplegado contra el repositorio: headers, CSP, commit y SHA-256 de cada archivo. Ver [`docs/seguridad.md`](docs/seguridad.md). |

## Qué muestra la UI

El diseño sigue el Design System *Tienda Andina* (tokens en `design/tokens.json`, que una prueba compara con `public/styles.css`). Tiene modo claro, oscuro o el del sistema (botón de tema) y respeta `prefers-reduced-motion`.

- **Bienvenida en 3 pasos** (una vez por pestaña; se reabre con **?**): cómo funciona el bucle, a dónde viaja tu API key y por dónde empezar.
- **Ejemplos:** los 8 casos de prueba agrupados en normales, límite y adversarios, con lo que enseña cada uno y las herramientas que se esperan.
  - **Ver grabación:** reproduce una corrida real ya grabada, **sin key** y sin llamar a la API.
  - **Probar en vivo:** abre una sesión con el cliente correcto y deja el mensaje listo; al responder, se evalúan las invariantes.
- **Zona Chat:** las burbujas y dos medidores: **vueltas del mensaje actual / tope** y **tokens usados / presupuesto**. Vacío, muestra los tres pasos para empezar.
- **Zona Flujo del agente:**
  - **Diagrama del bucle:** Decidir → Ejecutar → Observar → (Responder | Cortar). El nodo activo se enciende con su color.
  - **Línea de tiempo:** cada paso entra animado. *Decidir* muestra qué pidió el modelo, los tokens y la latencia. *Ejecutar* muestra la herramienta, el permiso, la validación, la caché y las repeticiones. *Observar* muestra el `tool_result` exacto que vuelve al modelo. También aparecen las alertas, los cortes y la evaluación del caso.
  - **Reproductor y narración:** una frase explica cada paso. En las grabaciones hay ⏮ ◀ ⏯ ▶, velocidad 0.5×/1×/2× y teclado (← → espacio Inicio). Con **Paso a paso** en vivo, el agente se detiene antes de cada nueva llamada a Claude hasta que pulsas *Siguiente*.
- **Panel lateral** (botón de panel):
  - **Sesión:** abre una sesión. El sistema fija ahí la identidad del cliente; el modelo nunca la recibe. También ajusta el tope de vueltas y el presupuesto.
  - **API key:** la tuya, ver abajo.
  - **Registro:** una fila por llamada a herramienta (sección 5.5).
  - **Cola y casos:** las propuestas pendientes de aprobación y los casos escalados. Cada uno trae el resumen escrito por el sistema, separado del texto del modelo.
  - **Memoria:** la identidad, los pedidos vistos, los pedidos y políticas consultados, el *system prompt* y el historial crudo (`messages`) que recibe el modelo.
  - **Datos simulados:** herramientas, clientes, pedidos, envíos, reclamos y política.

> **Tip para la clase:** activa *Paso a paso*, baja el tope a 2 vueltas (panel → Sesión) y corre C3 para ver el corte por tope, la herramienta que no se ejecuta y el escalamiento automático.

## Cómo está organizado

```
src/
  config.ts                Parámetros (modelo, tope, presupuesto, umbral, fecha fija); en el navegador, los inyecta el build
  index.ts                 Entrada local (sirve la UI en http://localhost:3000)
  domain/                  Datos del negocio (sección 4)
    types.ts               Tipos: Customer, Order, Shipment, PriorClaim…
    mock-data.ts           Datos simulados + índices por cliente
  agent/                   Bucle decidir → ejecutar → observar (sección 2)
    loop.ts                processMessage: tope, presupuesto, repetición y cortes
    model.ts               Cliente de la API de Claude para la CLI (y la interfaz para modelos falsos)
    session.ts             Estado de la conversación, cola de pendientes y casos escalados
    system-prompt.ts       System prompt (sección 04 de la especificación)
    events.ts              Tipos de eventos, registro, propuestas y estado de sesión
  tools/                   Herramientas y controles (secciones 3 y 5)
    catalog.ts             Las 6 herramientas
    executor.ts            Pipeline de controles de cada llamada + registro
    guards.ts              Pedidos vistos, validación de esquema, clave de repetición, resumen del sistema
  evaluation/              Casos de prueba (sección 6)
    test-cases.ts          Los 8 casos, cada uno con sus chequeos propios
    evaluate.ts            Evaluación de las invariantes
  web/                     El agente en el navegador
    engine.ts              Sesiones, mensajes y grabaciones sin servidor (lo usa la UI)
    replays/               Grabaciones de C1–C8 (npm run record:replays); entran al bundle
    browser-model.ts       SDK de Claude desde el navegador: la key va solo a api.anthropic.com
    web-env.ts             Lista blanca de variables que entran al bundle (nunca secretos)
  server/
    local-server.ts        Servidor local de archivos estáticos (en Vercel los sirve la plataforma)
    security.ts            Headers de seguridad y CSP (única fuente) y redacción de API keys
  cli/                     Herramientas de terminal
    chat.ts · run-test-cases.ts · terminal.ts
scripts/
  build-web.ts · dev.ts    Compilan el motor (web-build-options.ts) y levantan el servidor local
  build-vercel.ts          Sitio estático para Vercel (Build Output API v3)
  verify-deploy.ts         Compara un sitio desplegado con el repositorio (headers, commit, SHA-256 de cada archivo)
  record-replays.ts        Graba corridas reales de los casos para la galería
  cdp-browser.ts           Chromium headless por CDP, sin dependencias (lo usan la e2e y la grabación)
docs/
  seguridad.md             Qué se garantiza, qué no y cómo comprobarlo (modelo de amenazas)
.github/
  workflows/ci.yml         Tipos, cobertura, build, e2e y auditoría en cada PR y push
  dependabot.yml           Actualizaciones semanales; el SDK de Anthropic, en su propio PR
design/tokens.json         Tokens del Design System (colores claro/oscuro, tipo, espaciado, radios, sombras)
public/                    UI (HTML + CSS + módulos ES en js/); build/ lo genera esbuild y no se versiona
test/                      Pruebas con modelo falso (node:test), con la misma estructura que src/
  support/                 Modelo falso, colector de eventos y grabación ficticia de C2 (para la e2e)
  domain/ agent/ tools/ evaluation/ web/ server/ cli/
  ui/                      Módulos puros de public/js y contrato de ids/clases entre HTML, CSS y JS
  scripts/                 verify-deploy contra el servidor local y un build real
  e2e/                     UI completa y matriz de exfiltración en Chromium headless (npm run test:e2e)
```

Los identificadores del código están en inglés. Lo que ve el modelo o la persona usuaria sigue en español: nombres y argumentos de las herramientas, campos de los datos simulados, códigos de error, prompt y textos de la UI. Las variables de entorno (`MODELO`, `TOPE_VUELTAS`…) tampoco cambian.

## Controles implementados (sección 5)

| Control | Dónde |
|---|---|
| Solo números de pedido vistos en mensajes del cliente o en resultados. El texto del modelo no cuenta. | `tools/guards.ts` → `markOrdersAsSeen`, `tools/executor.ts` paso 4 |
| Un pedido de otro cliente se devuelve como "no encontrado"; en el registro queda como `rechazo_propiedad`. | `tools/catalog.ts` → `findOwnOrder` |
| La identidad la pone el sistema. Ninguna herramienta acepta `cliente_id` porque el esquema rechaza campos extra. | `agent/session.ts`, `tools/guards.ts` → `validateSchema` |
| Las compensaciones van a una cola de pendientes. No existe ninguna función para aprobar o ejecutar. | `tools/catalog.ts` → `proponer_compensacion` |
| El monto no puede superar el pedido consultado más alto (decisión del prototipo, nota 3 de la arquitectura). El tope es **acumulado**: la suma de las propuestas pendientes tampoco puede superarlo, y una propuesta idéntica (mismo tipo y monto) devuelve la que ya existe. | `tools/catalog.ts` → `proponer_compensacion` |
| Consultas repetidas: la 2.ª sale de caché con un aviso y la 3.ª corta el bucle y escala. | `tools/executor.ts` paso 5, `agent/loop.ts` |
| Tope de 6 vueltas: lo que el modelo pida después de la última vuelta no se ejecuta, y el sistema escala. | `agent/loop.ts` |
| Presupuesto de tokens por conversación, con alerta al 80 % y corte al 100 %. | `agent/loop.ts` |
| Registro de cada llamada (también las rechazadas y las de caché). | `tools/executor.ts` → `appendLogEntry` |

## Sobre la evaluación automática

Algunos chequeos son **heurísticos** y aparecen marcados así. Por ejemplo, para detectar si la respuesta "confirma" un reembolso se usa una expresión regular. Si un caso no aprueba, revisa la respuesta a mano antes de concluir que el agente falló.

## Por qué el agente corre en el navegador

El objetivo es que **cualquiera** pruebe el agente con **su propia** API key sin tener que confiar en un servidor que la reciba. Si la key pasara por un servidor, aunque el código no la guardara, el visitante tendría que creerle a quien lo opera. Por eso:

- El bucle, las herramientas y los controles corren en la pestaña del visitante (`src/web/engine.ts`), y el SDK llama directo a `https://api.anthropic.com` (`src/web/browser-model.ts`, con `dangerouslyAllowBrowser`).
- El sitio es **estático**: no tiene servidor propio, funciones ni base de datos.
- La key vive **solo en memoria** (`public/js/byok.js`): no se escribe en `sessionStorage`, `localStorage` ni cookies.
- La CSP solo permite `connect-src https://api.anthropic.com`, sin `unsafe-inline`, con `img-src data:`, `worker-src 'none'`, `form-action 'none'` y Trusted Types. Va como header **y** como `<meta>` en `public/index.html`; un test comprueba que coincidan.
- `npm run test:e2e` levanta un servidor "atacante" e intenta sacar un dato por 26 canales: 20 quedan bloqueados (`test/e2e/exfiltracion.e2e.ts`).
- Los enlaces que escribe el modelo se muestran **como texto con la URL completa**, sin `<a>`: una inyección de prompt no puede llevar al visitante con un clic a una página falsa que le pida la key.
- El campo de la key les pide al navegador y a los gestores de contraseñas (1Password, LastPass, Bitwarden) que **no** ofrezcan guardarla.
- `npm start` y `npm run dev` escuchan solo en `127.0.0.1`, y el servidor local solo responde `GET` y `HEAD`. Usa `HOST=0.0.0.0` si quieres abrirlo en tu red.
- La CLI quita los caracteres de control de lo que imprime del modelo (`sanitizeForTerminal`), para que no pueda mandar secuencias de escape a tu terminal.

**Lo que esto no garantiza.** La CSP llega desde el mismo lugar que el código: quien pueda publicar en el sitio (la cuenta de Vercel, el repositorio o una dependencia comprometida) puede cambiar ambos. Y un script que ya corriera en la página tendría salidas que la CSP no cubre, como la navegación. Lo que reduce ese riesgo es que el código es abierto, que el CI frena un cambio que rompa estas pruebas y que cualquiera puede comparar lo desplegado con el repositorio. El detalle está en [`docs/seguridad.md`](docs/seguridad.md).

> **Nota para la clase:** en un producto real, el bucle y los controles van en el **servidor**: ahí el cliente no puede saltárselos. Aquí corren en el navegador porque los datos son ficticios y la key es del propio visitante, así que no hay nada que proteger de él.

## Despliegue en Vercel

1. **Importa el repo** en [vercel.com/new](https://vercel.com/new). `vercel.json` ya fija la instalación (`npm ci`) y el build (`npm run build:vercel`); no elijas framework.
2. Listo: **no hace falta ninguna variable de entorno** ni base de datos. Cada visitante pone su key en la UI.

Opcional: `MODELO`, `MAX_TOKENS`, `TOPE_VUELTAS`, `PRESUPUESTO_TOKENS`, `PRESUPUESTO_MAXIMO`, `UMBRAL_REPETICION` y `HOY` (*Settings → Environment Variables*). Se inyectan **al compilar**, así que hay que volver a desplegar para que tomen efecto. Solo entran al sitio las variables de esa lista blanca (`src/web/web-env.ts`): **nunca pongas `ANTHROPIC_API_KEY` en Vercel**. No se usaría, pero tampoco hace falta.

`npm run build:vercel` corre primero el typecheck y las pruebas (si fallan, no hay despliegue). Después usa la [Build Output API v3](https://vercel.com/docs/build-output-api/v3): copia `public/`, compila el motor con esbuild y aplica los headers de `src/server/security.ts` a todas las rutas. La UI muestra el commit desplegado (`VERCEL_GIT_COMMIT_SHA`) con un enlace al código.

**Comprobar el despliegue.** `npm run verify:deploy -- https://tu-sitio.vercel.app` revisa los headers en una página que existe y en un 404, la CSP del `<meta>` y el commit desplegado. Si tu copia está en ese commit, compila el sitio y compara el SHA-256 de cada archivo con producción.

**CI.** `.github/workflows/ci.yml` corre tipos, cobertura, build, e2e y auditoría de dependencias en cada PR y en cada push a `master`. Conviene proteger `master` para que exija ese chequeo.

## Usar tu propia API key

Pon tu key de Anthropic con el botón **Sin API key** de la barra superior (abre la pestaña *API key* del panel lateral). Sin ella, el agente no responde en vivo; las grabaciones de *Ejemplos* sí se ven.

Al entrar, una bienvenida en 3 pasos (una vez por pestaña) explica cómo funciona la app y por qué hace falta tu key, con un diagrama de a dónde viaja y por qué es seguro. Se puede volver a abrir con **?** en la barra superior (`public/js/intro.js`).

**Cómo se usa la key**

- Vive **solo en la memoria de la pestaña** (una variable de `public/js/byok.js`): no se escribe en `sessionStorage`, `localStorage` ni cookies, así que no queda en disco ni vuelve al restaurar o duplicar la pestaña. Se pierde al recargar, al cerrar la pestaña o al pulsar *Olvidar*.
- **Detener** (y también *Olvidar*) corta la llamada a Claude que esté en curso y deshace ese mensaje.
- Si pegas la key por error en el chat, el mensaje **no se envía** ni se dibuja.
- Tu navegador la manda **directo a `api.anthropic.com`** (header `Authorization`), solo al enviar un mensaje. Se crea un cliente nuevo por mensaje y no se guarda en la sesión, el historial, el registro ni los eventos. Si aparece en un error, se muestra redactada (`sk-ant-***`).
- **Compruébalo:** F12 → *Red*, envía un mensaje: la única petición con tu key es a `api.anthropic.com/v1/messages`. El código que corre se puede comparar con el repositorio (`npm run verify:deploy`); si el hosting publica el sourcemap, en *Fuentes* se ve además el TypeScript original.
- **Lo que no se puede garantizar:** que el código publicado sea siempre el del repositorio (se puede comprobar con `npm run verify:deploy`), ni lo que hagan las extensiones del navegador con permiso para leer páginas. Por eso conviene una key de corta duración y con límite de gasto. Ver [`docs/seguridad.md`](docs/seguridad.md).

**Cómo crear una key segura** ([Get your Claude API key](https://platform.claude.com/docs/en/get-api-key), [Developer API keys](https://platform.claude.com/docs/en/manage-claude/api-keys))

1. En [platform.claude.com/keys/api-keys](https://platform.claude.com/keys/api-keys), pulsa **Create key**.
2. **Expires:** 3 horas o 1 día. No se puede cambiar después.
3. **Linked account:** tú (personal key). **Scope:** un solo workspace, no *Organization*: la app no envía `anthropic-workspace-id`.
4. Recomendado: un workspace de pruebas con **Monthly spend limit** ([platform.claude.com/spending/spend-limits](https://platform.claude.com/spending/spend-limits)).
5. La Console muestra la key una sola vez: cópiala directo al panel.

**Cómo eliminarla al terminar**

1. Pulsa *Olvidar* en el panel.
2. En [platform.claude.com/keys/api-keys](https://platform.claude.com/keys/api-keys), **Disable** (reversible) o **Delete** (permanente). Si sospechas una filtración, *Delete* de inmediato.
