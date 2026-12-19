// Archive Viewer — browser app. Relative fetches only ("api/…", never
// "/api/…"): the dashboard proxies this page under /api/pages/<pluginId>/.
// No polling, no reload loops — every error renders a manual Retry.

declare global {
  interface Window {
    openbot?: {
      tours?: { offer?: (id: string) => void }
      onInput?: (listener: (input: unknown) => void) => () => void
      context?: {
        embedded?: boolean
        params?: Record<string, unknown> | null
      }
      apps?: {
        onOpen?: (
          listener: (ev: { params?: Record<string, unknown> | null }) => void,
        ) => () => void
      }
      theme?: {
        onChange?: (listener: (t: {
          mode?: string
          tokens?: Record<string, string>
        }) => void) => () => void
      }
    }
  }
}

type Lang = "en" | "fr"
const lang: Lang = new URLSearchParams(location.search).get("lang") === "fr" ? "fr" : "en"

type Dict = { en: string; fr: string }
const STR: Record<string, Dict> = {
  title: { en: "Archives", fr: "Archives" },
  subtitle: {
    en: "Compressed archives in your workspace",
    fr: "Archives compressées de votre espace de travail",
  },
  filterPh: { en: "Filter by name…", fr: "Filtrer par nom…" },
  refresh: { en: "Refresh", fr: "Actualiser" },
  help: { en: "Help", fr: "Aide" },
  loading: { en: "Scanning the workspace…", fr: "Analyse de l'espace de travail…" },
  empty: { en: "No archives found.", fr: "Aucune archive trouvée." },
  emptyHint: {
    en: "Drop a .zip or .tar file into the workspace and click Refresh.",
    fr: "Déposez un fichier .zip ou .tar dans l'espace de travail, puis cliquez Actualiser.",
  },
  listError: { en: "Could not read the workspace.", fr: "Impossible de lire l'espace de travail." },
  retry: { en: "Retry", fr: "Réessayer" },
  truncatedList: {
    en: "List limited to the first 500 archives found.",
    fr: "Liste limitée aux 500 premières archives trouvées.",
  },
  entriesTruncated: {
    en: "Showing the first 5000 entries only.",
    fr: "Seules les 5000 premières entrées sont affichées.",
  },
  back: { en: "← Back", fr: "← Retour" },
  placeholder: {
    en: "Select an archive on the left to browse its contents.",
    fr: "Sélectionnez une archive à gauche pour parcourir son contenu.",
  },
  detailLoading: { en: "Reading the archive…", fr: "Lecture de l'archive…" },
  summaryFiles: { en: "{n} files", fr: "{n} fichiers" },
  summaryDirs: { en: "{n} folders", fr: "{n} dossiers" },
  summaryUnsafe: { en: "{n} unsafe entries", fr: "{n} entrées à risque" },
  summarySystemTar: {
    en: "sizes unknown for this format",
    fr: "tailles inconnues pour ce format",
  },
  extractTo: { en: "Extract into a new folder", fr: "Extraire dans un nouveau dossier" },
  extractAll: { en: "Extract all", fr: "Tout extraire" },
  extractConfirmTitle: { en: "Extract this archive?", fr: "Extraire cette archive ?" },
  extractConfirm: {
    en: 'Extract {n} entries into "{dest}" in your workspace. A new folder is created — nothing is overwritten.',
    fr: 'Extraire {n} entrées vers « {dest} » dans votre espace de travail. Un nouveau dossier est créé — rien n\'est écrasé.',
  },
  cancel: { en: "Cancel", fr: "Annuler" },
  extracting: { en: "Extracting…", fr: "Extraction…" },
  extractDone: {
    en: "Extracted {f} files and {d} folders ({b}).",
    fr: "{f} fichiers et {d} dossiers extraits ({b}).",
  },
  skippedTitle: { en: "Skipped entries:", fr: "Entrées ignorées :" },
  destNeeded: {
    en: "Enter a destination folder name first.",
    fr: "Indiquez d'abord un nom de dossier de destination.",
  },
  entryFilterPh: { en: "Filter entries…", fr: "Filtrer les entrées…" },
  noMatch: { en: "No entry matches.", fr: "Aucune entrée correspondante." },
  previewLoading: { en: "Loading…", fr: "Chargement…" },
  previewTruncated: {
    en: "Preview truncated — extract the archive to see the whole file.",
    fr: "Aperçu tronqué — extrayez l'archive pour voir tout le fichier.",
  },
  binaryFile: {
    en: "Binary file — extract the archive to view it.",
    fr: "Fichier binaire — extrayez l'archive pour le consulter.",
  },
  tooBigPreview: {
    en: "File too large to preview here — extract the archive to view it.",
    fr: "Fichier trop volumineux pour un aperçu ici — extrayez l'archive pour le consulter.",
  },
  flagUnsafe: { en: "unsafe path — skipped on extraction", fr: "chemin risqué — ignoré à l'extraction" },
  flagLink: { en: "link — skipped on extraction", fr: "lien — ignoré à l'extraction" },
  flagEncrypted: { en: "encrypted — skipped on extraction", fr: "chiffré — ignoré à l'extraction" },
  close: { en: "Close", fr: "Fermer" },
  errTarLinks: {
    en: "This archive contains links; extraction was refused for safety.",
    fr: "Cette archive contient des liens ; l'extraction a été refusée par sécurité.",
  },
  imageError: { en: "Could not load this image.", fr: "Impossible de charger cette image." },
  tourUnavailable: {
    en: "The guided tour is not available here.",
    fr: "La visite guidée n'est pas disponible ici.",
  },
  errWorkspace: {
    en: "The workspace folder does not exist — check the plugin settings.",
    fr: "Le dossier de travail n'existe pas — vérifiez les réglages du plugin.",
  },
  errUnsupported: {
    en: "This format is not supported in this version (.7z, .rar, .bz2…). Ask the assistant in a conversation to extract it.",
    fr: "Ce format n'est pas pris en charge dans cette version (.7z, .rar, .bz2…). Demandez à l'assistant dans une conversation pour l'extraire.",
  },
  errDestExists: {
    en: "That destination folder already exists — pick another name.",
    fr: "Le dossier de destination existe déjà — choisissez un autre nom.",
  },
  errTooLarge: {
    en: "This is too large to handle here.",
    fr: "C'est trop volumineux pour être traité ici.",
  },
  errNoPreview: {
    en: "Preview is not available for this format — extract it instead.",
    fr: "L'aperçu n'est pas disponible pour ce format — extrayez-le plutôt.",
  },
  errNotFound: { en: "Not found.", fr: "Introuvable." },
  errEscape: { en: "This path is not allowed.", fr: "Ce chemin n'est pas autorisé." },
  errNetwork: {
    en: "Cannot reach the plugin server.",
    fr: "Impossible de joindre le serveur du plugin.",
  },
  errTar: {
    en: "The system extraction tool failed or is missing.",
    fr: "L'outil d'extraction système a échoué ou est absent.",
  },
  errArchive: { en: "The archive looks corrupted.", fr: "L'archive semble corrompue." },
  errGeneric: { en: "Something went wrong.", fr: "Une erreur est survenue." },
  sharedReceiving: {
    en: "Receiving the shared archive…",
    fr: "Réception de l'archive partagée…",
  },
  sharedSaved: {
    en: "Shared archive saved to « Archives partagées ».",
    fr: "Archive partagée enregistrée dans « Archives partagées ».",
  },
}

