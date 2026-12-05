# CLAUDE.md

Guía de arquitectura para trabajar en AniTracker. Para uso general y features,
ver [README.md](README.md).

## Qué es

PWA de seguimiento de anime. React 19 + Vite 8, CSS modular. Firebase
(Auth + Firestore) opcional para sync. La navegación es por pestañas y la
pestaña activa vive en el **hash de la URL** (`#/vistas`), vía `router.ts` +
`useHashRoute` (ver «Rutas» más abajo).

El núcleo de lógica pura está en TypeScript (modo `strict`); el resto de la app
sigue en JavaScript y se migra de a poco (ver «TypeScript» más abajo).

## Comandos

- `npm run dev` — dev server (puerto 5173)
- `npm run build` — build a `dist/`
- `npm run test` — Vitest (jsdom). Un solo archivo: `npx vitest run src/test/utils.test.ts`
- `npm run typecheck` — `tsc --noEmit` sobre el núcleo en TypeScript
- `npm run lint` — ESLint (debe quedar limpio antes de cerrar un cambio)
- `npm run size` — presupuesto de tamaño del bundle (requiere `npm run build`)

CI (`.github/workflows/ci.yml`) corre lint, typecheck, tests, build y size en
cada push a `main` y en cada PR, con el Node de `.nvmrc`. Dependabot abre un PR
mensual agrupado con las actualizaciones menores.

## Arquitectura

`App.jsx` es el componente raíz y orquestador: declara todo el estado (UI +
persistido), llama a los hooks de dominio y compone vistas + modales. No hay
store global ni context; el estado vive en `App.jsx` y baja por props.

### Capas

