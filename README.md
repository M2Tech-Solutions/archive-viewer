# Archive Viewer

Browse the compressed archives sitting in your workspace without opening a
terminal. The plugin adds an **Archives** tab to the dashboard that lists the
`.zip`, `.tar`, `.tar.gz`, `.gz`, `.br`, `.tar.bz2`, `.tar.xz` and `.tar.zst`
files it finds, lets you explore their contents like a file explorer, preview
files (text and images), and extract everything into a new folder of the
workspace — safely, with nothing overwritten.

- **Reads in-process**: `.zip` (stored + deflate), `.tar`, `.tar.gz`/`.tgz`,
  `.gz`, `.br` — no external tools needed.
- **Uses the system `tar` tool for `.tar.bz2`, `.tar.xz`, `.tar.zst`** —
  installing the plugin adds the `bzip2`, `xz-utils` and `zstd` packages
  (one idempotent apt command, shown in the install consent) so those formats
  work out of the box.
- **Clear about limits**: `.7z`, `.rar`, `.bz2`, `.xz`, `.zst` single files are
  listed but marked "not supported in this version".
- **Open with / Share destination**: other apps (the file explorer, chat file
  cards) can hand an archive straight to the Archives tab — either a shared
  copy (saved into an "Archives partagées" folder and opened immediately) or
  a direct hand-off: the tab opens beside the file explorer already showing
  that archive, and can also be embedded inline inside another app.
- **Safety**: entries with traversal paths (`../`), links and encrypted zip
  members are never extracted (archives containing links are refused
  outright); extraction only ever creates a NEW folder — anything skipped is
  reported with a reason, capped at 50 rows; archives never leave the desktop
  (no network calls).
- **Opens from file managers**: "Open with Archive Viewer" appears for
  supported archive types — the archive opens straight into the tab (up to
  25 MB; larger ones point you to the Archives tab list).
- **Bilingual**: English/French labels and a guided tour on first open
  (replay it from the Help button in the tab).
- **Caps**: archives up to 512 MB can be inspected; decompressed content is
  capped per entry with a clear message instead of filling memory.

Configure which folder is scanned on the Plugins page (default:
`/home/agent/workspace`).

Privacy: everything runs locally on your desktop; the plugin has no
permissions, stores no secrets, and sends nothing anywhere.