const t = (key: string): string => STR[key]?.[lang] ?? key
const tf = (key: string, params: Record<string, string | number>): string =>
  t(key).replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ""))

const ERR_MAP: Record<string, string> = {
  bad_workspace: "errWorkspace",
  unsupported_format: "errUnsupported",
  unknown_type: "errUnsupported",
  dest_exists: "errDestExists",
  too_large: "errTooLarge",
  no_preview: "errNoPreview",
  not_found: "errNotFound",
  path_escape: "errEscape",
  tar_failed: "errTar",
  tar_links: "errTarLinks",
  bad_archive: "errArchive",
  network: "errNetwork",
}

class ApiError extends Error {
  constructor(readonly code: string, readonly detail: string) {
    super(code)
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch {
    throw new ApiError("network", "")
  }
  if (!res.ok) {
    let code = `http_${res.status}`
    let detail = ""
    try {
      const body = (await res.json()) as { error?: unknown; code?: unknown }
      if (typeof body.error === "string") detail = body.error
      if (typeof body.code === "string") code = body.code
    } catch {
      // non-JSON error body
    }
    throw new ApiError(code, detail)
  }
  return (await res.json()) as T
}

function errText(e: unknown): string {
  if (e instanceof ApiError) {
    const mapped = ERR_MAP[e.code] !== undefined
    const base = t(mapped ? (ERR_MAP[e.code] as string) : "errGeneric")
    return !mapped && e.detail ? `${base} (${e.detail})` : base
  }
  return t("errGeneric")
}

// ------------------------------------------------------------------ helpers

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`missing #${id}`)
  return node as T
}

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function fmtSize(bytes: number): string {
  if (bytes < 0) return "—"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let v = bytes
  let u = 0
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u++
  }
  return u === 0 ? `${v} B` : `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`
}

