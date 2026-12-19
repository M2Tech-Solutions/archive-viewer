// Archive Viewer — page server.
// Reads compressed archives (.zip, .tar, .tar.gz, .gz, .br in-process via
// node:zlib; .tar.bz2/.tar.xz/.tar.zst through the system `tar` binary) under
// the configured workspace, previews entries, and extracts them into a NEW
// folder. Zero external npm packages. All routes are owner-only.
import {
  definePluginServer,
  HttpError,
  servePlugin,
  type PluginConfigStore,
  type PluginRequestContext,
} from "@open-bot/plugin-server"
import { brotliDecompressSync, gunzipSync, inflateRawSync } from "node:zlib"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  lstatSync,
  statSync,
  writeFileSync,
  type Stats,
} from "node:fs"
import { basename, dirname, join, relative, resolve, sep } from "node:path"

// ---------------------------------------------------------------- constants

const DEFAULT_WORKSPACE = "/home/agent/workspace"
const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024
const MAX_DECOMPRESSED_BYTES = 1024 * 1024 * 1024
const MAX_MEMBER_BYTES = 512 * 1024 * 1024
// Preview budget: at most 4 MB is decompressed/kept per preview request and
// only the first 128 KB of that is decoded as text (truncated flag covers the
// rest). RAW previews (images) are capped at 8 MB.
const PREVIEW_INFLATE_CAP = 4 * 1024 * 1024
const PREVIEW_TEXT_BYTES = 128 * 1024
const RAW_IMAGE_BYTES = 8 * 1024 * 1024
const LISTING_MAX_ENTRIES = 5000
const SCAN_MAX_DEPTH = 4
const SCAN_MAX_FILES = 500
const SKIPPED_REPORT_CAP = 50
const TAR_TIMEOUT_MS = 120_000
const SKIP_DIRS = new Set([
  "node_modules",
  "vendor",
  "dist",
  "build",
  "__pycache__",
  ".venv",
])
const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
}

type Kind = "zip" | "tar" | "tar-gz" | "gz" | "br" | "tar-bz2" | "tar-xz" | "tar-zst" | "other"

const KIND_LABELS: Record<Kind, string> = {
  zip: "ZIP",
  tar: "TAR",
  "tar-gz": "TAR.GZ",
  gz: "GZ",
  br: "BROTLI",
  "tar-bz2": "TAR.BZ2",
  "tar-xz": "TAR.XZ",
  "tar-zst": "TAR.ZST",
  other: "—",
}

export function detectKind(name: string): Kind | null {
  const n = name.toLowerCase()
  if (n.endsWith(".tar.gz") || n.endsWith(".tgz")) return "tar-gz"
  if (n.endsWith(".tar.bz2") || n.endsWith(".tbz2") || n.endsWith(".tbz")) return "tar-bz2"
  if (n.endsWith(".tar.xz") || n.endsWith(".txz")) return "tar-xz"
  if (n.endsWith(".tar.zst") || n.endsWith(".tzst")) return "tar-zst"
  if (n.endsWith(".tar")) return "tar"
  if (n.endsWith(".zip")) return "zip"
  if (n.endsWith(".gz")) return "gz"
  if (n.endsWith(".br")) return "br"
  if (n.endsWith(".7z") || n.endsWith(".rar") || n.endsWith(".bz2") || n.endsWith(".xz") || n.endsWith(".zst")) {
    return "other"
  }
  return null
}

// ------------------------------------------------------- path safety (pure)

/** Syntactic validation only — runs before any filesystem access. */
export function validateRelPath(rel: string, label = "path"): string {
  if (typeof rel !== "string" || rel.length === 0) {
    throw new HttpError(400, `${label} is required`, "bad_input")
  }
  if (rel.length > 1024 || rel.includes("\0") || rel.includes("\\")) {
    throw new HttpError(400, `invalid ${label}`, "bad_input")
  }
  if (rel.startsWith("/") || rel.split("/").includes("..")) {
    throw new HttpError(403, `${label} must stay inside the workspace`, "path_escape")
  }
  return rel
}

export function resolveInside(root: string, rel: string): string {
  const clean = validateRelPath(rel)
  const abs = resolve(root, clean)
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new HttpError(403, "path escapes the workspace", "path_escape")
  }
  return abs
}

/** True when an archive entry name would escape its extraction folder. */
export function unsafeName(name: string): boolean {
  if (name.startsWith("/") || name.startsWith("\\") || /^[a-z]:/i.test(name)) return true
  return name.split(/[\\/]/).some((s) => s === "..")
}