- **`hooks/`** — lógica por dominio, cada hook con una responsabilidad:
  - `usePersistedState` — `useState` espejado en localStorage; devuelve además
    un `ref` para leer el valor más reciente dentro de `useCallback` (clave para
    los snapshots de *undo*).
  - `useAnimeActions` — TODAS las mutaciones (agregar/mover/marcar/borrar,
    listas personalizadas, import). Recibe setters y refs por parámetro.
    Una obra vive en **un solo lugar** (un día, Después o Vistas; las listas
    personalizadas van aparte): agregar algo que ya está guardado lo mueve con
    su progreso (`locate`/`resolveIncoming`), nunca lo duplica en ep. 0. Si lo
    guardado vino de otra fuente (otro id), se reconoce con `isSameWork` de
    `services/sameWork.js`, la misma regla con la que la búsqueda fusiona
    resultados, y se conserva el id de lo guardado.
  - `useAnimeData` — búsqueda (debounce + `AbortController`) e info de emisión
    (cache en localStorage con TTL). La emisión sale de AniList/MAL, Viki,
    TVMaze (fecha y hora exactas, de a tandas de 18 por su límite) y TMDB
    (solo fecha: `dateOnly`), cada una por su id de fuente vía `sourceKey`.
    TVMaze y TMDB numeran por temporada (`season` en la info): la tarjeta
    muestra "T38 · Ep. 2" (`trackingAiring` en `tracking.ts`). Los campos que
    dependen de la hora ("En 2h", "hoy", "¡Ya disponible!") se recalculan cada
    minuto con `refreshAiringInfo`; el fetch depende solo de `request.key`, así
    que editar la biblioteca no vuelve a consultar las fuentes. TVMaze, Viki y
    TMDB avisan fallas parciales con `onPartialFailure` y ese resultado no se
    cachea.
  - `useFirebase` — compositor de la auth y el sync; mantiene la API pública
    que consume `App.jsx`. La lógica está partida en dos hooks, cada uno con una
    responsabilidad:
    - `useCloudSync` — suscripción a Firestore, guardado y conflictos. Cada
      snapshot se resuelve con `syncMerge.ts`: fusión a tres vías por anime
      contra la *base* (huella de lo último sincronizado en este dispositivo),
      así un cambio hecho en un solo lado nunca se pierde y el reloj del
      dispositivo no decide. La base guarda también una huella **por campo**
      (`f|clave|campo`), así que dos dispositivos que tocaron campos distintos
      se fusionan solos; si tocaron el mismo campo, o hay un borrado contra una
      edición, la sincronización **se pausa** y el usuario elige (`SyncStatus` →
      `chooseSyncConflicts`, con checkpoint y export en `syncRecovery.js`; se
      guardan solo los 3 últimos checkpoints por cuenta para no llenar la
      cuota). Mover la misma obra a lugares distintos en dos dispositivos es un
      conflicto de tipo `placement`. Un documento con `syncProtocol` más nuevo
      tampoco se lee: la sync queda en `'update-required'`.
      El guardado pasa por `cloudSync.js`, que lee y fusiona **dentro de una
      transacción** y sella `syncProtocol`/`syncRevision` en cada escritura. Sin
      base (cuenta que nunca sincronizó acá, p. ej. datos de invitado) se
      fusiona todo. `cloudCodec.ts` comprime la biblioteca con gzip si supera
      ~900 KB (límite de 1 MiB por documento); al cerrar sesión se sube lo
      pendiente primero. `cloudLoaded` avisa cuándo llegó el primer snapshot de
      la sesión: hasta entonces una semana vacía puede ser solo que todavía no
      bajó (App muestra "Trayendo tu semana…" en vez de la bienvenida
      `WeekOnboarding`).
    - `useAuth` — estado y acciones de la sesión de Google (`loginWithGoogle`).
    `useFirebase` se queda con lo que necesita a los dos a la vez: el ciclo de
    vida de la sesión (`onAuthStateChanged` → suscribir/desuscribir la nube) y
    `logout` (sube lo pendiente antes de cortar sesión). `firebaseClient.js`
    aporta la config, la inicialización perezosa del SDK (con `runTransaction`),
    `authMessage` y `serializeData`.
  - `useDirectory` — catálogo navegable ("Directorio") con filtros de AniList
    (género, demografía, formato, estado, año, temporada, orden) y paginado
    acumulativo con "cargar más".
  - `useDragDrop`, `useBulkMode`, `useBulkActions`, `useDiscovery`,
    `useToast`, `useServiceWorkerUpdate`, `useHashRoute` (ver «Rutas»).
  - `useEpisodeAlerts` y `useAnilistSync` — ver «Avisos de episodio» y
    «Progreso a AniList» en Notas. Se montan desde `EpisodeAlertsBridge` y
    `AnilistSyncBridge` (componentes lazy sin UI) para que su código no entre
    en el chunk de entrada; se configuran en `SettingsModal` (menú → Ajustes).
- **`services/`** — una API por archivo (`jikanService`, `kitsuService`,
  `anilistService`, `tvmazeService`, `itunesService`, `tmdbService`,
  `vikiService`, `wikipediaBridge`). `searchAnime.js` las orquesta en paralelo
  (`Promise.allSettled`, 6 s máximo por fuente, `onProgress` con resultados
  parciales), deduplica entre fuentes por `malId` o título principal + año +
  formato (nunca dentro de una misma fuente ni por sinónimos; mergea
  streaming links / trailer del duplicado descartado), cachea consultas
  completas (TTL 10 min) y rankea por relevancia ignorando artículos
  (`searchText.ts`), con *fallback* a Wikipedia si no hay buen match: el
  título del artículo se usa para rankear, nunca se agrega a `altTitles`. `tmdbService`
  solo se activa con `VITE_TMDB_API_KEY` y expone además "dónde ver" por país
  (providers de JustWatch, cache localStorage 24 h) y trailers. `vikiService`
  (Rakuten Viki, dramas asiáticos) usa la API pública v4 sin key y completa
  cada resultado con su ficha (sinopsis en español, día de emisión → `airDay`,
  que `DayPickerModal` sugiere).
- **`components/`** — UI. `views/` = contenido de cada pestaña; `modals/` =
  diálogos.
- **`utils.ts`** — helpers puros y testeables (`clean`, `filterByLocalSearch`,
  `getFilteredWatched`, `buildBackup`, `parseBackup`…).
- **`schemas/anime.ts`** — normaliza la forma de un objeto "anime".
- **`types/anime.ts`** — tipos del dominio (`Anime`, `CustomList`, `Library`,
  `AiringInfo`, `Schedule`…): la fuente de verdad de la forma de un anime.