const fmtDate = new Intl.DateTimeFormat(lang === "fr" ? "fr-CA" : "en-CA", {
  dateStyle: "short",
})

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico", ".avif"])

// -------------------------------------------------------------------- state

interface ArchiveRow {
  path: string
  name: string
  kindLabel: string
  kind: string
  size: number
  mtimeMs: number
  supported: boolean
}

interface EntryView {
  name: string
  size: number
  isDir: boolean
  isUnsafe: boolean
  isLink: boolean
  isEncrypted: boolean
}

interface Listing {
  kindLabel: string
  systemTar: boolean
  fileCount: number
  dirCount: number
  totalSize: number
  unsafeCount: number
  entriesTruncated?: boolean
  entries: EntryView[]
}

interface ExtractResult {
  destDir: string
  files: number
  dirs: number
  bytes: number
  skipped: { name: string; reason: string }[]
  skippedTruncated: boolean
}

const S = {
  archives: [] as ArchiveRow[],
  truncated: false,
  selected: null as string | null,
  listing: null as Listing | null,
  nameFilter: "",
  entryFilter: "",
  destEdited: false,
  lastUnsupported: false,
  requestSeq: 0,
  root: "" as string,
}

const listPane = el("list-pane")
const detailPane = el("detail-pane")
const narrow = window.matchMedia("(max-width: 700px)")

// --------------------------------------------------------------------- list

async function loadList(): Promise<void> {
  const status = el("list-status")
  const list = el("archive-list")
  status.textContent = t("loading")
  list.replaceChildren()
  el("list-truncated").classList.add("hidden")
  try {
    const data = await api<{ archives: ArchiveRow[]; truncated: boolean; root: string }>("api/archives")
    S.archives = data.archives ?? []
    S.truncated = data.truncated === true
    S.root = typeof data.root === "string" ? data.root : ""
    renderList()
  } catch (e) {
    status.textContent = ""
    list.replaceChildren()
    status.appendChild(document.createTextNode(t("listError")))
    status.appendChild(make("span", "muted", ` — ${errText(e)}`))
    const retry = make("button", "btn", t("retry"))
    retry.type = "button"
    retry.addEventListener("click", () => void loadList())
    status.appendChild(retry)
  }
}

function renderList(): void {
  const status = el("list-status")
  const list = el("archive-list")
  status.textContent = ""
  list.replaceChildren()
  const shown = S.archives.filter((a) => a.name.toLowerCase().includes(S.nameFilter))
  if (S.archives.length === 0) {
    const empty = make("li", "placeholder", t("empty"))
    empty.appendChild(document.createElement("br"))
    empty.appendChild(make("span", "muted", t("emptyHint")))
    list.appendChild(empty)
    return
  }
  if (shown.length === 0) {
    list.appendChild(make("li", "placeholder", t("noMatch")))
  }
  for (const a of shown) {
    const li = make("li")
    const btn = make("button", "row-btn")
    btn.type = "button"
    btn.dataset.path = a.path
    btn.appendChild(make("span", "row-name", a.name))
    const bits = [a.kindLabel, fmtSize(a.size), fmtDate.format(new Date(a.mtimeMs))]
    btn.appendChild(make("span", "row-meta", bits.join(" · ")))
    if (!a.supported) {
      const chip = make("span", "chip unsupported", "?")
      chip.title = t("errUnsupported")
      btn.appendChild(chip)
    }
    btn.addEventListener("click", () => void selectArchive(a.path, a.supported))
    li.appendChild(btn)
    list.appendChild(li)
  }
  const note = el("list-truncated")
  if (S.truncated) {
    note.textContent = t("truncatedList")
    note.classList.remove("hidden")
  }
}