// ------------------------------------------------------------ archive model

interface Entry {
  name: string
  size: number // -1 = unknown (system tar listing)
  isDir: boolean
  isFile: boolean
  isLink: boolean
  isUnsafe: boolean
  isEncrypted: boolean
  mode?: number
  data?: Uint8Array // tar/gz/br members carry their bytes
  zip?: { method: number; localOff: number; compSize: number }
}

interface Listing {
  entries: Entry[]
  systemTar: boolean
}

function makeEntry(partial: Partial<Entry> & { name: string; size: number }): Entry {
  return {
    isDir: false,
    isFile: false,
    isLink: false,
    isEncrypted: false,
    ...partial,
    isUnsafe: unsafeName(partial.name),
  }
}

// ---------------------------------------------------------------- zip reader

function le16(b: Uint8Array, i: number): number {
  return (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8)
}

function le32(b: Uint8Array, i: number): number {
  return (
    (b[i] ?? 0) |
    ((b[i + 1] ?? 0) << 8) |
    ((b[i + 2] ?? 0) << 16) |
    ((b[i + 3] ?? 0) * 0x1000000)
  )
}

const utf8Loose = new TextDecoder("utf-8", { fatal: false })

function latin1(bytes: Uint8Array): string {
  let s = ""
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i] ?? 0)
  return s
}

export function readZip(buf: Uint8Array): Listing {
  const start = Math.max(0, buf.length - 22 - 65535)
  let eocd = -1
  for (let i = buf.length - 22; i >= start; i--) {
    if (le32(buf, i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new HttpError(400, "not a valid zip archive", "bad_archive")
  const count = le16(buf, eocd + 10)
  const cdOffset = le32(buf, eocd + 16)
  if (count === 0xffff || cdOffset === 0xffffffff || le32(buf, eocd + 20) === 0xffffffff) {
    throw new HttpError(400, "ZIP64 archives are not supported in this version", "unsupported_format")
  }
  const entries: Entry[] = []
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || le32(buf, p) !== 0x02014b50) {
      throw new HttpError(400, "corrupted zip central directory", "bad_archive")
    }
    const flags = le16(buf, p + 8)
    const method = le16(buf, p + 10)
    const compSize = le32(buf, p + 20)
    const uncompSize = le32(buf, p + 24)
    const nameLen = le16(buf, p + 28)
    const extraLen = le16(buf, p + 30)
    const commentLen = le16(buf, p + 32)
    const diskStart = le16(buf, p + 34)
    const externalAttr = le32(buf, p + 38)
    const localOff = le32(buf, p + 42)
    if (
      compSize === 0xffffffff ||
      uncompSize === 0xffffffff ||
      localOff === 0xffffffff ||
      diskStart !== 0
    ) {
      throw new HttpError(400, "ZIP64 archives are not supported in this version", "unsupported_format")
    }
    const name = utf8Loose.decode(buf.subarray(p + 46, p + 46 + nameLen))
    const isDir = name.endsWith("/") || (externalAttr & 0x10) !== 0
    entries.push(
      makeEntry({
        name,
        size: uncompSize,
        isDir,
        isFile: !isDir,
        isEncrypted: (flags & 1) !== 0,
        mode: (externalAttr >>> 16) & 0o777,
        zip: { method, localOff, compSize },
      }),
    )
    p += 46 + nameLen + extraLen + commentLen
  }
  return { entries, systemTar: false }
}

export function zipMemberData(buf: Uint8Array, e: Entry, cap: number): Uint8Array {
  const z = e.zip
  if (!z) throw new HttpError(400, "entry is not a zip member", "bad_input")
  if (e.isEncrypted) {
    throw new HttpError(400, "encrypted zip entries are not supported", "unsupported_format")
  }
  if (le32(buf, z.localOff) !== 0x04034b50) {
    throw new HttpError(400, "corrupted zip local header", "bad_archive")
  }
  const nameLen = le16(buf, z.localOff + 26)
  const extraLen = le16(buf, z.localOff + 28)
  const dataStart = z.localOff + 30 + nameLen + extraLen
  const dataEnd = dataStart + z.compSize
  if (dataEnd > buf.length) throw new HttpError(400, "truncated zip member", "bad_archive")
  // Stored members are clamped to the cap too — for extraction the cap is
  // MAX_MEMBER_BYTES (≥ any member inside the 512 MB archive cap), for
  // previews it bounds the bytes we ever hand to a decoder.
  if (z.method === 0) return buf.subarray(dataStart, Math.min(dataEnd, dataStart + cap))
  if (z.method !== 8) {
    throw new HttpError(400, "unsupported zip compression method", "unsupported_format")
  }
  try {
    return inflateRawSync(buf.subarray(dataStart, dataEnd), { maxOutputLength: cap })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") {
      throw new HttpError(413, "member too large to decompress", "too_large")
    }
    throw new HttpError(400, "failed to decompress zip member", "bad_archive")
  }
}