- **`router.ts`** — mapeo pestaña ↔ hash de la URL (ver «Rutas»).
- **`autoBackup.ts`** — copias automáticas de la biblioteca en IndexedDB
  (ver «Copias automáticas»); enganchado por `useAutoBackup`.
- **`errorReporter.ts`** — reporte de errores opt-in por `VITE_ERROR_REPORT_URL`
  (ver «Reporte de errores»).
- **`i18n/`** — `index.ts` es el motor (`t(key, fallback, params)` con
  interpolación `{name}`, plurales `{ one, other }` por `count`, registro de
  locales, detección del idioma y las etiquetas de datos: `dayLabel`,
  `typeLabel`, `genreLabel`…); `es.ts` es el diccionario base y `en.ts` el
  inglés, que se baja a demanda (ver «Idiomas» en Notas).

### Datos persistidos (localStorage)

| Clave | Contenido |
|-------|-----------|
| `animeSchedule` | objeto `{ [día]: anime[] }` |
| `watchedAnimes` | array de vistos |
| `watchLater` | array de pendientes |
| `anitracker-custom-lists` | listas personalizadas |
| `anitracker-theme-v2` | booleano de tema (dark = true) |
| `anitracker-locale` | idioma elegido a mano (`'es'` / `'en'`); ausente = el del navegador |
| `anitracker-episode-alerts` | booleano: avisos de episodio nuevo prendidos |
| `anitracker-anilist-auth` | sesión de AniList (`{ token, expiresAt, viewer }`) para enviar el progreso |
| `anitracker-anilist-pushed:<viewerId>\|<scope>` | firma de lo último enviado a AniList por anime (`ESTADO\|progreso\|nota`), **una por dueño** (cuenta de AniList + uid de Google, `''` invitado) |
| `anitracker-anilist-sent:<viewerId>` | lo que AniList confirmó, por cuenta: evita repetir un envío que ya hizo otra pestaña |
| `anitracker-anilist-ids` | cache id de MAL → id de AniList (máx. 2000) |
| `anitracker-anilist-kitsu-ids` | cache id de Kitsu → id de AniList (0 = sin equivalencia; máx. 2000) |
| `anitracker-anilist-sources:<dueño>` | qué fuentes cubría la huella de ese dueño cuando se tomó |
| `anitracker-directory-filters` | filtros elegidos en Directorio (sin el texto de búsqueda) |
| `anitracker-directory-view` | modo de vista de Directorio (`'grid'` / `'list'`) |
| `anitracker-season-cache` | copia de la temporada vigente (TTL 15 min, para abrir al instante) |
| `anitracker-directory-cache` | primera página del Directorio por filtros (TTL 30 min) |
| `anitracker-local-rev` | ISO de la última edición local (solo como *fallback* sin base de sync) |
| `anitracker-account-state` | biblioteca de la cuenta activa (dueño + datos + rev), leída al arrancar |
| `anitracker-account:<uid>` | biblioteca guardada de otra cuenta usada en este dispositivo |
| `anitracker-sync-base:<uid>` | huella `{ clave: hash }` de lo último sincronizado (base de la fusión) |

Los IDs de anime codifican la fuente: MAL `< 100000`, Kitsu `+100000`, AniList
sin MAL `300000 + id` si el id de AniList es `< 100000` y `800000000 + id` desde
ahí (antes caía en el rango de TVMaze), TVMaze `+400000`, iTunes
`10000000000 + id` (antes `+500000`, que chocaba con TMDB/Viki/AniList), TMDB
película `+600000000` / serie `+900000000`, Viki `+700000000`. La identidad real
va por `sourceKey` (`anilist:N`, `tvmaze:N`…), nunca por el rango.
`idMigration.ts` pasa al rango nuevo los AniList y los iTunes (por `sourceKey`
`itunes:N`) guardados con el id viejo al
leer localStorage, cuentas guardadas, snapshots de la nube y copias de
seguridad (determinista, idempotente; si queda la misma obra dos veces, gana
la de más progreso).

