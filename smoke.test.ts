// Plugin smoke test — `bun test` from the plugin root (ob-plugin doctor runs
// it automatically when *.test.ts files exist). The server checks use a
// zero-port harness with a seeded temp workspace; parser tests are pure.
import { describe, expect, test } from "bun:test"
import { deflateRawSync, gzipSync } from "node:zlib"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  app,
  detectKind,
  gunzipBounded,
  readTar,
  readZip,
  resolveInside,
  unsafeName,
  validateRelPath,
  workspaceRoot,
  zipMemberData,
} from "./server/server.ts"

const manifest = JSON.parse(
  readFileSync(new URL("./open-bot.plugin.json", import.meta.url), "utf8"),
) as {
  id?: unknown
  version?: unknown
  files?: { name: string; source: string }[]
  dashboard?: {
    pages?: { entry?: string }
    tabs?: { id?: string; kind?: string }[]
    commands?: { id?: string; tab?: string; title?: string }[]
    fileHandlers?: { command?: string; mode?: string; extensions?: string[] }[]
    tours?: { id?: string; title?: unknown; source?: string; trigger?: string }[]
  }
}

describe("plugin smoke", () => {
  test("manifest is well-formed", () => {
    expect(manifest.id).toBeString()
    expect(manifest.version).toBeString()
  })

  test("registers the app as an archive reader (command + fileHandlers)", () => {
    const cmd = manifest.dashboard?.commands?.find((c) => c.id === "open-archive")
    expect(cmd?.tab).toBe("archives")
    expect(cmd?.title).toBe("Ouvrir dans Archives")
    const handlers = manifest.dashboard?.fileHandlers ?? []
    expect(handlers.map((h) => h.mode).sort()).toEqual(["open", "send"])
    const EXPECTED_EXTS = [".zip", ".tar", ".tgz", ".gz", ".br", ".tbz2", ".tbz", ".txz", ".tzst"]
    for (const handler of handlers) {
      expect(handler.command).toBe("open-archive")
      expect(handler.extensions).toEqual(EXPECTED_EXTS)
      for (const ext of handler.extensions ?? []) {
        // only genuinely supported kinds may be registered
        expect(detectKind(`x${ext}`)).not.toBeNull()
        expect(detectKind(`x${ext}`)).not.toBe("other")
      }
    }
  })

  test("every declared files[] source exists on disk", () => {
    for (const file of manifest.files ?? []) {
      expect(
        () => readFileSync(new URL(`./${file.source}`, import.meta.url)),
        `files[] source ${file.source} is missing from the checkout`,
      ).not.toThrow()
    }
  })

  test("page server entry is a declared files[] name", () => {
    const entry = manifest.dashboard?.pages?.entry
    expect(entry, "dashboard.pages.entry must be declared").toBeString()
    expect((manifest.files ?? []).some((file) => file.name === entry)).toBe(true)
  })

  test("page server passes framework compatibility checks", async () => {
    const { verifyPluginServer } = await import("@open-bot/plugin-server")
    const report = await verifyPluginServer(app)
    expect(report.ok).toBe(true)
  })
})

// ---------------------------------------------------------------- fixtures

function tarHeader(name: string, size: number, typeflag: number, mode = 0o644): Uint8Array {
  const h = new Uint8Array(512)
  const put = (off: number, s: string) => {
    for (let i = 0; i < s.length && off + i < 512; i++) h[off + i] = s.charCodeAt(i)
  }
  const oct = (n: number, len: number) =>
    n.toString(8).padStart(len - 1, "0") + "\0"
  put(0, name.slice(0, 100))
  put(100, oct(mode, 8))
  put(108, oct(0, 8))
  put(116, oct(0, 8))
  put(124, oct(size, 12))
  put(136, oct(0, 12))
  put(148, " ".repeat(8))
  h[156] = typeflag
  put(257, "ustar\0")
  put(263, "00")
  let sum = 0
  for (let i = 0; i < 512; i++) sum += h[i] ?? 0
  put(148, `${sum.toString(8).padStart(6, "0")}\0 `)
  return h
}