// ------------------------------------------------------------------- detail

function defaultDest(rel: string): string {
  const clean = rel.replace(/\/+$/, "")
  const slash = clean.lastIndexOf("/")
  const dir = slash > 0 ? clean.slice(0, slash) : ""
  const base = clean.slice(slash + 1)
  const stem = base.replace(
    /\.(tar\.gz|tar\.bz2|tar\.xz|tar\.zst|tgz|tbz2|tbz|txz|tzst|tar|zip|gz|br)$/i,
    "",
  )
  return (dir ? `${dir}/` : "") + (stem || base || "extracted")
}

async function selectArchive(rel: string, supported: boolean): Promise<void> {
  S.selected = rel
  S.listing = null
  S.destEdited = false
  S.entryFilter = ""
  el<HTMLInputElement>("entry-filter").value = ""
  el<HTMLInputElement>("dest").value = ""
  el("extract-result").classList.add("hidden")
  const msg = el("extract-message")
  msg.textContent = ""
  msg.classList.remove("error")
  for (const btn of Array.from(document.querySelectorAll("#archive-list .row-btn"))) {
    btn.classList.toggle("active", (btn as HTMLElement).dataset.path === rel)
  }
  el("detail-placeholder").classList.add("hidden")
  el("detail-error").classList.add("hidden")
  el("detail-content").classList.add("hidden")
  el("detail-loading").classList.remove("hidden")
  detailPane.classList.add("open")
  listPane.classList.toggle("hidden", narrow.matches)
  if (!supported) {
    S.requestSeq++
    S.lastUnsupported = true
    el("detail-loading").classList.add("hidden")
    el("detail-error-text").textContent = t("errUnsupported")
    el("detail-retry").classList.add("hidden")
    el("detail-error").classList.remove("hidden")
    return
  }
  S.lastUnsupported = false
  el("detail-retry").classList.remove("hidden")
  const seq = ++S.requestSeq
  try {
    const listing = await api<Listing>(`api/inspect?path=${encodeURIComponent(rel)}`)
    if (S.selected !== rel || seq !== S.requestSeq) return // stale click
    S.listing = listing
    renderDetail()
  } catch (e) {
    if (S.selected !== rel || seq !== S.requestSeq) return
    el("detail-loading").classList.add("hidden")
    el("detail-error-text").textContent = errText(e)
    el("detail-retry").classList.remove("hidden")
    el("detail-error").classList.remove("hidden")
  }
}

function renderDetail(): void {
  const listing = S.listing
  const rel = S.selected
  if (!listing || !rel) return
  el("detail-loading").classList.add("hidden")
  el("detail-error").classList.add("hidden")
  el("detail-content").classList.remove("hidden")
  el("detail-name").textContent = rel.slice(rel.lastIndexOf("/") + 1)
  el("detail-kind").textContent = listing.kindLabel
  const summary: string[] = [
    tf("summaryFiles", { n: listing.fileCount }),
    tf("summaryDirs", { n: listing.dirCount }),
  ]
  if (listing.systemTar) summary.push(t("summarySystemTar"))
  else summary.push(fmtSize(listing.totalSize))
  if (listing.unsafeCount > 0) summary.push(tf("summaryUnsafe", { n: listing.unsafeCount }))
  if (listing.entriesTruncated) summary.push(t("entriesTruncated"))
  el("detail-summary").textContent = summary.join(" · ")
  if (!S.destEdited) el<HTMLInputElement>("dest").value = defaultDest(rel)
  const extractBtn = el<HTMLButtonElement>("extract")
  extractBtn.disabled = listing.fileCount === 0
  el("extract-result").classList.add("hidden")
  renderTree()
}