## Convenciones

- **CSS**: tokens de diseño en `src/styles/theme.css` (`--gradient-brand`,
  `--bg-surface`, `--text-primary`, `--radius-*`, etc.). Un archivo CSS por
  feature, importado desde `App.css`. **Usá los tokens existentes** — inventar
  nombres (`--gradient-primary`, `--card-bg`) falla en silencio (p. ej. texto con
  gradiente queda invisible).
- **Modales**: overlay `.modal-overlay` + panel con `.fade-in` y `.close-btn`;
  `role="dialog"` + `aria-modal` van en el panel, que recibe el ref de
  `useAccessibleDialog(onClose)`. El hook maneja Escape (solo el modal de
  arriba si hay varios), foco atrapado, fondo `inert` y scroll bloqueado. Ver
  `DayPickerModal` o `BackupModal` como referencia.
- **Strings de UI** vía `t()`: cada clave va en `i18n/es.ts` **y** en
  `i18n/en.ts` (el typecheck falla si falta en uno). Nada de texto suelto en
  JSX ni `t()` a nivel de módulo (se evaluaría antes de cargar el idioma).
  Logs/errores de consola quedan inline en inglés.
- **Undo**: las acciones destructivas toman un snapshot (vía refs) y lo pasan a
  `showToast(msg, undoFn)`. El snapshot cubre solo lo afectado
  (`captureEntry`/`restoreEntry` de `libraryEdits.ts`), nunca la biblioteca
  entera: así el deshacer no pisa ediciones ni cambios sincronizados mientras
  el toast está visible.
- **Async cancelable**: búsquedas y fetches usan `AbortController`; respetá el
  patrón al agregar llamadas de red.
- **Props estables**: las vistas y `AnimeCard` están en `React.memo`, y `App`
  se re-renderiza con cada tecla del buscador. No pases callbacks ni objetos
  creados inline: usá `useCallback`/`useMemo` (o handlers que lean refs, como
  `useDragDrop`). `AnimeCard` llama `onClick(e, anime, day)` para que un solo
  callback sirva a todas las tarjetas. `src/test/renderPerf.test.jsx` cuenta
  renders y falla si esto se rompe.

## TypeScript

Migración **incremental**: los módulos de lógica pura ya son `.ts` y se chequean
con `strict`; los `.js`/`.jsx` siguen sin chequear (`allowJs: true`,
`checkJs: false` en `tsconfig.json`).

Ya migrados: `constants`, `types/anime`, `schemas/anime`, `libraryEdits`,
`tracking`, `services/searchText`, `idMigration`, `syncMerge`,
`cloudCodec`, `router`, `autoBackup`, `errorReporter`, `i18n` y `utils`.

**Para convertir un archivo**: cambiale la extensión a `.ts` (o `.tsx`) y
arreglá lo que reporte `npm run typecheck`. Los imports son sin extensión y
Vite/Vitest resuelven `.ts` solos, así que no hay que tocar a quien lo consume.
El lint cubre `.ts`/`.tsx` con typescript-eslint.

Reglas de estilo al migrar:

- **Nada de `any` suelto.** Si un valor llega dinámico, usá `unknown` y angostalo
  con un type guard (ver `isPlainObject` en `utils.ts`).
- **El cast es el último recurso**, y va con un comentario que explique por qué
  es seguro (ver `migrateAnime` en `idMigration.ts` o `pipe` en `cloudCodec.ts`).
- **El dominio vive en `types/anime.ts`**: una entrada laxa es `AnimeLike`, una
  biblioteca sin validar es `LibraryInput`. Agregá campos ahí en vez de
  inventar tipos locales.

## Rutas

La pestaña activa **es la URL**: `router.ts` mapea pestaña ↔ hash y
`useHashRoute` mantiene el estado de React en sync.

| Pestaña | Hash |
|---------|------|
| Semana | `#/semana` |
| Después | `#/despues` |
| Vistas | `#/vistas` |
| Listas | `#/listas` |
| Temporada | `#/temporada` |
| Directorio | `#/directorio` |

