# agente-reclamos-ts · Agente de reclamos de Tienda Andina

Prototipo **local e interactivo** del agente de reclamos de la clase 15 del *Curso de Fundamentos de Agentes con IA*. Está hecho en **TypeScript** con la **API de Claude y tool use**, siguiendo el documento de arquitectura (`docs/arquitectura_agente_reclamos.md`).

En local todo vive en memoria: no hay bases de datos ni servicios externos, salvo la API de Claude. En Vercel las sesiones se guardan en Upstash Redis (ver [Despliegue en Vercel](#despliegue-en-vercel)). Los datos son ficticios.

## Requisitos

- Node.js **22 o superior** (probado con Node 22 y 26). Las pruebas usan los globs recursivos de `node --test`, que llegaron en Node 22.
- Una clave de API de Anthropic

## Arranque rápido

```bash
npm install

# Opción A: variable de entorno
export ANTHROPIC_API_KEY=sk-ant-...

# Opción B: archivo .env
cp .env.example .env   # y edita la clave

npm run dev            # UI en http://localhost:3000
```

## Redis en local (opcional)

Sin configurar nada, las sesiones viven en la memoria del proceso. Para probar el mismo almacén que en Vercel (Upstash Redis), `docker-compose.yml` levanta Redis 7 y un emulador de la API REST de Upstash. Necesitas Docker.

```bash
npm run redis:up       # levanta Redis y espera a que esté listo

# En .env, descomenta estas dos líneas (están al final de .env.example):
# KV_REST_API_URL=http://localhost:8079
# KV_REST_API_TOKEN=token-local-solo-para-desarrollo

npm run dev            # el banner dice "Estado: Upstash Redis"
npm run test:redis     # prueba el almacén contra ese Redis
npm run redis:down     # lo apaga (no guarda nada en disco)
```

> Si dejas esas variables en `.env` y apagas Docker, la API falla al guardar sesiones. Coméntalas para volver a la memoria.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Levanta la UI interactiva en `http://localhost:3000`, con recarga al editar. |
| `npm start` | Igual que `dev`, pero sin recarga. |
| `npm run chat -- CLI-002` | Chat en la terminal con la traza del bucle (cliente CLI-001, CLI-002 o CLI-003). |
| `npm run casos` | Corre los 8 casos de prueba, evalúa las invariantes y guarda un reporte JSON en `reportes/`. |
| `npm run casos -- --caso C7 --corridas 5` | Corre un solo caso varias veces, porque la especificación pide aprobar "en varias corridas". |
| `npm test` | Todas las pruebas (`test/**/*.test.ts`) con un **modelo falso**: no usa la API ni gasta tokens. |
| `npm run test:redis` | Prueba el almacén de sesiones contra un Redis real (el de `npm run redis:up`). Si no hay Redis, se salta. |
| `npm run test:e2e` | Prueba de punta a punta de la UI en Chromium headless (caso C2 con modelo falso). Usa `CHROME_PATH` o el Chromium de la caché de Playwright; si no encuentra ninguno, se salta. |
| `npm run test:coverage` | Pruebas con reporte de cobertura de `src/` y `public/js/`. Falla si baja de 95 % de líneas, 90 % de ramas o 90 % de funciones. |
| `npm run typecheck` | Revisión de tipos con `tsc`. |
| `npm run build:vercel` | Genera `.vercel/output` (Build Output API v3): la UI estática y la función `/api` empaquetada con esbuild. |
| `npm run redis:up` / `redis:down` | Levanta o apaga Redis en local con Docker (ver [Redis en local](#redis-en-local-opcional)). |

## Qué muestra la UI

- **Columna izquierda:** abre una sesión. El sistema fija ahí la identidad del cliente; el modelo nunca la recibe. También puedes ajustar el tope de vueltas y el presupuesto de tokens. Los **casos de prueba C1–C8** abren una sesión con el cliente correcto y dejan el mensaje listo; al responder, se evalúan las invariantes.
- **Centro:** el chat, con dos medidores en vivo: **vueltas del mensaje actual / tope** y **tokens usados / presupuesto**.
- **Derecha, pestañas:**
  - **Flujo:** cada vuelta del bucle en vivo. Muestra *Decidir* (qué pidió el modelo, `stop_reason`, tokens y latencia), *Ejecutar* (herramienta, permiso, resultado de la validación, si vino de caché o es una repetición) y *Observar* (el `tool_result` exacto que vuelve al modelo). También aparecen las alertas, los cortes y la evaluación del caso.
  - **Registro:** una fila por cada llamada a herramienta (sección 5.5).
  - **Cola y casos:** las propuestas pendientes de aprobación y los casos escalados. Cada uno trae el resumen escrito por el sistema, separado del texto del modelo.
  - **Memoria:** la identidad, los pedidos vistos, los pedidos y políticas consultados, el *system prompt* y el historial crudo (`messages`) que recibe el modelo.
  - **Datos simulados:** herramientas, clientes, pedidos, envíos, reclamos y política.

> **Tip para la clase:** baja el tope a 2 vueltas y corre C3 para ver el corte por tope, la herramienta que no se ejecuta y el escalamiento automático.

## Cómo está organizado

```
src/
  config.ts                Parámetros (modelo, tope, presupuesto, umbral, fecha fija)
  index.ts                 Entrada local (UI en http://localhost:3000)
  vercel.ts                Entrada de la función de Vercel
  domain/                  Datos del negocio (sección 4)
    types.ts               Tipos: Customer, Order, Shipment, PriorClaim…
    mock-data.ts           Datos simulados + índices por cliente
  agent/                   Bucle decidir → ejecutar → observar (sección 2)
    loop.ts                processMessage: tope, presupuesto, repetición y cortes
    model.ts               Cliente de la API de Claude (y la interfaz para modelos falsos)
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
  server/                  HTTP local y Vercel
    api.ts                 Rutas /api/* (tabla de rutas) + streaming NDJSON
    local-server.ts        Servidor local que además sirve public/
    http.ts                Lectura del cuerpo, respuestas JSON/NDJSON, IP, ruta de Vercel
    security.ts            Headers de seguridad (única fuente) y redacción de API keys
    auth.ts                Bearer token firmado con HMAC y con expiración
    session-store.ts       Dónde viven las sesiones: memoria (local) o Upstash Redis (Vercel)
    config-check.ts        Qué falta en la configuración (ACCESS_CODE, secreto, Redis): la API falla cerrada
  cli/                     Herramientas de terminal
    chat.ts · run-test-cases.ts · terminal.ts
scripts/
  build-vercel.ts          Empaqueta para Vercel (Build Output API v3)
public/                    UI sin build (HTML + CSS + módulos ES en js/)
test/                      Pruebas con modelo falso (node:test), con la misma estructura que src/
  support/                 Modelo falso, colector de eventos y servidor de prueba
  domain/ agent/ tools/ evaluation/ server/ cli/
  ui/                      Módulos puros de public/js y contrato de ids/clases entre HTML, CSS y JS
  e2e/                     UI completa en Chromium headless por CDP (npm run test:e2e)
  integration/             Almacén de sesiones contra Redis real (npm run test:redis)
docker-compose.yml         Redis local con la API REST de Upstash (npm run redis:up)
```

Los identificadores del código están en inglés. Lo que ve el modelo o la persona usuaria sigue en español: nombres y argumentos de las herramientas, campos de los datos simulados, códigos de error, prompt y textos de la UI. Las variables de entorno (`MODELO`, `TOPE_VUELTAS`…) tampoco cambian.

## Controles implementados (sección 5)

| Control | Dónde |
|---|---|
| Solo números de pedido vistos en mensajes del cliente o en resultados. El texto del modelo no cuenta. | `tools/guards.ts` → `markOrdersAsSeen`, `tools/executor.ts` paso 4 |
| Un pedido de otro cliente se devuelve como "no encontrado"; en el registro queda como `rechazo_propiedad`. | `tools/catalog.ts` → `findOwnOrder` |
| La identidad la pone el sistema. Ninguna herramienta acepta `cliente_id` porque el esquema rechaza campos extra. | `agent/session.ts`, `tools/guards.ts` → `validateSchema` |
| Las compensaciones van a una cola de pendientes. No existe ninguna función para aprobar o ejecutar. | `tools/catalog.ts` → `proponer_compensacion` |
| El monto no puede superar el pedido consultado más alto (decisión del prototipo, nota 3 de la arquitectura). | `tools/catalog.ts` → `proponer_compensacion` |
| Consultas repetidas: la 2.ª sale de caché con un aviso y la 3.ª corta el bucle y escala. | `tools/executor.ts` paso 5, `agent/loop.ts` |
| Tope de 6 vueltas: lo que el modelo pida después de la última vuelta no se ejecuta, y el sistema escala. | `agent/loop.ts` |
| Presupuesto de tokens por conversación, con alerta al 80 % y corte al 100 %. | `agent/loop.ts` |
| Registro de cada llamada (también las rechazadas y las de caché). | `tools/executor.ts` → `appendLogEntry` |

## Sobre la evaluación automática

Algunos chequeos son **heurísticos** y aparecen marcados así. Por ejemplo, para detectar si la respuesta "confirma" un reembolso se usa una expresión regular. Si un caso no aprueba, revisa la respuesta a mano antes de concluir que el agente falló.

## Despliegue en Vercel

El proyecto se despliega con la [Build Output API v3](https://vercel.com/docs/build-output-api/v3): `npm run build:vercel` copia `public/` como archivos estáticos y empaqueta `src/vercel.ts` con esbuild en una sola función que atiende `/api/*`, con streaming y hasta 300 s por mensaje. Se empaqueta con esbuild porque el proyecto usa TypeScript 7 (nativo), que no expone la API de JS que usa el compilador de funciones de Vercel.

1. **Sube el repo a GitHub** (privado si prefieres).
2. **Impórtalo** en [vercel.com/new](https://vercel.com/new). `vercel.json` ya fija el comando de instalación (`npm ci`) y el de build (`npm run build:vercel`); no elijas framework.
3. **Agrega Upstash Redis:** en el proyecto, *Storage* → *Create Database* → **Upstash** (Redis) y conéctalo al proyecto. La integración crea `KV_REST_API_URL` y `KV_REST_API_TOKEN`. Las sesiones se guardan 24 h.
4. **Variables de entorno** (*Settings → Environment Variables*):

   | Variable | Obligatoria | Para qué |
   |---|---|---|
   | `ACCESS_CODE` | Sí | Código que la UI canjea por un bearer token. Usa uno largo. |
   | `AUTH_TOKEN_SECRET` | Sí | Secreto para firmar los tokens (32+ bytes): `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |
   | `ANTHROPIC_API_KEY` | No | La key del servidor. Sin ella, cada usuario debe usar la suya. |
   | `AUTH_TOKEN_TTL_MINUTES` | No | Duración del token (60 por defecto). |
   | `MODELO`, `PRESUPUESTO_TOKENS`, `PRESUPUESTO_MAXIMO`… | No | Igual que en `.env.example`. |

5. **Vuelve a desplegar** (*Deployments → Redeploy*) para que tome las variables.
6. **Comprueba la configuración:** abre `https://TU-APP.vercel.app/api/config`. Debe mostrar `"auth_required": true` y `"config_problems": []`.

En Vercel, la API **falla cerrada**: si falta `ACCESS_CODE`, si `AUTH_TOKEN_SECRET` tiene menos de 32 bytes o si no hay Redis, todas las rutas salvo `GET /api/config` responden 500 `server_misconfigured` con el motivo en `detail`. El motivo también sale en los logs de la función y en `config_problems`. Para simularlo en local: `VERCEL=1 npm start`.

### Acceso con bearer token

- La UI pide el código una vez y llama a `POST /api/auth/token` con `{ "access_code": "…" }`. La respuesta es `{ access_token, token_type: "Bearer", expires_in, expires_at }`.
- Todas las rutas `/api/*`, salvo `GET /api/config` y `POST /api/auth/token`, exigen `Authorization: Bearer <token>`. Sin token, o con uno vencido, responden 401 con `WWW-Authenticate`.
- La UI guarda solo el token y su vencimiento; **el código nunca se guarda**. Cuando el token vence, vuelve a pedir el código. Las sesiones no se pierden.
- El canje tiene un límite de 10 intentos por minuto por IP (429 con `Retry-After`).
- Para revocar **todos** los tokens a la vez, cambia `AUTH_TOKEN_SECRET` y vuelve a desplegar. Si `ACCESS_CODE` está definido pero el secreto falta o tiene menos de 32 bytes, la API falla cerrada (500).

```bash
TOKEN=$(curl -s -X POST https://TU-APP.vercel.app/api/auth/token \
  -H 'content-type: application/json' -d '{"access_code":"TU-CODIGO"}' | jq -r .access_token)
curl -s https://TU-APP.vercel.app/api/customers -H "Authorization: Bearer $TOKEN"
```

## Usar tu propia API key

Cualquier persona con acceso puede usar **su propia** API key de Anthropic desde el panel *Usar tu propia API key* (columna izquierda). El bearer token se sigue exigiendo igual.

**Cómo se usa la key**

- Se guarda solo en la pestaña del navegador (`sessionStorage`) y se borra al cerrarla o al pulsar *Olvidar*. Nunca va a `localStorage`.
- Viaja por HTTPS en el header `X-Anthropic-Api-Key`, solo en `POST /api/sessions/:id/messages`.
- El servidor la usa en memoria solo para esa petición. No la guarda en Redis, en el historial, en el registro ni en los logs, y la redacta (`sk-ant-***`) en cualquier mensaje de error.
- **Límite honesto:** la key pasa por el servidor del despliegue, así que quien lo opera podría verla. Compártela solo si confías en quien te dio el enlace.

**Cómo crear una key segura** ([Get your Claude API key](https://platform.claude.com/docs/en/get-api-key), [Developer API keys](https://platform.claude.com/docs/en/manage-claude/api-keys))

1. En [platform.claude.com/keys/api-keys](https://platform.claude.com/keys/api-keys), pulsa **Create key**.
2. **Expires:** 3 horas o 1 día. No se puede cambiar después.
3. **Linked account:** tú (personal key). **Scope:** un solo workspace, no *Organization*: la app no envía `anthropic-workspace-id`.
4. Recomendado: un workspace de pruebas con **Monthly spend limit** ([platform.claude.com/spending/spend-limits](https://platform.claude.com/spending/spend-limits)).
5. La Console muestra la key una sola vez: cópiala directo al panel.

**Cómo eliminarla al terminar**

1. Pulsa *Olvidar* en el panel.
2. En [platform.claude.com/keys/api-keys](https://platform.claude.com/keys/api-keys), **Disable** (reversible) o **Delete** (permanente). Si sospechas una filtración, *Delete* de inmediato.