// --------------------------------------------------------------------- tree

interface TreeNode {
  label: string
  children: Map<string, TreeNode>
  entry: EntryView | null
}

function buildTree(entries: EntryView[], filter: string): TreeNode {
  const root: TreeNode = { label: "", children: new Map(), entry: null }
  for (const e of entries) {
    if (filter && !e.name.toLowerCase().includes(filter)) continue
    const parts = e.name.split("/").filter((p) => p.length > 0)
    let node = root
    for (let i = 0; i < parts.length; i++) {
      const label = parts[i] ?? ""
      const last = i === parts.length - 1
      let child = node.children.get(label)
      if (!child) {
        child = { label, children: new Map(), entry: null }
        node.children.set(label, child)
      }
      if (last && !e.name.endsWith("/")) child.entry = e
      node = child
    }
  }
  return root
}

function sortedKids(node: TreeNode): TreeNode[] {
  const kids = Array.from(node.children.values())
  kids.sort((a, b) => {
    const da = a.entry === null ? 0 : 1
    const db = b.entry === null ? 0 : 1
    if (da !== db) return da - db
    return a.label.localeCompare(b.label, lang === "fr" ? "fr" : "en")
  })
  return kids
}

function flagsFor(e: EntryView): HTMLElement[] {
  const flags: HTMLElement[] = []
  const labeled = (cls: string, glyph: string, labelKey: string): HTMLElement => {
    const span = make("span", cls, glyph)
    span.setAttribute("aria-label", t(labelKey))
    span.title = t(labelKey)
    return span
  }
  if (e.isUnsafe) flags.push(labeled("flag warn", "⚠", "flagUnsafe"))
  if (e.isLink) flags.push(labeled("flag", "↗", "flagLink"))
  if (e.isEncrypted) flags.push(labeled("flag warn", "🔒", "flagEncrypted"))
  return flags
}

function renderTree(): void {
  const tree = el("tree")
  const listing = S.listing
  if (!listing) return
  const filter = S.entryFilter.trim().toLowerCase()
  tree.replaceChildren()
  const root = buildTree(listing.entries, filter)
  const mount = make("div")
  const walk = (node: TreeNode, container: HTMLElement, depth: number): void => {
    for (const child of sortedKids(node)) {
      if (child.entry === null) {
        const details = document.createElement("details")
        if (depth < 1) details.open = true
        details.appendChild(make("summary", undefined, `📁 ${child.label}`))
        const kids = make("div", "dir-children")
        walk(child, kids, depth + 1)
        details.appendChild(kids)
        container.appendChild(details)
      } else {
        const entry = child.entry
        const btn = make("button", "file-btn")
        btn.type = "button"
        btn.appendChild(make("span", "f-name", `📄 ${child.label}`))
        for (const f of flagsFor(entry)) btn.appendChild(f)
        btn.appendChild(make("span", "f-size", fmtSize(entry.size)))
        btn.addEventListener("click", () => void previewFile(entry))
        container.appendChild(btn)
      }
    }
  }
  walk(root, mount, 0)
  if (mount.childElementCount === 0) {
    tree.appendChild(make("p", "placeholder", t("noMatch")))
  } else {
    tree.appendChild(mount)
  }
}

// ------------------------------------------------------------------ preview

function openOverlay(title: string): void {
  el("preview-title").textContent = title
  const body = el("preview-body")
  body.replaceChildren()
  body.appendChild(make("p", undefined, t("previewLoading")))
  lastFocus = document.activeElement as HTMLElement | null
  el("overlay").classList.remove("hidden")
  focusFirstControl(el("overlay"))
}

function closeOverlay(): void {
  el("overlay").classList.add("hidden")
  el("preview-body").replaceChildren()
  lastFocus?.focus()
  lastFocus = null
}