- Se usa **hash** y no la History API a propósito: la app es estática, el hash
  no necesita rewrites del servidor ni toca el service worker, y se comporta
  igual en la PWA instalada. **No agregues rutas por path** sin resolver antes
  el fallback del servidor y el del service worker.
- Un hash vacío o desconocido cae en Semana, y `useHashRoute` lo
  **canonicaliza** con `replaceState` (sin entrada de historial) para que la
  barra de direcciones siempre tenga un enlace compartible.
- Los slugs son **estables**: cambiarlos rompe los enlaces ya compartidos.
- Cambiar de pestaña deja rastro en el historial, así el botón atrás funciona.
- La carga de datos va en un efecto sobre `activeTab` y no en el handler del
  clic, para que entrar por `#/directorio` también cargue el catálogo.
- Tests: `src/test/router.test.js` (mapeo y hook) y
  `src/test/deepLinks.test.jsx` (la app entera abierta en un hash). Los tests
  que renderizan `App` **deben resetear el hash** entre casos
  (`window.history.replaceState(null, '', '/')`), o la navegación de un test se
  filtra al siguiente.

## Tests

Vitest + Testing Library (jsdom), setup en `src/test/setup.js`. Al tocar
`utils.ts` o un componente, actualizá/añadí el test correspondiente en
`src/test/`. Apuntá a helpers puros para la lógica y a render+queries para UI.

## Notas

- **Rutas**: ver la sección «Rutas» más abajo; no hay estado `activeTab` suelto.
- **Copias automáticas**: `useAutoBackup` guarda una copia de la biblioteca en
  **IndexedDB** (`anitracker-backups`) como máximo una vez por día y por cuenta,
  conservando las últimas 3; se listan y restauran desde el modal de copia de
  seguridad. Va en IndexedDB y no en localStorage a propósito: ahí vive el dato
  vivo y comparten cuota, así que un respaldo grande podría dejar a la app sin
  poder guardar. Todo es best-effort (sin IndexedDB es un no-op) y **no**
  reemplaza a descargar una copia, que es lo único que sobrevive a un borrado de
  datos del sitio.
- **Avisos de episodio**: sin servidor de push. `buildEpisodeAlerts`
  (`episodeAlerts.ts`) arma la lista de próximas emisiones de la semana (no
  pausadas, de la temporada que se sigue, todavía no vistas) y `publishAlerts`
  la guarda en Cache Storage (`anitracker-alerts`, que el `activate` del
  service worker no borra). El service worker (`checkAlerts` en `sw.js`)
  muestra lo que ya salió y anota lo avisado: lo disparan el mensaje
  `CHECK_ALERTS` (timer del hook al llegar la hora, o al volver a la app) y
  `periodicsync` (solo PWA instalada en Chrome/Android). En iOS y el resto solo
  hay avisos con la app abierta. Al prender los avisos se publica con
  `baseline`: lo ya emitido se da por avisado.
- **Progreso a AniList**: apagado salvo que exista `VITE_ANILIST_CLIENT_ID`
  (cliente creado en anilist.co/settings/developer con la URL de la app como
  Redirect URL). Login por *implicit grant*: `beginAnilistLogin` deja una marca
  y `captureAnilistToken` (llamado en `main.jsx` antes de renderizar) solo
  acepta el token del hash si esa marca existe, y siempre lo saca de la URL.
  `desiredEntries` traduce la biblioteca a estado/progreso/nota de AniList
  (semana → CURRENT o PAUSED, Después → PLANNING, Vistas → COMPLETED o
  DROPPED; estrellas ×20 = `scoreRaw`). Al conectar se toma lo actual como
  base y **no se envía nada**; después solo van los cambios, de a uno cada
  ~2 s (límite de AniList), y nunca se borra nada allá. Se envía lo que tiene
  id de AniList o de MAL, y lo de Kitsu a través de sus equivalencias
  (`fetchKitsuMappings` en `kitsuService.js`, de a 20 por pedido, con cache en
  `anitracker-anilist-kitsu-ids`); TVMaze, TMDB, iTunes y Viki se saltean.
  Cuando una fuente pasa a poder enviarse, lo que ya estaba en la biblioteca se
  suma a la línea base una sola vez por dueño (`extendBaseline`,
  `anitracker-anilist-sources:<dueño>`) en vez de mandarse de golpe. La huella va **una por dueño**: con una sola
  compartida, dos contextos con distinto scope (otra pestaña, o la sesión de
  Google todavía sin resolver) se la pisaban, cada pasada retomaba la línea
  base y no se mandaba nunca nada. Las pasadas corren dentro de un Web Lock
  (`anitracker-anilist-sync`) para que dos pestañas no envíen a la vez. «Enviar toda
  mi biblioteca» (Ajustes, con confirmación) recorta la huella a lo que AniList
  ya confirmó (`fullSyncPushed`), así todo lo demás vuelve a quedar pendiente y
  un envío cortado se retoma solo; los ids de MAL se resuelven de a tandas de
  50 (`prefetchMediaIds`).