// ---------------------------------------------------------------- tar reader

function tarOctal(h: Uint8Array, off: number, len: number): number {
  let s = ""
  for (let i = off; i < off + len; i++) {
    const c = h[i]
    if (c === undefined || c === 0 || c === 0x20) continue
    s += String.fromCharCode(c)
  }
  const n = parseInt(s, 8)
  return Number.isFinite(n) ? n : 0
}

function tarStr(h: Uint8Array, off: number, len: number): string {
  let end = off
  for (let i = off; i < off + len; i++) {
    if ((h[i] ?? 0) === 0) break
    end = i + 1
  }
  return latin1(h.subarray(off, end))
}

function tarChecksumOk(h: Uint8Array): boolean {
  let sum = 0
  for (let i = 0; i < 512; i++) {
    sum += i >= 148 && i < 156 ? 0x20 : (h[i] ?? 0)
  }
  const stored = tarOctal(h, 148, 8)
  return stored === 0 || sum === stored
}

function paxPathValue(data: Uint8Array): string | null {
  const text = latin1(data.subarray(0, 64 * 1024))
  for (const record of text.split("\n")) {
    const m = /^\d+ ([^=]+)=(.*)$/.exec(record)
    if (m && m[1] === "path") return m[2] ?? null
  }
  return null
}

export function readTar(buf: Uint8Array): Listing {
  const entries: Entry[] = []
  let off = 0
  let longName: string | null = null
  let paxPath: string | null = null
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512)
    let zero = true
    for (let i = 0; i < 512; i++) {
      if ((h[i] ?? 0) !== 0) {
        zero = false
        break
      }
    }
    if (zero) break
    if (!tarChecksumOk(h)) throw new HttpError(400, "corrupted tar header", "bad_archive")
    const size = tarOctal(h, 124, 12)
    const typeflag = h[156] ?? 0x30
    const mode = tarOctal(h, 100, 8) & 0o7777
    let name = tarStr(h, 0, 100)
    if (latin1(h.subarray(257, 263)).startsWith("ustar")) {
      const prefix = tarStr(h, 345, 155)
      if (prefix) name = prefix + "/" + name
    }
    off += 512
    const dataEnd = off + size
    if (dataEnd > buf.length) throw new HttpError(400, "truncated tar archive", "bad_archive")
    const data = buf.subarray(off, dataEnd)
    off = dataEnd + ((512 - (size % 512)) % 512)
    if (typeflag === 0x4c) {
      // GNU long name ('L')
      longName = latin1(data).replace(/\0[\s\S]*$/, "")
      continue
    }
    if (typeflag === 0x4b) continue // GNU long link name ('K') — links are not extracted
    if (typeflag === 0x78 || typeflag === 0x67) {
      // pax header ('x' applies to next entry, 'g' is global)
      if (typeflag === 0x78) paxPath = paxPathValue(data)
      continue
    }
    const finalName = longName ?? paxPath ?? name
    longName = null
    paxPath = null
    if (!finalName) continue
    const isDir = typeflag === 0x35 // '5'
    const isLink = typeflag === 0x31 || typeflag === 0x32 // '1' hard, '2' symlink
    const isFile = typeflag === 0x30 || typeflag === 0 || typeflag === 0x37 // '0', NUL, '7'
    entries.push(
      makeEntry({
        name: finalName,
        size: isDir ? 0 : size,
        isDir,
        isFile,
        isLink,
        mode,
        // member bytes for preview/extraction (dirs carry none)
        ...(isDir ? {} : { data }),
      }),
    )
  }
  return { entries, systemTar: false }
}

// ----------------------------------------------------- decompression helpers

export function gunzipBounded(buf: Uint8Array, cap: number): Uint8Array {
  if ((buf[0] ?? 0) !== 0x1f || (buf[1] ?? 0) !== 0x8b) {
    throw new HttpError(400, "not a gzip file", "bad_archive")
  }
  try {
    return gunzipSync(buf, { maxOutputLength: cap })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") {
      throw new HttpError(413, "decompressed content is too large", "too_large")
    }
    throw new HttpError(400, "failed to decompress gzip data", "bad_archive")
  }
}