async function previewFile(entry: EntryView | null): Promise<void> {
  if (!entry || !S.selected) return
  const rel = S.selected
  const name = entry.name
  const ext = (name.match(/\.[a-z0-9]+$/i)?.[0] ?? "").toLowerCase()
  if (IMAGE_EXT.has(ext) && entry.size >= 0 && entry.size <= 8 * 1024 * 1024) {
    openOverlay(name)
    const body = el("preview-body")
    const img = document.createElement("img")
    img.alt = name
    img.src = `api/raw?path=${encodeURIComponent(rel)}&entry=${encodeURIComponent(name)}`
    img.addEventListener("error", () => {
      if (S.selected !== rel) return
      body.replaceChildren()
      body.appendChild(make("p", undefined, t("imageError")))
    })
    img.addEventListener("load", () => {
      if (S.selected !== rel) return
      body.replaceChildren(img)
      body.appendChild(make("p", undefined, `${name} · ${fmtSize(entry.size)}`))
    })
    return
  }
  openOverlay(name)
  try {
    const res = await api<{ type: string; text?: string; truncated?: boolean; size?: number }>(
      `api/entry?path=${encodeURIComponent(rel)}&entry=${encodeURIComponent(name)}`,
    )
    if (S.selected !== rel) return
    const body = el("preview-body")
    body.replaceChildren()
    if (res.type === "text") {
      body.appendChild(make("pre", undefined, res.text ?? ""))
      if (res.truncated) body.appendChild(make("p", undefined, t("previewTruncated")))
    } else if (res.type === "too-large") {
      body.appendChild(make("p", undefined, t("tooBigPreview")))
    } else {
      body.appendChild(make("p", undefined, t("binaryFile")))
    }
    body.appendChild(make("p", undefined, fmtSize(res.size ?? entry.size)))
  } catch (e) {
    if (S.selected !== rel) return
    const body = el("preview-body")
    body.replaceChildren()
    body.appendChild(make("p", undefined, errText(e)))
  }
}

// ----------------------------------------------------------------- extract

let confirmAction: (() => void) | null = null
let lastFocus: HTMLElement | null = null

function focusFirstControl(container: HTMLElement): void {
  const focusables = container.querySelectorAll<HTMLElement>(
    "button, input, [href], select, textarea",
  )
  focusables[0]?.focus()
}

function trapTab(container: HTMLElement, ev: KeyboardEvent): void {
  if (ev.key !== "Tab") return
  const focusables = Array.from(
    container.querySelectorAll<HTMLElement>("button, input, [href], select, textarea"),
  ).filter(
    (n) => !n.classList.contains("hidden") && (n as HTMLButtonElement).disabled !== true,
  )
  if (focusables.length === 0) return
  const first = focusables[0] as HTMLElement
  const last = focusables[focusables.length - 1] as HTMLElement
  if (ev.shiftKey && document.activeElement === first) {
    ev.preventDefault()
    last.focus()
  } else if (!ev.shiftKey && document.activeElement === last) {
    ev.preventDefault()
    first.focus()
  }
}

function askConfirm(title: string, text: string, onOk: () => void): void {
  el("confirm-title").textContent = title
  el("confirm-text").textContent = text
  confirmAction = onOk
  lastFocus = document.activeElement as HTMLElement | null
  el("confirm-dialog").classList.remove("hidden")
  focusFirstControl(el("confirm-dialog"))
}

function closeConfirm(): void {
  confirmAction = null
  el("confirm-dialog").classList.add("hidden")
  lastFocus?.focus()
  lastFocus = null
}

function toast(msg: string): void {
  const toastEl = el("toast")
  toastEl.textContent = msg
  toastEl.classList.remove("hidden")
  window.setTimeout(() => toastEl.classList.add("hidden"), 4000)
}

async function doExtract(): Promise<void> {
  const rel = S.selected
  const dest = el<HTMLInputElement>("dest").value.trim()
  const msg = el("extract-message")
  if (!rel) return
  if (!dest) {
    msg.textContent = t("destNeeded")
    msg.classList.add("error")
    return
  }
  const btn = el<HTMLButtonElement>("extract")
  btn.disabled = true
  msg.classList.remove("error")
  msg.textContent = t("extracting")
  try {
    const res = await api<ExtractResult>("api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: rel, dest }),
    })
    msg.textContent = ""
    const panel = el("extract-result")
    const summaryText = tf("extractDone", {
      f: res.files,
      d: res.dirs,
      b: fmtSize(res.bytes),
    })
    el("extract-summary").textContent = summaryText
    const skipList = el("skip-list")
    skipList.replaceChildren()
    if (res.skipped.length > 0) {
      skipList.appendChild(make("li", undefined, t("skippedTitle")))
      for (const s of res.skipped) {
        skipList.appendChild(make("li", undefined, `${s.name} — ${s.reason}`))
      }
      if (res.skippedTruncated) {
        skipList.appendChild(make("li", undefined, "…"))
      }
    }
    panel.classList.remove("hidden")
    toast(summaryText)
  } catch (e) {
    msg.textContent = errText(e)
    msg.classList.add("error")
  } finally {
    btn.disabled = S.listing ? S.listing.fileCount === 0 : true
  }
}