- **Enlace al episodio que toca**: la ficha (`AnimeDetailModal`) muestra «Ver
  episodio N en Crunchyroll» cuando AniList tiene el enlace oficial de ese
  episodio (`fetchStreamingEpisodes` → `parseStreamingEpisodes` en `utils.ts`,
  que saca el número del título "Episode N - …"). Cubre sobre todo series ya
  terminadas y casi nada de lo que está en emisión, así que es un extra: sin
  enlace no se muestra nada y queda el de la serie. No se ofrece con una
  temporada posterior elegida (AniList numera por entrada). Relaciones y
  enlaces salen de **un solo pedido** compartido (`fetchMediaDetail`): el
  `fetch` va sin `signal` y cada llamada respeta el suyo.
- **Reporte de errores**: apagado salvo que exista `VITE_ERROR_REPORT_URL`.
  Engancha `error`, `unhandledrejection` y el `ErrorBoundary` (un error de chunk
  viejo **no** se reporta: pasa en cada deploy y taparía los errores reales).
  Deduplica y corta a 10 reportes por sesión. Se implementó sin SDK para no
  sumar ~40 kB gzip por una función que puede estar apagada; si se quiere Sentry,
  el camino es cargar su SDK de forma diferida cuando haya DSN.
- **Idiomas**: `es` (base, siempre cargado) y `en` (chunk aparte: quien usa la
  app en español no lo baja). El idioma sale de `anitracker-locale` o, si no
  hay, del navegador (`detectLocale`); `main.jsx` espera `localeReady` antes
  del primer render. `t()` **no es reactivo**: cambiar de idioma es
  `setLocalePreference(id)` + recargar. Una clave que falta en el idioma activo
  sale en español (nunca la clave cruda).
  - **Lo guardado no se traduce**: los días (`daysOfWeek` son las claves del
    horario), `anime.type` (`'Película'`), los géneros de TMDB/Viki, la
    relación entre obras… siguen en español en localStorage y en la nube, y se
    traducen **al mostrarlos** con `dayLabel`, `typeLabel`, `genreLabel`,
    `relationLabel`, `linkLanguageLabel` (claves `<grupo>.<valor guardado>`).
    Nunca compares contra un texto traducido ni guardes uno.
  - Fechas con `localeTag()`, no con `'es-ES'` fijo. En inglés no se traduce la
    sinopsis (`autoTranslatesSynopsis`), TMDB se consulta en `en-US` y Viki
    prefiere título y sinopsis en inglés.
  - Los tests corren en español (`src/test/setup.js` lo fija);
    `src/test/i18n.test.js` compara claves, plurales y `{placeholders}` de
    `en.ts` contra `es.ts`, y `englishUi.test.jsx` renderiza la app en inglés.
  - Para sumar otro idioma: diccionario con el tipo de `en.ts`, una entrada en
    `loaders`, `LABELS` y `DATE_TAGS` de `i18n/index.ts`; las claves nuevas
    conviene escribirlas con `{placeholders}` y `{ one, other }` en vez de
    concatenar.