function brotliBounded(buf: Uint8Array, cap: number): Uint8Array {
  try {
    return brotliDecompressSync(buf, { maxOutputLength: cap })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") {
      throw new HttpError(413, "decompressed content is too large", "too_large")
    }
    throw new HttpError(400, "failed to decompress brotli data", "bad_archive")
  }
}

function stripSuffix(name: string, suffix: string): string {
  const n = name.toLowerCase().endsWith(suffix)
    ? name.slice(0, -suffix.length)
    : name
  return n || "file"
}

// ---------------------------------------------------------- system tar kinds

function runTar(args: string[], what: string): Uint8Array {
  let proc: ReturnType<typeof Bun.spawnSync>
  try {
    proc = Bun.spawnSync(args, {
      stdout: "pipe",
      stderr: "pipe",
      timeout: TAR_TIMEOUT_MS,
    })
  } catch {
    throw new HttpError(400, "the system `tar` tool is not available", "tar_failed")
  }
  if (proc.exitCode !== 0 || proc.exitedDueToTimeout) {
    const detail = proc.stderr ? latin1(proc.stderr).trim().slice(0, 200) : ""
    throw new HttpError(400, `${what} failed${detail ? `: ${detail}` : ""}`, "tar_failed")
  }
  return proc.stdout ?? new Uint8Array(0)
}

function systemTarList(abs: string): Listing {
  checkSystemTarSize(abs)
  // --quoting-style=literal keeps non-ASCII names raw (tar otherwise escapes
  // them as \303\251-style octal); leading "./" from some tar flavors is
  // display noise and is stripped. Listing names are display-only —
  // extraction runs `tar -xf` directly.
  const out = runTar(["tar", "--quoting-style=literal", "-tf", abs], "listing the archive")
  const lines = utf8Loose
    .decode(out)
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => (l === "./" ? "" : l.replace(/^(?:\.\/)+/, "")))
    .filter((l) => l.length > 0)
  return {
    entries: lines.map((name) =>
      makeEntry({ name, size: -1, isDir: name.endsWith("/"), isFile: true }),
    ),
    systemTar: true,
  }
}

function checkSystemTarSize(abs: string): void {
  const st = statOr404(abs)
  if (st.size > MAX_ARCHIVE_BYTES) {
    throw new HttpError(413, "archive is too large to inspect", "too_large")
  }
}

// GNU tar itself refuses traversal members ("..", absolute paths). Archives
// that CONTAIN link members are refused outright (a tar -tvf pre-list check),
// and a post-extraction scrub removes any symlink that still appeared, so
// extraction stays inside the destination folder.
function extractSystemTar(abs: string, destAbs: string): ExtractResult {
  checkSystemTarSize(abs)
  const preList = utf8Loose.decode(runTar(["tar", "-tvf", abs], "reading the archive"))
  const hasLinks = preList
    .split("\n")
    .some((line) => line.startsWith("l") || line.startsWith("h"))
  if (hasLinks) {
    throw new HttpError(
      400,
      "archive contains links — refusing to extract for safety",
      "tar_links",
    )
  }
  const skipped: SkipRow[] = []
  runTar(
    ["tar", "-xf", abs, "-C", destAbs, "--no-same-owner", "--no-same-permissions"],
    "extraction",
  )
  const scrubTruncated = scrubSymlinks(destAbs, destAbs, skipped)
  return finishExtract(destAbs, skipped, scrubTruncated)
}

function scrubSymlinks(root: string, dir: string, skipped: SkipRow[]): boolean {
  let truncated = false
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return truncated
  }
  for (const name of names) {
    const full = join(dir, name)
    let st: Stats | null = null
    try {
      st = lstatSync(full) // lstat: never follow links while scrubbing
    } catch {
      st = null
    }
    if (!st) continue
    if (st.isSymbolicLink()) {
      try {
        rmSync(full)
        const relName = relative(root, full).split(sep).join("/")
        if (skipped.length < SKIPPED_REPORT_CAP) {
          skipped.push({ name: relName, reason: "symlink removed for safety" })
        } else {
          truncated = true
        }
      } catch {
        // keep going
      }
      continue
    }
    if (st.isDirectory()) {
      if (scrubSymlinks(root, full, skipped)) truncated = true
    }
  }
  return truncated
}

// ------------------------------------------------------------ file reading

function statOr404(abs: string): Stats {
  try {
    return statSync(abs)
  } catch {
    throw new HttpError(404, "archive not found", "not_found")
  }
}

