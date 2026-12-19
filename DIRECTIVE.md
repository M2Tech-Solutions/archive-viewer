# DIRECTIVE.md — archive-viewer v0.4.1

## 1. Goal & User Story

The user wants a dashboard UI to open compressed archives sitting in their
workspace: see what is inside (.zip, .tar, .tar.gz and other compressed
folders), browse the file tree, preview files, and pull the contents out
safely.

User story: "I open the Archives tab, pick an archive from the list, browse
its contents like a file explorer, click a file to preview it, and extract
what I need into a new folder in my workspace when I want it on disk."

**This revision (v0.3.0)** makes Archives the discoverable `.zip` reader of
the dashboard: the user reported that other apps "cannot find the .zip
reader" even though the plugin is installed — because the plugin never
declared itself as an Open-with/Send-to destination. v0.3.0 registers the
existing `archives` tab for archive extensions (`dashboard.commands` +
`dashboard.fileHandlers`, modes `open` and `send`) and receives files shared
by other apps (for example File Manager's "Share a copy") through
`openbot.onInput` resource copies: the shared archive is parsed, saved into a
visible "Archives partagées" folder of the workspace, and opened in the
normal browsing UI.

**This revision (v0.4.0)** makes Archives a proper receiver of the new
documented `openbot.apps` hand-off API (plugin-creator `apps-handoff.md`):
another app (File Manager) can open a workspace archive directly in this
tab via `openbot.apps.open({ app, params: { file: "filepath:<abs>" } })` or
embed this app inline (`apps.render`) — no share round-trip, no copy. The
client reads `openbot.context.params` at boot, subscribes to
`openbot.apps.onOpen` for live zero-reload hand-offs, converts the
host-verified absolute path into a workspace-relative path (using the root
already returned by `GET /api/archives`) and opens the normal detail view.
Embedded mode gets compact chrome (`body[data-embedded]` hides the top
bar). The manifest needs no new surface: the existing `fileHandlers`
already merge into the host's extension registry. The v0.3.0 share
reception stays as the copy-based fallback.

**This revision (v0.4.1)** fixes the desktop overflow the user reported:
the detail pane's content (file tree) bled past the pane's card edge at the
bottom. Root cause: `#detail-body` / `#detail-content` were plain blocks, so
`.tree`'s `flex: 1` / `overflow-y: auto` never engaged and the pane's
`max-height` was ignored (no clipping → visible bleed, double scroll).
Fix (desktop widths only, ≥ 701px): the flex chain gets explicit
`min-height: 0` + column flex on `#detail-body`/`#detail-content`, so the
tree shrinks and scrolls INSIDE the pane; the page no longer scrolls behind
it. Mobile (≤ 700px) keeps the page-scroll behavior unchanged, and embedded
mode inherits the same containment within its own frame height.

## 2. Clarified Decisions & Scope

Confirmed understanding (request was clear; no extra round needed):

- Read + display archive contents in a dashboard UI (the core ask).
- Archives live in the workspace folder (default `/home/agent/workspace`,
  configurable via the `workspace` setting). No upload flow in v1 — the user
  drops archives into the workspace or asks the agent to download them.
- Extraction is included as a safe convenience (extract ALL entries into a NEW
  folder; refuses to overwrite; no partial selection in v1).
- Bilingual UI (en/fr) following the dashboard language; guided tour included
  (no opt-out requested).

**v0.3.0 decisions (user reported the missing `.zip` reader; fix is clear):**

- Register the app for archive extensions via `dashboard.fileHandlers`
  (mode `open` for the host's Open-with surfaces, mode `send` so the app
  appears as a "share a copy" destination) with ONE command
  `open-archive` ("Ouvrir dans Archives") targeting the existing
  `archives` tab. The host extension format allows one dot only, so the
  registry carries the single-dot supported kinds (9):
  `.zip .tar .tgz .gz .br .tbz2 .tbz .txz .tzst`. The client-side receive
  list stays wider — every supported kind, including the double-dot
  `.tar.gz`/`.tar.bz2`/`.tar.xz`/`.tar.zst` — so a share that reaches the
  app is still opened correctly. Unsupported kinds (`.7z`, `.rar`,
  single-file `.bz2`/`.xz`/`.zst`) stay unregistered.
- Incoming shared copies arrive as `openbot.onInput` `kind: "resource"`
  inputs (name, mime, bytes ≤ 25 MiB, 60 s expiry) and are handled once,
  immediately: extension validated first (unsupported → clear toast, no
  upload), then `POST api/shared`.
- `POST /api/shared` (owner-only like every route): sanitizes the name to a
  basename (control chars stripped, leading dots removed, ≤ 150 chars),
  checks the workspace exists, caps the body at the existing 512 MB
  archive cap, saves into `Archives partagées/` under the workspace with
  collision-safe names (`name (2).zip`, …), parses the archive right after
  saving (existing `readListing` — system-tar kinds read from disk, the
  others from the in-memory bytes) and deletes the file again on parse
  failure. Returns `{path, name, size}`; the client then opens that path
  with the EXISTING inspect/preview/extract routes — no new plumbing.
- Saving shared copies to the workspace is explicit and visible (toast
  names the folder); nothing is written anywhere else, and a failed parse
  leaves no file behind.

**v0.4.0 decisions (receiver for the documented `openbot.apps` API; the
integration target is clear):**

- Manifest unchanged except the version: `dashboard.fileHandlers` already
  merge into the host extension registry, so `apps.list`/`apps.open`
  discover the `archives` tab for the registered extensions as-is.
- Client-only hand-off support: `openbot.context.params.file`
  (`"filepath:<absolute path>"`, host-verified before delivery) is read at
  boot; `openbot.apps.onOpen` delivers later hand-offs live with no reload.
  Both paths funnel into one `openFromParams` helper.
- Path handling stays strictly workspace-confined: the absolute path is
  converted to a workspace-relative one using the `root` that
  `GET /api/archives` already returns; a path outside the workspace shows
  the existing "path is not allowed" toast and never navigates. No server
  route changes (the server keeps resolving relative paths only).
- Re-hand-off guard: if the delivered path resolves to the archive already
  selected, nothing refetches; every delivery renders at most one
  `selectArchive`. The handler never calls `apps.*` back (no loops).
- Embedded mode (`openbot.context.embedded === true`, inline render from
  another app): `body[data-embedded]` hides the top bar through a few new
  theme-token CSS rules; nothing else changes. No `openbot.db` usage exists
  in this app, so embedded restrictions cannot bite.
- Version `0.4.0`; `minApiVersion` stays `1.1.0`.

Out of scope (v1):

- Uploading archives through the page (drop into workspace instead).
- Creating or modifying archives (view + extract only).
- Selected-entries extraction (extract-all only).
- `.7z`, `.rar`, single-file `.bz2`/`.xz`/`.zst`: listed and clearly marked
  "not supported in this version" (no pure-JS decoder; they also show a hint
  to ask the assistant in chat to extract them).
- Host-level viewer-default overrides for archive extensions (the assistant
  may set those with `ob-plugin overrides` after install; not plugin code).

## 3. Chosen Shape & Surfaces

Shape: **app page** (rung 5). The user must act (pick, browse, preview,
extract) — a declarative card page cannot do interactive browsing; no agent
tool/skill is needed (the agent already has shell access). One `kind: "app"`
dashboard tab, one page server, zero external npm dependencies (node:zlib +
node:fs child process for system tar fallback cover the formats).

Manifest surfaces:

- `dashboard.pages`: `{entry: "server.ts", ui: "server/index.html"}` (lazy —
  no alwaysOn; boot is instant).
- `dashboard.tabs`: one app tab `archives`, icon `archive`, title "Archives".
- `dashboard.commands` (v0.3.0): one command `open-archive`
  ("Ouvrir dans Archives") targeting the `archives` tab.
- `dashboard.fileHandlers` (v0.3.0): the same 9 single-dot archive
  extensions twice —
  `mode: "open"` (host Open-with destinations) and `mode: "send"`
  (share-a-copy destinations) — both bound to `open-archive`.
- `dashboard.tours`: `archives-tour` from `tour.json`, trigger `first-open`.
- `configs[]`: `workspace` (string, default `/home/agent/workspace`) — the
  folder the plugin scans for archives.
- `dashboard.commands` + `dashboard.fileHandlers`: one command
  `open-archive` (tab `archives`) referenced by TWO handlers over the 9
  single-segment extensions the platform accepts (.zip, .tar, .tgz, .gz,
  .br, .tbz2, .tbz, .txz, .tzst — compound names like .tar.gz are invalid
  handler extensions) — mode `open` (preview) and mode `send` (share-copy)
  — so file-manager apps offer Archives for both gestures. ONE
  `openbot.onInput` subscription (registered first in the app, resource
  copies expire after 60 s) receives every hand-off: the app validates the
  copy (kind/name/ArrayBuffer-or-Uint8Array bytes), then `POST /api/shared`
  saves it and the UI opens the saved copy through the normal path routes
  (browse + preview, extraction writes into the workspace). No other input
  listener is registered — one gesture, one flow.
- `setup`: one idempotent root command
  (`DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends
  bzip2 xz-utils zstd`) so the system-tar fallback (.tar.bz2/.tar.xz/.tar.zst)
  has its codec binaries; `setup.uninstall` is empty (leaving the codec
  packages installed is safer than removing packages other tools may use).
- `permissions`: none (no vault, no notifications, no public routes, no db).
- No skills[], no tools[], no cron[], no personas[], no mentions.

## 4. Architecture, Navigation Map & File Plan

Files (repo `~/plugins-create/archive-viewer/`):

| File | Role |
| --- | --- |
| `server/server.ts` | `definePluginServer` + all server logic in one file (the installer flattens `files[]`, so the page server stays single-file): archive-kind detection, in-memory ustar/gnu-tar + zip central-directory readers, gunzip/brotli helpers, bounded workspace scan, safe extraction (zip-slip guards, per-member caps, symlink scrub, system-tar fallback for tar.bz2/xz/zst), route wiring, hermetic `selfTest` |
| `server/index.html` | app skeleton with all UI states + `data-ob-tour` targets |
| `server/app.ts` | client logic: list/detail/preview/extract, bilingual strings, theme + tour offer hook |
| `server/styles.css` | theme-convention styles (variables, dark mode, mobile) |
| `tour.json` | bilingual guided tour (files[], exec false) |
| `smoke.test.ts` | manifest/files checks + zero-port harness server checks + parser/security/tour unit tests |
| `open-bot.plugin.json` | manifest |
| `README.md`, `CONFIG.md` | person-facing docs (placeholders only) |
| `tsconfig.json` | repo root, NOT in files[] |

Routes (all default `auth: "owner"`, no public routes):

- `GET /api/archives` — scan the configured workspace, return archive list.
- `GET /api/inspect?path=` — list entries of one archive (flat list; the UI
  builds the tree). Extension check runs BEFORE any file access.
- `GET /api/entry?path=&entry=` — text preview (≤ 128 KB, `truncated` flag) or
  binary notice.
- `GET /api/raw?path=&entry=` — image bytes (≤ 8 MB) with mime for `<img>`.
- `POST /api/extract` — `{path, dest}`; dest resolves under the workspace,
  must not exist; returns `{destDir, files, dirs, skipped[], bytes}`.
- `POST /api/shared?name=` (v0.3.0) — raw bytes of an archive shared by
  another app; sanitizes the name, validates the extension, saves under
  `Archives partagées/` with collision-safe naming, parses right after
  saving (deletes the file on failure) and returns `{path, name, size}`.

Security boundaries:

- Every user path is resolved and must stay inside the configured workspace
  root (`resolveSafe`: rejects `..`, absolute, empty, backslash tricks).
- Entry names from archives are sanitized at list time (`isUnsafe` flag:
  `..`, absolute, drive letters); unsafe entries are never extracted and never
  previewed.
- Decompression caps: archive file ≤ 512 MB to inspect (enforced for every
  kind, including the system-tar fallback); per-member decompress cap 512 MB
  for extraction (`maxOutputLength`); previews decompress at most 4 MB and
  decode only the first 128 KB as text with a `truncated` flag (oversize zip
  members return a `too-large` preview type instead of an error).
- Listing payloads are capped: /api/inspect returns at most 5000 entries with
  an `entriesTruncated` flag; the workspace scan caps at 500 archives.
- System-tar fallback spawns `tar` with a FIXED argv (no shell, no user
  strings except the validated absolute paths), 120 s timeout; archives
  containing link members are refused outright (tar -tvf pre-list check,
  code `tar_links`); after extraction, dest is walked with `lstatSync` and
  any symlink is removed + reported (skip report capped at 50 rows with a
  `skippedTruncated` flag).
- `selfTest` is hermetic: only auth (401) and input-validation (400/403)
  checks that run before any filesystem access; no db, no network, no spawn.

Navigation map: single-route app (`/`). All view switching is client-side
state: list view ⇄ detail view (mobile: detail replaces list, back button;
desktop: two-pane). Preview opens as an overlay over the detail pane; extract
confirm is a small in-page dialog (no `window.confirm` — opaque frame).
No root-absolute paths in JS; every fetch is relative (`api/...`).

## 5. User Experience, Responsiveness & States

- Copy: short, friendly, bilingual (`{en, fr}` dicts in `app.ts`); language
  from `?lang=` (falls back to en; dashboard injects it).
- States: loading (status line over an emptied list), empty workspace ("no archives found" +
  hint), list error (friendly message + Retry button, no auto-retry loop),
  detail loading, unsupported kind (clear bilingual message + chat hint),
  preview truncated note, extract confirm dialog, extract success summary,
  extract failure inline error.
- Theme: dashboard convention (variables, `prefers-color-scheme` fallback +
  `:root[data-ob-theme]` mapping, `openbot.theme.onChange`), no page toggle.
- Layout: desktop two-pane (320px sidebar + detail, `flex-wrap`/`min-width: 0`);
  ≤ 700px: single column, detail view swaps in with a visible back button.
  Long file names wrap/break; wide tables scroll INSIDE their container only.
  Zero horizontal overflow at desktop, ~400px split-pane, and 390x844 mobile.
- Loop guards: every fetch checks `res.ok`; errors render a manual Retry
  button; no `setInterval`, no polling, no `location.reload()`, no
  unconditional re-navigation in `openbot.*` listeners.
- Shared-archive arrival (v0.3.0): `openbot.onInput` is registered once at
  init, feature-checked (`window.openbot?.onInput`), and handles only
  `kind: "resource"` inputs with a usable name + bytes. Wrong extension →
  unsupported toast, nothing uploaded; save failure → error toast; success
  → "saved to Archives partagées" toast, list refresh, and the archive
  opens in the detail view. No re-registration, no retry loop (a missed
  60 s delivery window simply expires — the sender can share again).
- App hand-off arrival (v0.4.0): a `file` param (boot or `apps.onOpen`)
  converts to a workspace-relative path and opens in the detail view;
  outside-workspace or non-archive paths show a clear toast and never
  navigate; re-delivery of the already-selected archive is a no-op. In
  embedded mode the top bar is hidden and the detail pane carries the
  preview, so the app reads as a compact viewer inside its host.

## 6. Guided Tour Plan (REQUIRED for kind: "app")

- `tour.json` in `files[]` (`exec: false`), manifest
  `dashboard.tours: [{id: "archives-tour", title: "English · Français",
  source: "tour.json", trigger: "first-open"}]`.
- Every step targets a control that is ALWAYS present in the DOM (title,
  search, refresh, archive list, help) so the tour works on an empty
  workspace too — no `simulate()` demo data needed (detail-pane controls
  appear only after a selection and are explained descriptively instead).
- Steps (page `app:archives`, bilingual titles/descriptions, one action each):
  1. `welcome` → `archives.title` — what the tab does (observe).
  2. `search` → `archives.search` — filter the list (observe).
  3. `open` → `archives.list` — click an archive to browse it (click; the
     description also explains in-archive previews and "Extract all").
  4. `refresh` → `archives.refresh` — rescan the workspace (observe).
  5. `help` → `archives.help` — replay the tour from this button (observe,
     final step).
- No `.register()`/`advance: "event"` steps (no live write in the tour).
- v0.3.0: tour unchanged — no new `data-ob-tour` attributes (the shared-
  archive flow reuses the existing list/detail controls), so the validated
  five-step tour and `tourTargets` stay exactly as shipped.

## 7. Verification & Live Landing Plan

Unit/hermetic tests (`smoke.test.ts`, sandboxed):

- Manifest well-formed + every `files[]` source exists (scaffold check).
- Server: `verifyPluginServer` — 401 without auth on `/api/archives`,
  400/403 on invalid/escaping paths BEFORE any FS access, 404 unknown route.
- tar reader: synthetic tar buffer (file, dir, long name via `L`, pax `x`
  path), sizes/types asserted.
- zip reader: synthetic zip built with `zlib.deflateRawSync` (deflate + stored
  members), list + member read asserted.
- gunzip flow: `gzipSync(tar)` → parse.
- `resolveSafe`: accepts workspace-relative, rejects `../`, absolute, empty.
- v0.3.0: manifest declares the `open-archive` command (tab `archives`) and
  both fileHandlers (open + send) with exactly the 9 single-dot supported
  extensions (.zip .tar .tgz .gz .br .tbz2 .tbz .txz .tzst — asserted as an
  exact set in smoke.test.ts); harness checks for `POST /api/shared` — auth 401/403 first,
  basename
  sanitization (`sub/../../evil.zip` → `evil.zip` under `Archives
  partagées/`), unsupported extension rejected with no file written,
  corrupt archive deleted again, same-name share lands as `name (2).zip`,
  and the saved path works through `GET /api/archives` + `/api/inspect`;
  app.ts registers `onInput` feature-checked, validates the extension
  before uploading, and posts to `api/shared` with relative paths.
- Extraction: tmp-dir extract of synthetic zip with a `../evil` member →
  skipped + files written correctly.
- tour.json: id/version ≥ 1/bilingual `{en, fr}` on title + every step
  title/description, page `app:archives`, unique step ids, and every tour
  target present as `data-ob-tour` in the UI sources.
- v0.4.0: client hand-off — `openbot.context.params` + `apps.onOpen`
  feature-checked and registered once; one `openFromParams` funnel with the
  `already selected` guard; workspace containment via the `root` from
  `api/archives` (outside → refused, no navigation); `data-embedded` CSS
  hides the top bar; smoke tests assert the source wiring and the guard.

Live gates (after council approval): `ob-plugin compat-test`, `ob-plugin
test`, `ob-plugin validate`, `ob-plugin doctor`, then `ob-plugin dev` under
`ob-process` with browser checks: clean landing + settle (zero request loops,
zero console errors), every control clicked with real view transitions,
desktop + mobile + split-pane zero-overflow captures in light/dark, and all
`data-ob-tour` targets present in the rendered DOM. Then local install +
stress-test (empty workspace, deep nesting, unsafe-entry zip, big gz bomb
cap, tar.bz2 via system tar, missing workspace dir).

## 8. Privacy & Safety Constraints

- Local-only: the server reads/writes only under the configured workspace and
  never calls the network. No secrets, no vault, no PII — placeholders only in
  every shipped file (README/CONFIG examples use fictional names).
- The workspace default (`/home/agent/workspace`) is a generic desktop path,
  not personal data.
- Tests use throwaway temp dirs; no writes outside workspace + tmp in prod
  code paths.
- v0.3.0: shared copies arrive only through the owner-authenticated route
  and land in the user's own workspace folder — no new network calls, no
  secrets, no PII in any shipped file (docs use placeholders).