// -------------------------------------------------- archives shared by apps

/**
 * Extensions this plugin can read when another app shares a file — every
 * supported kind. (The manifest registry carries single-dot extensions
 * only; the wider list here keeps double-dot tar shares working too.)
 */
const SHARED_EXTS = [
  ".zip",
  ".tar",
  ".tar.gz",
  ".tgz",
  ".tar.bz2",
  ".tbz2",
  ".tbz",
  ".tar.xz",
  ".txz",
  ".tar.zst",
  ".tzst",
  ".gz",
  ".br",
]

interface SharedCopy {
  name: string
  bytes: ArrayBuffer | Uint8Array
}

function asSharedCopy(input: unknown): SharedCopy | null {
  if (typeof input !== "object" || input === null) return null
  const rec = input as Record<string, unknown>
  if (rec.kind !== "resource") return null
  const name = typeof rec.name === "string" ? rec.name : ""
  const bytes = rec.bytes
  if (!name || !(bytes instanceof ArrayBuffer) && !(bytes instanceof Uint8Array)) return null
  return { name, bytes }
}

async function receiveShared(input: unknown): Promise<void> {
  const shared = asSharedCopy(input)
  if (!shared) return
  const lower = shared.name.toLowerCase()
  if (!SHARED_EXTS.some((ext) => lower.endsWith(ext))) {
    toast(t("errUnsupported"))
    return
  }
  toast(t("sharedReceiving"))
  try {
    const res = await api<{ path: string }>(
      `api/shared?name=${encodeURIComponent(shared.name)}`,
      {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: shared.bytes as unknown as BodyInit,
      },
    )
    toast(t("sharedSaved"))
    await loadList()
    void selectArchive(res.path, true)
  } catch (e) {
    toast(errText(e))
  }
}

// --------------------------------------------------- opened by another app

/**
 * Converts a host-verified `filepath:<absolute>` hand-off param into a
 * workspace-relative path. Null when the param is not a file path or lies
 * outside the configured workspace (never navigated to).
 */
export function relFromFilePath(raw: unknown, root: string): string | null {
  if (typeof raw !== "string" || !raw.startsWith("filepath:")) return null
  const abs = raw.slice("filepath:".length)
  const cleanRoot = root.replace(/\/+$/, "")
  if (!cleanRoot || abs !== cleanRoot && !abs.startsWith(cleanRoot + "/")) return null
  const rel = abs.slice(cleanRoot.length + 1)
  return rel.length > 0 ? rel : null
}

async function openFromParams(
  params: Record<string, unknown> | null | undefined,
): Promise<void> {
  const file = params?.file
  if (typeof file !== "string" || file.length === 0) return
  if (!S.root) await loadList() // boot hand-offs can arrive before the list
  const rel = relFromFilePath(file, S.root)
  if (!rel) {
    toast(t("errEscape"))
    return
  }
  if (S.selected === rel) return // already showing this archive — no refetch
  const lower = rel.toLowerCase()
  if (!SHARED_EXTS.some((ext) => lower.endsWith(ext))) {
    // non-archive hand-off: refuse with a toast — never navigate
    toast(t("errUnsupported"))
    return
  }
  void selectArchive(rel, true)
}

// -------------------------------------------------------------------- theme

function applyThemeUpdate(update: { mode?: string; tokens?: Record<string, string> }): void {
  const rootEl = document.documentElement
  if (update.mode) rootEl.dataset.obTheme = update.mode
  const tokens = update.tokens
  if (tokens) {
    for (const [key, value] of Object.entries(tokens)) {
      if (typeof value === "string") rootEl.style.setProperty(`--ob-${key}`, value)
    }
  }
}