- Service worker hecho a mano en `public/sw.js`; la versión de cache se sube a
  mano (`CACHE_VERSION`). Las portadas van a `anitracker-images` (sin versión,
  sobrevive a los deploys, máx. 500): primero cache, pedidas con CORS para
  poder guardarlas. Nunca guardar respuestas opacas (~7 MB de cuota cada una
  en Chrome: el navegador podría borrar todos los datos del sitio). Tests en
  `src/test/serviceWorker.test.js` (ejecutan el archivo real con fakes).
  El build (`swPrecache` en `vite.config.js`) escribe en `dist/sw.js` la lista
  de chunks (`self.__PRECACHE_ASSETS`): se precachean al instalar para que las
  pestañas y modales lazy abran sin conexión, y al activar se borran los
  `/assets/*` viejos. En dev la lista queda vacía.
- **Íconos**: la fuente es `public/icon.svg` (tele + check de «visto» sobre el
  degradé de marca). `npm run icons` (`scripts/generate-icons.mjs`) genera desde
  ahí `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (a sangre, glifo
  al 86% para la zona segura), `apple-touch-icon.png` (a sangre) y
  `favicon.ico` (16/32/48; el de 16 va sin destello). Rasteriza con un Chrome
  instalado, sin dependencias nuevas. Al cambiarlos, subí `CACHE_VERSION` (están
  en `PRECACHE_URLS`) **y el `?v=N` de los íconos en `manifest.json`**: desde
  Chrome 144 la URL de un ícono se trata como inmutable, así que cambiar el
  archivo sin cambiar la URL no actualiza el ícono de las apps ya instaladas.
  Con la URL nueva, Chrome le ofrece al usuario «Revisar actualización de la
  app» en el menú ⋮ de la ventana.
- Firebase config admite override por env (`VITE_FIREBASE_*`, ver
  `.env.example`) con *fallback* al proyecto público compartido.
- TMDB es opcional: sin `VITE_TMDB_API_KEY` la fuente no aparece en la
  búsqueda ni se consultan providers.
- **Protocolo de sync** (`SYNC_PROTOCOL` en `cloudSync.js`): cada documento
  lleva `syncProtocol` y un `syncRevision` monotónico. Un documento con un
  protocolo **más nuevo** se rechaza en vez de degradarlo, y una revisión
  inválida o agotada aborta el guardado; subí `SYNC_PROTOCOL` solo si cambia la
  forma del documento de manera incompatible. Al leer, la base vieja (v28, sin
  huellas por campo) exige revisión antes de escribir: `src/test/fixtures/`
  guarda una copia congelada para probar esa compatibilidad.
- **Firebase fijado en `~12.14`**: desde 12.15 (Firestore 4.16) el chunk de
  Firebase suma ~60 kB gzip para las mismas funciones (Dependabot ignora sus versiones menores y mayores).
  Ya no hace falta comparar a mano: `npm run size` (y CI) falla si el chunk de
  Firebase se pasa del presupuesto de `scripts/check-bundle-size.mjs`.
  **Y subirlo tampoco arregla la auditoría**: incluso el último
  `@firebase/firestore` (4.18.0) sigue pidiendo `@grpc/grpc-js: ~1.9.0`, que es
  justo la versión vulnerable. Pasar a 13.x cuesta ~60 kB y no cierra el aviso.
- **`overrides` de `@grpc/grpc-js` (`^1.14.6`)**: está solo para que
  `npm audit` quede limpio. `@grpc/grpc-js` es el transporte gRPC del SDK de
  Firestore para **Node**: el bundle del navegador usa WebChannel y no incluye
  ese código (verificado: no aparece en `dist/assets`), y los dos avisos son de
  comportamiento de **servidor** gRPC (`getAuthContext` y mensajes de error de
  los handlers), que esta PWA nunca ejecuta. El override deja el bundle
  byte-idéntico; si en algún momento se agrega código Node que use Firestore,
  revisar esto antes.
- **No corras `npm audit fix --force`**: el "fix" que propone es instalar
  `firebase@9.14.0`, un downgrade de tres majors.
- **Chunks**: Vite 8 usa Rolldown; `vendor` (React) y `firebase` se definen
  en `build.rolldownOptions.output.codeSplitting.groups` (ya no existe
  `manualChunks` como objeto).