function pad512(data: Uint8Array): Uint8Array {
  const blocks = Math.ceil(data.length / 512) * 512
  const out = new Uint8Array(blocks)
  out.set(data)
  return out
}

function buildTar(
  entries: { name: string; data?: Uint8Array; type?: number }[],
): Uint8Array {
  const parts: Uint8Array[] = []
  for (const e of entries) {
    const type = e.type ?? 0x30
    const data = e.data ?? new Uint8Array(0)
    parts.push(tarHeader(e.name, type === 0x30 || type === 0x4c ? data.length : 0, type))
    if (type === 0x30 || type === 0x4c) parts.push(pad512(data))
  }
  parts.push(new Uint8Array(1024))
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

interface ZipSpec {
  name: string
  data: Uint8Array
  method?: number
  flags?: number
  externalAttr?: number
}

function buildZip(specs: ZipSpec[]): Uint8Array {
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const s of specs) {
    const method = s.method ?? 0
    const comp =
      method === 8 ? deflateRawSync(s.data) : s.data
    const nameBytes = new TextEncoder().encode(s.name)
    const local = new Uint8Array(30 + nameBytes.length + comp.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, s.flags ?? 0x800, true)
    lv.setUint16(8, method, true)
    lv.setUint16(10, 0, true)
    lv.setUint16(12, 0x21, true)
    lv.setUint32(14, 0, true)
    lv.setUint32(18, comp.length, true)
    lv.setUint32(22, s.data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    local.set(comp, 30 + nameBytes.length)
    locals.push(local)
    const c = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(c.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, s.flags ?? 0x800, true)
    cv.setUint16(10, method, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x21, true)
    cv.setUint32(16, 0, true)
    cv.setUint32(20, comp.length, true)
    cv.setUint32(24, s.data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, s.externalAttr ?? 0, true)
    cv.setUint32(42, offset, true)
    c.set(nameBytes, 46)
    centrals.push(c)
    offset += local.length
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, specs.length, true)
  ev.setUint16(10, specs.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  const total = offset + cdSize + 22
  const out = new Uint8Array(total)
  let off = 0
  for (const l of locals) {
    out.set(l, off)
    off += l.length
  }
  for (const c of centrals) {
    out.set(c, off)
    off += c.length
  }
  out.set(eocd, off)
  return out
}

const enc = new TextEncoder()

// ------------------------------------------------------------- unit: helpers

describe("format detection", () => {
  test("detects the supported kinds", () => {
    expect(detectKind("a.zip")).toBe("zip")
    expect(detectKind("b.tar")).toBe("tar")
    expect(detectKind("c.tar.gz")).toBe("tar-gz")
    expect(detectKind("c.tgz")).toBe("tar-gz")
    expect(detectKind("notes.gz")).toBe("gz")
    expect(detectKind("blob.br")).toBe("br")
    expect(detectKind("d.tar.bz2")).toBe("tar-bz2")
    expect(detectKind("e.tar.xz")).toBe("tar-xz")
    expect(detectKind("f.tar.zst")).toBe("tar-zst")
  })

  test("flags known-but-unsupported kinds and ignores everything else", () => {
    expect(detectKind("x.7z")).toBe("other")
    expect(detectKind("x.rar")).toBe("other")
    expect(detectKind("y.bz2")).toBe("other")
    expect(detectKind("readme.md")).toBeNull()
    expect(detectKind("photo.png")).toBeNull()
  })
})

describe("path safety", () => {
  test("entry names that escape are flagged", () => {
    expect(unsafeName("../evil.txt")).toBe(true)
    expect(unsafeName("a/../../evil")).toBe(true)
    expect(unsafeName("/etc/passwd")).toBe(true)
    expect(unsafeName("C:/evil")).toBe(true)
    expect(unsafeName("ok/file.txt")).toBe(false)
    expect(unsafeName("ok.with.dots.txt")).toBe(false)
  })

  test("validateRelPath rejects traversal and absolute paths", () => {
    expect(() => validateRelPath("")).toThrow()
    expect(() => validateRelPath("../leak.zip")).toThrow()
    expect(() => validateRelPath("/etc/passwd")).toThrow()
    expect(() => validateRelPath("a\\b.zip")).toThrow()
    expect(validateRelPath("docs/a.zip")).toBe("docs/a.zip")
  })

  test("resolveInside keeps paths under the root", () => {
    const root = "/tmp/opencode/av-root"
    expect(resolveInside(root, "a/b.zip")).toBe(join(root, "a/b.zip"))
    expect(() => resolveInside(root, "../out")).toThrow()
    expect(() => resolveInside(root, "/etc/passwd")).toThrow()
  })
})

// ------------------------------------------------------------ unit: parsers

describe("tar reader", () => {
  test("lists files, dirs and long names", () => {
    const longName = `deep/${"folder".repeat(15)}/really-long-name.txt`
    const buf = buildTar([
      { name: "hello.txt", data: enc.encode("hello") },
      { name: "sub/", type: 0x35 },
      { name: "sub/inner.txt", data: enc.encode("abc") },
      // GNU long-name entry for the next member
      { name: "././@LongLink", data: enc.encode(longName + "\0"), type: 0x4c },
      { name: "truncated-name", data: enc.encode("x"), type: 0x30 },
    ])
    const { entries } = readTar(buf)
    expect(entries.map((e) => e.name)).toContain("hello.txt")
    expect(entries.map((e) => e.name)).toContain("sub/")
    const inner = entries.find((e) => e.name === "sub/inner.txt")
    expect(inner?.size).toBe(3)
    expect(inner?.isFile).toBe(true)
    expect(entries.some((e) => e.name === longName)).toBe(true)
    const dir = entries.find((e) => e.name === "sub/")
    expect(dir?.isDir).toBe(true)
  })

  test("file members carry their bytes for preview and extraction", () => {
    const buf = buildTar([
      { name: "hello.txt", data: enc.encode("hello") },
      { name: "sub/", type: 0x35 },
    ])
    const { entries } = readTar(buf)
    const hello = entries.find((e) => e.name === "hello.txt")
    expect(hello?.data).toBeDefined()
    expect(new TextDecoder().decode(hello!.data!)).toBe("hello")
    // dirs never carry bytes
    expect(entries.find((e) => e.name === "sub/")?.data).toBeUndefined()
  })

  test("link members are listed but never previewable", async () => {
    const { createPluginTestHarness } = await import("@open-bot/plugin-server")
    const tmp = mkdtempSync(join(tmpdir(), "archive-viewer-tar-"))
    try {
      const buf = buildTar([
        { name: "real.txt", data: enc.encode("content") },
        { name: "alias.txt", type: 0x32, data: new Uint8Array(0) },
      ])
      writeFileSync(join(tmp, "sample.tar"), buf)
      const h = await createPluginTestHarness(app)
      h.seedConfig({ settings: { workspace: tmp } })
      // real member previews
      const entry = await h.fetch("/api/entry?path=sample.tar&entry=real.txt", { auth: "owner" })
      expect(entry.status).toBe(200)
      const body = (await entry.json()) as { type: string; text: string }
      expect(body.type).toBe("text")
      expect(body.text).toBe("content")
      // link member is refused with the no-preview code
      const link = await h.fetch("/api/entry?path=sample.tar&entry=alias.txt", { auth: "owner" })
      expect(link.status).toBe(400)
      expect(((await link.json()) as { code: string }).code).toBe("no_preview")
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test("flags traversal members as unsafe", () => {
    const buf = buildTar([{ name: "../evil.txt", data: enc.encode("x") }])
    const { entries } = readTar(buf)
    expect(entries[0]?.isUnsafe).toBe(true)
  })

  test("applies pax 'x' path overrides", () => {
    const realName = "pax/renamed-with-a-very-long-name.txt"
    const record = `${realName.length + 7} path=${realName}\n`
    const recordBytes = enc.encode(record)
    const header = tarHeader("pax-placeholder", recordBytes.length, 0x78)
    // pax header ('x') followed by the real member whose name it overrides
    const padded = new Uint8Array(Math.ceil(recordBytes.length / 512) * 512)
    padded.set(recordBytes)
    const tail = new Uint8Array(1024)
    const parts = [header, padded, tarHeader("pax-placeholder", 4, 0x30), enc.encode("body"), tail]
    const total = parts.reduce((n, part) => n + part.length, 0)
    const raw = new Uint8Array(total)
    let off = 0
    for (const part of parts) {
      raw.set(part, off)
      off += part.length
    }
    const { entries } = readTar(raw)
    expect(entries.some((e) => e.name === realName && e.size === 4)).toBe(true)
  })

  test("gunzipBounded feeds tar.gz archives", () => {
    const tar = buildTar([{ name: "a.txt", data: enc.encode("gz-flow") }])
    const gz = gzipSync(tar)
    const { entries } = readTar(gunzipBounded(gz, 1024 * 1024))
    expect(entries[0]?.name).toBe("a.txt")
    expect(entries[0]?.size).toBe(7)
  })
})

describe("zip reader", () => {
  test("lists stored and deflated members", () => {
    const buf = buildZip([
      { name: "plain.txt", data: enc.encode("stored") },
      { name: "docs/zipped.txt", data: enc.encode("deflate me ".repeat(20)), method: 8 },
      { name: "empty-dir/", data: new Uint8Array(0) },
    ])
    const { entries } = readZip(buf)
    expect(entries.length).toBe(3)
    const plain = entries.find((e) => e.name === "plain.txt")
    expect(plain?.size).toBe(6)
    const zipped = entries.find((e) => e.name === "docs/zipped.txt")
    expect(zipped?.zip?.method).toBe(8)
    expect(entries.find((e) => e.name === "empty-dir/")?.isDir).toBe(true)
  })

  test("reads member bytes back through the local header", () => {
    const buf = buildZip([
      { name: "plain.txt", data: enc.encode("stored") },
      { name: "docs/z.txt", data: enc.encode("compressed-content"), method: 8 },
    ])
    const { entries } = readZip(buf)
    const plain = entries.find((e) => e.name === "plain.txt")
    const z = entries.find((e) => e.name === "docs/z.txt")
    expect(new TextDecoder().decode(zipMemberData(buf, plain!, 1024))).toBe("stored")
    expect(new TextDecoder().decode(zipMemberData(buf, z!, 1024))).toBe("compressed-content")
  })

  test("rejects non-zip buffers", () => {
    expect(() => readZip(enc.encode("definitely not a zip"))).toThrow()
  })
})

// ------------------------------------------------------------- unit: extract

describe("workspace root", () => {
  test("falls back to the default workspace when no setting exists", () => {
    const fake = {
      read: () => ({ settings: {}, language: "en", vault: {} }),
    } as unknown as Parameters<typeof workspaceRoot>[0]
    expect(workspaceRoot(fake)).toBe("/home/agent/workspace")
    const configured = {
      read: () => ({ settings: { workspace: "/tmp/opencode/custom" }, language: "fr", vault: {} }),
    } as unknown as Parameters<typeof workspaceRoot>[0]
    expect(workspaceRoot(configured)).toBe("/tmp/opencode/custom")
  })
})

describe("extraction", () => {
  test("writes safe members and skips traversal members", async () => {
    const { extractEntries } = await import("./server/server.ts")
    const tmp = mkdtempSync(join(tmpdir(), "archive-viewer-test-"))
    try {
      const buf = buildZip([
        { name: "docs/ok.txt", data: enc.encode("fine") },
        { name: "../evil.txt", data: enc.encode("bad") },
        { name: "sym/", data: new Uint8Array(0) },
      ])
      const { entries } = readZip(buf)
      const dest = join(tmp, "out")
      const res = extractEntries(entries, dest, buf)
      expect(res.files).toBe(1)
      expect(readFileSync(join(dest, "docs/ok.txt"), "utf8")).toBe("fine")
      expect(res.skipped.map((s) => s.name)).toContain("../evil.txt")
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test("tar.gz members extract through their carried bytes", async () => {
    const { extractEntries, gunzipBounded } = await import("./server/server.ts")
    const tar = buildTar([{ name: "deep/inner.txt", data: enc.encode("gz-body") }])
    const gz = gzipSync(tar)
    const { entries } = readTar(gunzipBounded(gz, 1024 * 1024))
    const tmp = mkdtempSync(join(tmpdir(), "archive-viewer-tgz-"))
    try {
      const res = extractEntries(entries, join(tmp, "out"), gz)
      expect(res.files).toBe(1)
      expect(readFileSync(join(tmp, "out/deep/inner.txt"), "utf8")).toBe("gz-body")
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

// -------------------------------------------------------- server integration

describe("page server", () => {
  test("auth and input validation run before filesystem access", async () => {
    const { createPluginTestHarness } = await import("@open-bot/plugin-server")
    const h = await createPluginTestHarness(app)
    expect((await h.fetch("/api/archives")).status).toBe(401)
    expect((await h.fetch("/api/archives", { auth: "page" })).status).toBe(403)
    expect((await h.fetch("/api/inspect", { auth: "owner" })).status).toBe(400)
    expect((await h.fetch("/api/inspect?path=../leak.zip", { auth: "owner" })).status).toBe(403)
    expect((await h.fetch("/api/inspect?path=%2Fetc%2Fpasswd", { auth: "owner" })).status).toBe(403)
    expect(
      (await h.fetch("/api/extract", { auth: "owner", method: "POST", body: {} })).status,
    ).toBe(400)
    expect(
      (
        await h.fetch("/api/extract", {
          auth: "owner",
          method: "POST",
          body: { path: "../a.zip", dest: "out" },
        })
      ).status,
    ).toBe(403)
    expect((await h.fetch("/api/nope", { auth: "owner" })).status).toBe(404)
  })

  test("archives and inspect serve a seeded temp workspace", async () => {
    const { createPluginTestHarness } = await import("@open-bot/plugin-server")
    const tmp = mkdtempSync(join(tmpdir(), "archive-viewer-ws-"))
    try {
      const buf = buildZip([{ name: "inner/notes.txt", data: enc.encode("hi") }])
      writeFileSync(join(tmp, "sample.zip"), buf)
      const tar = buildTar([{ name: "b.txt", data: enc.encode("bee") }])
      writeFileSync(join(tmp, "sample.tar.gz"), gzipSync(tar))
      const { mkdirSync } = await import("node:fs")
      const nested = join(tmp, "sub")
      mkdirSync(nested)
      writeFileSync(join(nested, "nested.zip"), buildZip([{ name: "n.txt", data: enc.encode("n") }]))
      const h = await createPluginTestHarness(app)
      h.seedConfig({ settings: { workspace: tmp } })
      const list = await h.fetch("/api/archives", { auth: "owner" })
      expect(list.status).toBe(200)
      const body = (await list.json()) as { archives: { path: string; kind: string }[] }
      expect(body.archives.map((a) => a.path).sort()).toEqual([
        "sample.tar.gz",
        "sample.zip",
        "sub/nested.zip",
      ])
      const inspect = await h.fetch("/api/inspect?path=sample.zip", { auth: "owner" })
      expect(inspect.status).toBe(200)
      const listing = (await inspect.json()) as {
        fileCount: number
        entries: { name: string; size: number }[]
      }
      expect(listing.fileCount).toBe(1)
      expect(listing.entries[0]?.name).toBe("inner/notes.txt")
      expect(listing.entries[0]?.size).toBe(2)
      const entry = await h.fetch(
        "/api/entry?path=sample.zip&entry=inner%2Fnotes.txt",
        { auth: "owner" },
      )
      expect(entry.status).toBe(200)
      const preview = (await entry.json()) as { type: string; text: string }
      expect(preview.type).toBe("text")
      expect(preview.text).toBe("hi")
      const bigName = "inner/big.txt"
      const bigBuf = buildZip([{ name: bigName, data: enc.encode("a".repeat(200_000)), method: 8 }])
      writeFileSync(join(tmp, "big.zip"), bigBuf)
      const bigRes = await h.fetch(
        `/api/entry?path=big.zip&entry=${encodeURIComponent(bigName)}`,
        { auth: "owner" },
      )
      expect(bigRes.status).toBe(200)
      const big = (await bigRes.json()) as { type: string; text: string; truncated: boolean }
      expect(big.type).toBe("text")
      expect(big.truncated).toBe(true)
      expect(big.text.length).toBeLessThanOrEqual(128 * 1024)
      expect(big.text.endsWith("aaa")).toBe(true)
      const extract = await h.fetch("/api/extract", {
        auth: "owner",
        method: "POST",
        body: { path: "sample.zip", dest: "sample-out" },
      })
      expect(extract.status).toBe(200)
      const res = (await extract.json()) as { files: number; destDir: string }
      expect(res.files).toBe(1)
      expect(readFileSync(join(tmp, "sample-out/inner/notes.txt"), "utf8")).toBe("hi")
      const again = await h.fetch("/api/extract", {
        auth: "owner",
        method: "POST",
        body: { path: "sample.zip", dest: "sample-out" },
      })
      expect(again.status).toBe(409)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

// --------------------------------------------------- file-manager hand-off

describe("file-manager hand-off", () => {
  test("shared copies: sanitized save, collision naming, normal-route flow", async () => {
    const { createPluginTestHarness } = await import("@open-bot/plugin-server")
    const tmp = mkdtempSync(join(tmpdir(), "archive-viewer-shared-"))
    const h = await createPluginTestHarness(app)
    try {
      h.seedConfig({ settings: { workspace: tmp } })
      expect((await h.fetch("/api/shared", { method: "POST" })).status).toBe(401)
      expect((await h.fetch("/api/shared", { auth: "page", method: "POST" })).status).toBe(403)

      const post = (name: string, body: Uint8Array): Promise<Response> =>
        h.fetch(`/api/shared?name=${encodeURIComponent(name)}`, {
          auth: "owner",
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body,
        })

      const good = buildZip([{ name: "inner/notes.txt", data: enc.encode("hi") }])
      const first = await post("sub/../../evil.zip", good)
      expect(first.status).toBe(200)
      const saved = (await first.json()) as { path: string; name: string; size: number }
      expect(saved.path).toBe("Archives partagées/evil.zip")
      expect(saved.name).toBe("evil.zip")
      expect(saved.size).toBe(good.length)
      expect(readFileSync(join(tmp, "Archives partagées", "evil.zip")).equals(Buffer.from(good))).toBe(true)

      // the saved copy flows through the normal routes
      const list = await h.fetch("/api/archives", { auth: "owner" })
      const body = (await list.json()) as { archives: { path: string }[] }
      expect(body.archives.map((a) => a.path)).toContain("Archives partagées/evil.zip")
      const inspect = await h.fetch(
        `/api/inspect?path=${encodeURIComponent("Archives partagées/evil.zip")}`,
        { auth: "owner" },
      )
      expect(inspect.status).toBe(200)
      const listing = (await inspect.json()) as { fileCount: number }
      expect(listing.fileCount).toBe(1)

      // same-name shares get collision-safe names
      const second = await post("evil.zip", good)
      expect(second.status).toBe(200)
      expect(((await second.json()) as { path: string }).path).toBe(
        "Archives partagées/evil (2).zip",
      )

      // hostile inputs are refused without keeping broken files
      expect((await post("movie.7z", enc.encode("whatever"))).status).toBe(400)
      expect((await post("empty.zip", new Uint8Array(0))).status).toBe(400)
      expect((await post("broken.zip", enc.encode("definitely not a zip"))).status).toBe(400)
      expect(existsSync(join(tmp, "Archives partagées", "movie.7z"))).toBe(false)
      expect(existsSync(join(tmp, "Archives partagées", "broken.zip"))).toBe(false)
    } finally {
      await h.close()
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test("client routes hand-offs to the shared-save flow and mirrors the manifest", () => {
    const src = readFileSync(new URL("./server/app.ts", import.meta.url), "utf8")
    expect(src).toContain("window.openbot?.onInput")
    expect(src).toContain("api/shared?name=")
    expect((src.match(/onInput\?\?/g) ?? []).length).toBeLessThanOrEqual(1)
    for (const ext of [".zip", ".tar", ".tgz", ".gz", ".br", ".tbz2", ".tbz", ".txz", ".tzst"]) {
      expect(src).toContain(`"${ext}"`)
    }
  })

  test("client receives app hand-offs (params + onOpen) and embeds compactly", () => {
    const src = readFileSync(new URL("./server/app.ts", import.meta.url), "utf8")
    // one funnel for boot params and live apps.onOpen deliveries
    expect(src).toContain("openFromParams(ob.context.params)")
    expect(src).toContain("void openFromParams(ev?.params ?? null)")
    expect(src.match(/apps\?\.onOpen/g)?.length).toBe(1)
    // strict workspace confinement of host-verified file paths
    expect(src).toContain('startsWith("filepath:")')
    expect(src).toContain("relFromFilePath(file, S.root)")
    expect(src).toContain('toast(t("errEscape"))')
    // re-delivery of the selected archive never refetches
    expect(src).toContain("if (S.selected === rel) return")
    // embedded chrome rule ships with the stylesheet
    const css = readFileSync(new URL("./server/styles.css", import.meta.url), "utf8")
    expect(css).toContain('body[data-embedded="true"] .topbar')
    expect(css).toContain('body[data-embedded="true"] #list-pane')
    // desktop overflow containment: the flex chain scrolls the tree inside the pane
    expect(css).toContain("@media (min-width: 701px)")
    expect(css).toContain("#detail-body {\n    min-height: 0;")
    expect(css).toContain("#detail-content {\n    min-height: 0;")
  })
})

describe("guided tour", () => {
  const tour = JSON.parse(readFileSync(new URL("./tour.json", import.meta.url), "utf8")) as {
    id?: unknown
    version?: unknown
    title?: unknown
    steps?: {
      id?: unknown
      page?: unknown
      target?: unknown
      title?: unknown
      description?: unknown
    }[]
  }

  test("tour id, version and trigger are declared in the manifest", () => {
    const tours = manifest.dashboard?.tours ?? []
    expect(tours.length).toBeGreaterThan(0)
    const declared = tours.find((tr) => tr.id === tour.id)
    expect(declared).toBeDefined()
    expect(declared?.source).toBe("tour.json")
    expect(declared?.trigger).toBe("first-open")
    expect(tour.version).toBeGreaterThanOrEqual(1)
  })

  test("every step is bilingual and grounded on the app tab", () => {
    const ids = new Set<string>()
    for (const step of tour.steps ?? []) {
      expect(typeof step.id).toBeString()
      expect(ids.has(step.id as string)).toBe(false)
      ids.add(step.id as string)
      expect(step.page).toBe("app:archives")
      expect(typeof step.target).toBeString()
      for (const field of ["title", "description"] as const) {
        const value = step[field] as { en?: unknown; fr?: unknown } | undefined
        expect(typeof value?.en).toBe("string")
        expect(typeof value?.fr).toBe("string")
        expect((value?.en as string).length).toBeGreaterThan(0)
        expect((value?.fr as string).length).toBeGreaterThan(0)
      }
    }
    expect(ids.size).toBeGreaterThanOrEqual(4)
  })

  test("every tour target exists as a data-ob-tour attribute in the UI", () => {
    const html = readFileSync(new URL("./server/index.html", import.meta.url), "utf8")
    for (const step of tour.steps ?? []) {
      expect(html).toContain(`data-ob-tour="${step.target}"`)
    }
  })

  test("the app tab is declared", () => {
    const tabs = manifest.dashboard?.tabs ?? []
    expect(tabs.some((tab) => tab.id === "archives" && tab.kind === "app")).toBe(true)
  })
})