// --------------------------------------------------------------------- init

function init(): void {
  // file-manager hand-off: register FIRST — resource copies expire after 60 s
  window.openbot?.onInput?.((input: unknown) => {
    void receiveShared(input)
  })
  // app hand-offs (apps.open / apps.render): boot params + live deliveries
  const ob = window.openbot
  if (ob?.context?.embedded) document.body.dataset.embedded = "true"
  if (ob?.context?.params) void openFromParams(ob.context.params)
  if (ob?.apps?.onOpen) {
    ob.apps.onOpen((ev) => {
      void openFromParams(ev?.params ?? null)
    })
  }
  document.documentElement.lang = lang
  el("app-title").textContent = t("title")
  el("app-subtitle").textContent = t("subtitle")
  el<HTMLInputElement>("search").placeholder = t("filterPh")
  el("refresh").textContent = t("refresh")
  el("help").textContent = t("help")
  el("back").textContent = t("back")
  el("detail-retry").textContent = t("retry")
  el("detail-placeholder").textContent = t("placeholder")
  el("detail-loading").textContent = t("detailLoading")
  el("dest-label").textContent = t("extractTo")
  el("extract").textContent = t("extractAll")
  el<HTMLInputElement>("entry-filter").placeholder = t("entryFilterPh")
  el("confirm-cancel").textContent = t("cancel")
  el("confirm-ok").textContent = t("extractAll")
  el("preview-close").setAttribute("aria-label", t("close"))

  el("search").addEventListener("input", () => {
    S.nameFilter = el<HTMLInputElement>("search").value.trim().toLowerCase()
    renderList()
  })
  el("refresh").addEventListener("click", () => void loadList())
  el("back").addEventListener("click", () => {
    detailPane.classList.remove("open")
    listPane.classList.remove("hidden")
    S.requestSeq++ // cancel any in-flight inspect render
  })
  el("detail-retry").addEventListener("click", () => {
    if (S.selected) void selectArchive(S.selected, true)
  })
  el("entry-filter").addEventListener("input", () => {
    S.entryFilter = el<HTMLInputElement>("entry-filter").value
    renderTree()
  })
  el("dest").addEventListener("input", () => {
    S.destEdited = true
  })
  el("extract").addEventListener("click", () => {
    const rel = S.selected
    const listing = S.listing
    if (!rel || !listing) return
    const dest = el<HTMLInputElement>("dest").value.trim()
    if (!dest) {
      const msg = el("extract-message")
      msg.textContent = t("destNeeded")
      msg.classList.add("error")
      return
    }
    askConfirm(
      t("extractConfirmTitle"),
      tf("extractConfirm", { n: listing.fileCount, dest }),
      () => void doExtract(),
    )
  })
  el("confirm-cancel").addEventListener("click", closeConfirm)
  el("confirm-ok").addEventListener("click", () => {
    const action = confirmAction
    closeConfirm()
    action?.()
  })
  el("preview-close").addEventListener("click", closeOverlay)
  el("overlay").addEventListener("click", (ev) => {
    if (ev.target === el("overlay")) closeOverlay()
  })
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      closeOverlay()
      closeConfirm()
      return
    }
    if (!el("overlay").classList.contains("hidden")) trapTab(el("overlay"), ev)
    if (!el("confirm-dialog").classList.contains("hidden")) trapTab(el("confirm-dialog"), ev)
  })
  el("help").addEventListener("click", () => {
    // tour targets live in the list pane — show it before offering a replay
    detailPane.classList.remove("open")
    listPane.classList.remove("hidden")
    const offer = window.openbot?.tours?.offer
    if (offer) offer("archives-tour")
    else toast(t("tourUnavailable"))
  })

  const theme = window.openbot?.theme
  if (theme?.onChange) theme.onChange(applyThemeUpdate)
  if (!narrow.matches) listPane.classList.remove("hidden")
  narrow.addEventListener("change", () => {
    if (!narrow.matches) listPane.classList.remove("hidden")
  })

  void loadList()
}

init()
