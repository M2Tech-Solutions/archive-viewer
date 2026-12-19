# Configuring archive-viewer with the user

`archive-viewer` gives the dashboard an **Archives** tab that lists the
compressed archives found in a folder on this desktop, previews their
contents, and extracts them into new folders. It works offline and needs no
API key, no account, and no vault key.

## What this plugin needs

- One folder to scan for archives. The default (`/home/agent/workspace`)
  works out of the box — nothing to configure unless the user keeps archives
  elsewhere.

## Settings

Change on the dashboard Plugins page (or
`ob-plugin settings archive-viewer KEY=value`).

| key | type | default | what to ask the user |
| --- | ---- | ------- | -------------------- |
| workspace | string | /home/agent/workspace | "Which folder should the Archives tab scan? It must be an absolute path on this desktop." Pick a folder the user actually stores archives in (for example their workspace or a Downloads-style folder). |

No vault keys — the plugin never stores or reads secrets.

## Language

The dashboard's language (Config page → Langue) arrives automatically — the
`language` field in `~/.config/open-bot/plugin-archive-viewer.json` and the
`x-open-bot-language` header on every proxied request (`?lang=` rides the
app frame URL for client-side reads). The tab ships bilingual English/French
labels; no configuration needed.

## Walkthrough

1. Ask which folder should be scanned (skip if `/home/agent/workspace` fits).
2. Set it with `ob-plugin settings archive-viewer workspace=/absolute/path`
   or on the Plugins page.
3. Open the **Archives** tab in the dashboard.

## Verify

- The Archives tab lists the archives present in the chosen folder (kind,
  size, date). Click one: the file tree opens; "Extract all" creates a new
  folder next to the archive with its contents.
- Sharing an archive from another app (for example the file explorer's
  "Share a copy", or a host "Open with" on a `.zip`) lands in this tab: the
  file is saved under "Archives partagées" in the scanned folder and opened
  right away. Unsupported kinds (`.7z`, `.rar`…) are refused with a clear
  message and nothing is written.
- If the tab says the workspace folder does not exist, the configured path is
  wrong or missing — re-check the setting value.

## Troubleshooting

- Empty list: the folder has no archives (or only unsupported ones like
  `.7z`/`.rar`, which are shown but marked unsupported) — drop a `.zip` or
  `.tar` file in the folder and click Refresh.
- Large archives: inspection is capped (512 MB archive, per-entry decompress
  cap) with a clear message; extract in a conversation with the assistant
  instead.
- `.tar.bz2`, `.tar.xz`, `.tar.zst` go through the system `tar` tool — the
  install adds the `bzip2`, `xz-utils` and `zstd` packages automatically
  (see the consent prompt / `~/.open-bot/plugin-init/archive-viewer.log`).
  If those kinds still fail, check that the packages are installed
  (`which bzip2 xz zstd`) — the plugin then refuses them with a clear
  message instead of crashing.