function readArchiveBuffer(abs: string): Uint8Array {
  const st = statOr404(abs)
  if (!st.isFile()) throw new HttpError(400, "not a file", "bad_input")
  if (st.size > MAX_ARCHIVE_BYTES) {
    throw new HttpError(413, "archive is too large to inspect", "too_large")
  }
  return readFileSync(abs)
}

function listingFor(buf: Uint8Array, kind: Kind): Listing {
  switch (kind) {
    case "zip":
      return readZip(buf)
    case "tar":
      return readTar(buf)
    case "tar-gz":
      return readTar(gunzipBounded(buf, MAX_DECOMPRESSED_BYTES))
    default:
      throw new HttpError(400, "this format is not supported in this version", "unsupported_format")
  }
}

function readListing(abs: string, kind: Kind, buf: Uint8Array | null): Listing {
  if (kind === "tar-bz2" || kind === "tar-xz" || kind === "tar-zst") return systemTarList(abs)
  if (kind === "gz" || kind === "br") {
    const data =
      kind === "gz"
        ? gunzipBounded(buf ?? readArchiveBuffer(abs), MAX_DECOMPRESSED_BYTES)
        : brotliBounded(buf ?? readArchiveBuffer(abs), MAX_DECOMPRESSED_BYTES)
    const name = stripSuffix(basename(abs), kind === "gz" ? ".gz" : ".br")
    return {
      entries: [makeEntry({ name, size: data.length, isFile: true, data })],
      systemTar: false,
    }
  }
  return listingFor(buf ?? readArchiveBuffer(abs), kind)
}

// ------------------------------------------------------------- shared copies

export const SHARED_DIR = "Archives partagées"

const CONTROL_CHARS = /[\0-\x1f\x7f]/g

/** Reduces a shared file's name to a safe workspace basename. */
export function sanitizeSharedName(raw: string): string {
  const base = basename(String(raw).replace(/\\/g, "/"))
  const clean = base.replace(CONTROL_CHARS, "").replace(/^\.+/, "").trim().slice(0, 150)
  return clean || "archive"
}

/** Workspace-relative path under SHARED_DIR that does not collide yet. */
export function uniqueSharedPath(root: string, name: string): string {
  const dot = name.lastIndexOf(".")
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ""
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`
    if (!existsSync(join(root, SHARED_DIR, candidate))) return `${SHARED_DIR}/${candidate}`
  }
  return `${SHARED_DIR}/${stem}-${Date.now()}${ext}`
}

function sharedNeedsSystemTar(kind: Kind): boolean {
  return kind === "tar-bz2" || kind === "tar-xz" || kind === "tar-zst"
}

async function saveSharedArchive(
  ctx: PluginRequestContext,
): Promise<{ path: string; name: string; size: number }> {
  const name = sanitizeSharedName(ctx.url.searchParams.get("name") ?? "")
  const kind = detectKind(name)
  if (!kind || kind === "other") {
    throw new HttpError(400, "not a supported archive type", "unsupported_format")
  }
  const root = workspaceRoot(ctx.config)
  let isDir = false
  try {
    isDir = statSync(root).isDirectory()
  } catch {
    isDir = false
  }
  if (!isDir) {
    throw new HttpError(400, "the workspace folder does not exist — check the plugin settings", "bad_workspace")
  }
  const abs = resolveInside(root, uniqueSharedPath(root, name))
  let body: Uint8Array
  try {
    body = new Uint8Array(await ctx.req.arrayBuffer())
  } catch {
    throw new HttpError(400, "could not read the shared archive", "bad_input")
  }
  if (body.length === 0) throw new HttpError(400, "the shared archive is empty", "bad_input")
  if (body.length > MAX_ARCHIVE_BYTES) {
    throw new HttpError(413, "archive is too large to inspect", "too_large")
  }
  mkdirSync(dirname(abs), { recursive: true })
  try {
    writeFileSync(abs, body)
  } catch {
    throw new HttpError(400, "could not save the shared archive", "bad_input")
  }
  try {
    // parse right after saving so a bad archive never stays on disk
    readListing(abs, kind, sharedNeedsSystemTar(kind) ? null : body)
  } catch (err) {
    rmSync(abs, { force: true })
    throw err
  }
  return { path: relative(root, abs).split(sep).join("/"), name: basename(abs), size: body.length }
}

// ---------------------------------------------------------------- extraction

interface SkipRow {
  name: string
  reason: string
}

interface ExtractResult {
  destDir: string
  files: number
  dirs: number
  bytes: number
  skipped: SkipRow[]
  skippedTruncated: boolean
}

function entryBytes(buf: Uint8Array, e: Entry, cap: number): Uint8Array {
  if (e.zip) return zipMemberData(buf, e, cap)
  const data = e.data
  if (!data) throw new HttpError(400, "entry has no content", "bad_archive")
  return data
}

export function extractEntries(entries: Entry[], destAbs: string, buf: Uint8Array): ExtractResult {
  const skipped: SkipRow[] = []
  const pushSkip = (name: string, reason: string) => {
    if (skipped.length < SKIPPED_REPORT_CAP) skipped.push({ name, reason })
  }
  let files = 0
  let dirs = 0
  let bytes = 0
  for (const e of entries) {
    if (e.isUnsafe) {
      pushSkip(e.name, "unsafe path — not extracted")
      continue
    }
    if (e.isLink) {
      pushSkip(e.name, "links are not extracted for safety")
      continue
    }
    if (e.isEncrypted) {
      pushSkip(e.name, "encrypted entries are not supported")
      continue
    }
    if (!e.isFile && !e.isDir) {
      pushSkip(e.name, "special file — not extracted")
      continue
    }
    let target: string
    try {
      target = resolveInside(destAbs, e.name)
    } catch {
      pushSkip(e.name, "unsafe path — not extracted")
      continue
    }
    if (e.isDir) {
      try {
        mkdirSync(target, { recursive: true })
        dirs++
      } catch {
        pushSkip(e.name, "could not create folder")
      }
      continue
    }
    try {
      const data = entryBytes(buf, e, MAX_MEMBER_BYTES)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, data)
      if (e.mode && e.mode >= 0o600 && e.mode <= 0o777) {
        try {
          chmodSync(target, e.mode)
        } catch {
          // best effort
        }
      }
      files++
      bytes += data.length
    } catch (err) {
      if (err instanceof HttpError) throw err
      pushSkip(e.name, "could not write file")
    }
  }
  return {
    destDir: destAbs,
    files,
    dirs,
    bytes,
    skipped,
    skippedTruncated: skipped.length >= SKIPPED_REPORT_CAP,
  }
}

function finishExtract(
  destAbs: string,
  skipped: SkipRow[],
  skippedTruncated: boolean,
): ExtractResult {
  let files = 0
  let dirs = 0
  let bytes = 0
  const count = (dir: string): void => {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names) {
      const full = join(dir, name)
      let st: Stats | null = null
      try {
        st = lstatSync(full) // never follow links while counting
      } catch {
        st = null
      }
      if (!st || st.isSymbolicLink()) continue
      if (st.isDirectory()) {
        dirs++
        count(full)
      } else if (st.isFile()) {
        files++
        bytes += st.size
      }
    }
  }
  count(destAbs)
  return { destDir: destAbs, files, dirs, bytes, skipped, skippedTruncated }
}

function extractArchive(abs: string, kind: Kind, destAbs: string): ExtractResult {
  if (existsSync(destAbs)) {
    throw new HttpError(409, "destination folder already exists — pick another name", "dest_exists")
  }
  mkdirSync(destAbs, { recursive: true })
  try {
    if (kind === "tar-bz2" || kind === "tar-xz" || kind === "tar-zst") {
      return extractSystemTar(abs, destAbs)
    }
    const buf = readArchiveBuffer(abs)
    const { entries } = readListing(abs, kind, buf)
    return extractEntries(entries, destAbs, buf)
  } catch (err) {
    rmSync(destAbs, { recursive: true, force: true })
    throw err
  }
}

// --------------------------------------------------- incoming (file manager)

/** Shared listing payload for workspace paths (inspect) and opened buffers. */
function listingPayload(abs: string, kind: Kind, buf: Uint8Array | null): string {
  const { entries, systemTar } = readListing(abs, kind, buf)
  let fileCount = 0
  let dirCount = 0
  let totalSize = 0
  let unsafeCount = 0
  for (const e of entries) {
    if (e.isDir) dirCount++
    else if (e.isFile || e.size >= 0) fileCount++
    if (e.size > 0) totalSize += e.size
    if (e.isUnsafe) unsafeCount++
  }
  const entriesTruncated = entries.length > LISTING_MAX_ENTRIES
  const view = entries.slice(0, LISTING_MAX_ENTRIES)
  return JSON.stringify({
    kind,
    kindLabel: KIND_LABELS[kind],
    systemTar,
    fileCount,
    dirCount,
    totalSize,
    unsafeCount,
    entriesTruncated,
    entries: view.map((e) => ({
      name: e.name,
      size: e.size,
      isDir: e.isDir,
      isUnsafe: e.isUnsafe,
      isLink: e.isLink,
      isEncrypted: e.isEncrypted,
    })),
  })
}

// ---------------------------------------------------------------- workspace

interface ArchiveFile {
  path: string
  name: string
  kind: Kind
  kindLabel: string
  size: number
  mtimeMs: number
  supported: boolean
}

function scanArchives(root: string): { archives: ArchiveFile[]; truncated: boolean } {
  const archives: ArchiveFile[] = []
  let truncated = false
  const walk = (dir: string, depth: number): void => {
    if (depth > SCAN_MAX_DEPTH || truncated) return
    let names
    try {
      names = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const d of names) {
      if (archives.length >= SCAN_MAX_FILES) {
        truncated = true
        return
      }
      if (d.isDirectory()) {
        if (!d.name.startsWith(".") && !SKIP_DIRS.has(d.name)) walk(join(dir, d.name), depth + 1)
        continue
      }
      if (!d.isFile()) continue
      const kind = detectKind(d.name)
      if (!kind) continue
      let st
      try {
        st = statSync(join(dir, d.name))
      } catch {
        continue
      }
      archives.push({
        path: relative(root, join(dir, d.name)).split(sep).join("/"),
        name: d.name,
        kind,
        kindLabel: KIND_LABELS[kind],
        size: st.size,
        mtimeMs: st.mtimeMs,
        supported: kind !== "other",
      })
    }
  }
  walk(root, 0)
  archives.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return { archives, truncated }
}

type WorkspaceSettings = { workspace?: string } & Record<string, unknown>

export function workspaceRoot(config: PluginConfigStore): string {
  let raw = ""
  try {
    const doc = config.read<WorkspaceSettings>()
    raw = String(doc?.settings?.workspace ?? "")
  } catch {
    // fall back to the default workspace
  }
  const clean = raw.trim() || DEFAULT_WORKSPACE
  return resolve(clean)
}

// ------------------------------------------------------------------- server

export const app = definePluginServer({
  ui: {
    routes: ["/"],
    html: () => import("./index.html"),
  },

  routes: {
    "GET /api/archives": (ctx) => {
      const root = workspaceRoot(ctx.config)
      let isDir = false
      try {
        isDir = statSync(root).isDirectory()
      } catch {
        isDir = false
      }
      if (!isDir) {
        throw new HttpError(400, "the workspace folder does not exist — check the plugin settings", "bad_workspace")
      }
      return Response.json({ root, ...scanArchives(root) })
    },

    "GET /api/inspect": (ctx) => {
      const rel = ctx.url.searchParams.get("path") ?? ""
      validateRelPath(rel, "path") // syntactic check first — hermetic-safe
      const root = workspaceRoot(ctx.config)
      const abs = resolveInside(root, rel)
      const kind = detectKind(basename(abs)) // extension check before any FS access
      if (!kind) throw new HttpError(400, "not a recognized archive type", "unknown_type")
      if (kind === "other") {
        throw new HttpError(400, "this format is not supported in this version", "unsupported_format")
      }
      statOr404(abs)
      const buf = kind === "tar-bz2" || kind === "tar-xz" || kind === "tar-zst" ? null : readArchiveBuffer(abs)
      return new Response(listingPayload(abs, kind, buf), {
        headers: { "Content-Type": "application/json" },
      })
    },

    "GET /api/entry": (ctx) => {
      let member: { data: Uint8Array; entry: Entry }
      try {
        member = locateMember(ctx, PREVIEW_INFLATE_CAP)
      } catch (err) {
        if (err instanceof HttpError && err.status === 413) {
          // bigger than the preview budget — the client explains how to see it
          return Response.json({ type: "too-large", size: -1 })
        }
        throw err
      }
      const { data, entry } = member
      const bounded = data.subarray(0, PREVIEW_INFLATE_CAP)
      const shown = bounded.subarray(0, PREVIEW_TEXT_BYTES)
      let hasNul = false
      for (let i = 0; i < shown.length; i++) {
        if ((shown[i] ?? 0) === 0) {
          hasNul = true
          break
        }
      }
      const truncated = entry.size > shown.length
      if (!hasNul) {
        try {
          const strict = new TextDecoder("utf-8", { fatal: true })
          const text = strict.decode(shown)
          return Response.json({ type: "text", text, truncated, size: entry.size })
        } catch {
          // not valid UTF-8 — fall through to binary
        }
      }
      return Response.json({ type: "binary", size: entry.size, truncated })
    },

    "GET /api/raw": (ctx) => {
      const member = locateMember(ctx, RAW_IMAGE_BYTES)
      const ext = (member.entry.name.match(/\.[a-z0-9]+$/i)?.[0] ?? "").toLowerCase()
      const mime = IMAGE_MIME[ext]
      if (!mime) throw new HttpError(400, "not an image", "bad_input")
      if (member.entry.size > RAW_IMAGE_BYTES) {
        throw new HttpError(413, "image too large to preview", "too_large")
      }
      return new Response(member.data as unknown as BodyInit, {
        headers: {
          "Content-Type": mime,
          "Cache-Control": "no-store",
          "Content-Security-Policy": "sandbox",
        },
      })
    },

    "POST /api/extract": async (ctx) => {
      const body = await ctx.json<{ path?: unknown; dest?: unknown }>()
      const rel = validateRelPath(String(body.path ?? ""), "path") // syntax first
      const dest = validateRelPath(String(body.dest ?? ""), "dest")
      const root = workspaceRoot(ctx.config)
      const abs = resolveInside(root, rel)
      const destAbs = resolveInside(root, dest)
      statOr404(abs)
      const kind = detectKind(basename(abs))
      if (!kind) throw new HttpError(400, "not a recognized archive type", "unknown_type")
      if (kind === "other") {
        throw new HttpError(400, "this format is not supported in this version", "unsupported_format")
      }
      return Response.json(extractArchive(abs, kind, destAbs))
    },

    "POST /api/shared": async (ctx) => {
      return Response.json(await saveSharedArchive(ctx))
    },
  },

  async selfTest(t) {
    await t.check("archive list requires owner auth", async () => {
      t.assertEqual((await t.fetch("/api/archives")).status, 401)
      t.assertEqual((await t.fetch("/api/archives", { auth: "page" })).status, 403)
    })
    await t.check("path validation runs before any filesystem access", async () => {
      t.assertEqual((await t.fetch("/api/inspect", { auth: "owner" })).status, 400)
      t.assertEqual((await t.fetch("/api/inspect?path=../leak.zip", { auth: "owner" })).status, 403)
      t.assertEqual((await t.fetch("/api/inspect?path=%2Fetc%2Fpasswd", { auth: "owner" })).status, 403)
      t.assertEqual(
        (await t.fetch("/api/extract", { auth: "owner", method: "POST", body: {} })).status,
        400,
      )
      t.assertEqual(
        (
          await t.fetch("/api/extract", {
            auth: "owner",
            method: "POST",
            body: { path: "../a.zip", dest: "out" },
          })
        ).status,
        403,
      )
    })
    await t.check("unknown routes stay 404 for the owner", async () => {
      t.assertEqual((await t.fetch("/api/nope", { auth: "owner" })).status, 404)
    })
  },
})

function locateMember(ctx: PluginRequestContext, cap: number): { data: Uint8Array; entry: Entry } {
  const entryName = ctx.url.searchParams.get("entry") ?? ""
  if (!entryName || entryName.length > 1024) {
    throw new HttpError(400, "entry is required", "bad_input")
  }
  const rel = ctx.url.searchParams.get("path") ?? ""
  validateRelPath(rel, "path")
  const root = workspaceRoot(ctx.config)
  const abs = resolveInside(root, rel)
  const kind = detectKind(basename(abs)) // extension check before any FS access
  if (!kind || kind === "other") {
    throw new HttpError(400, "this format is not supported in this version", "unsupported_format")
  }
  if (kind === "tar-bz2" || kind === "tar-xz" || kind === "tar-zst") {
    throw new HttpError(400, "preview is not available for this format — extract it instead", "no_preview")
  }
  statOr404(abs)
  const buf = readArchiveBuffer(abs)
  const { entries } = readListing(abs, kind, buf)
  const entry = entries.find((e) => e.name === entryName)
  if (!entry) throw new HttpError(404, "entry not found", "not_found")
  if (entry.isDir) throw new HttpError(400, "cannot preview a folder", "bad_input")
  if (entry.isUnsafe) throw new HttpError(403, "unsafe entry — not accessible", "path_escape")
  if (entry.isEncrypted) {
    throw new HttpError(400, "encrypted zip entries are not supported", "unsupported_format")
  }
  if (entry.isLink) {
    throw new HttpError(400, "link entries have no preview", "no_preview")
  }
  return { data: entryBytes(buf, entry, cap), entry }
}

if (import.meta.main) {
  await servePlugin(app)
}
