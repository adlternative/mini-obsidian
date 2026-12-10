---
name: mini-obsidian
description: |
  Read and write the user's Markdown vault with the `mo` CLI (Mini Obsidian): list,
  read, search, create, append, rename notes; query backlinks, links, tags, orphans and
  the link graph; open the desktop/web UI. Use when the user mentions their vault,
  Obsidian/Mini Obsidian notes, note links or backlinks, or wants notes searched,
  written, renamed or linked. Also use when a task needs to file a finding as a note.
license: MIT
metadata:
  version: "0.3.0"
---

# Mini Obsidian (`mo`)

`mo` reads and writes a vault: a plain folder of `.md` files. It works directly on disk,
so no server has to be running. Link resolution uses the same rules as the app
(`lib/core.js`), so backlinks and the graph match what the user sees.

## Setup check

```bash
mo info            # prints vault path + counts; if it errors, pick the vault explicitly
mo info --vault ~/notes
```

Vault lookup order: `--vault` → `$MINI_OBSIDIAN_VAULT` → nearest `.obsidian`/`.mini-obsidian`
ancestor → cwd with notes → bundled `vault/`.

If `mo` is not on PATH: `alias mo='node /path/to/mini-obsidian/bin/mo.js'`
(or `npm link` inside the repo). Every command below takes `--vault <dir>`.

## Commands

| Task | Command |
|---|---|
| List notes | `mo ls [--tree] [--sort=mtime] [--tag=名称] [--limit=n]` |
| Read a note | `mo read <note> [--lines=3:9] [--meta]` |
| Note metadata | `mo read <note> --json` → `{path, content, meta, backlinks, outgoing}` |
| Search contents | `mo search <关键词> [--regex] [--limit=n] [--count]` → `path:line: text` |
| Create | `mo new "标题" [--dir=目录] [--text=内容]`, or pipe stdin |
| Full replace | `mo write <note> --text=内容` |
| Append / prepend | `mo write <note> --text=内容 --append` / `--prepend` |
| Rename (fixes links) | `mo mv <原> <新> [--no-link-update]` |
| Delete | `mo rm <note> --force` (without `--force` it only previews) |
| Outgoing links | `mo links <note>` (`?x` = note not created yet) |
| Backlinks | `mo backlinks <note>` |
| Unresolved links | `mo unresolved` |
| Tags | `mo tags` / `mo tags <标签>` |
| Graph | `mo graph [--format=mermaid\|dot\|json]` |
| Orphans | `mo orphans` |
| Daily note | `mo daily [--date=YYYY-MM-DD]` |
| Stats | `mo info` |
| UI | `mo open [note]` (starts server, opens browser at `?file=`), `mo serve --port=4321` |
| Plugins | `mo plugin ls [-l]`, `mo plugin add <dir> [--enable]`, `mo plugin enable\|disable <id>`, `mo plugin rm <id>`, `mo plugin data <id> [--text=JSON]` |
| Migrate | `mo migrate [--list]`, `mo migrate <src> [--to=dest] [--open]`, `mo migrate --all` |
| Skill maintenance | `mo skill print`, `mo skill install [--target=pi\|claude\|agents\|all]` |

Any command accepts `--json` for machine-readable output. Add `--help` for the full list.

A `<note>` argument accepts a relative path, a path with or without `.md`, or a unique
basename, so `mo read 双向链接` finds `双向链接.md` from any directory.

## Workflows

**Answer a question about the vault:** `mo search "<关键词>"` → `mo read <hit>` →
cite `note.md:line`. Do not paste whole notes; quote the lines that answer.

**File a finding as a note:** `mo new "<标题>" --dir 研究 --text "# 标题\n…"`, then add
`[[相关笔记]]` links. Run `mo backlinks <note>` afterwards to confirm the note is
reachable instead of orphaned.

**Update a note:** read it first, then `mo write … --append` (append is safer than
replace). Never regenerate a note from scratch when the user asked to add.

**Fix or extend link structure:** `mo unresolved` lists links that point at notes nobody
has created; `mo new "<link name>"` creates them; `mo mv` keeps existing links valid.

## Community plugins

Plugins are Obsidian bundles (`manifest.json` + `main.js`) under
`.mini-obsidian/plugins/<id>/`; `.obsidian/plugins/` is read too. Enable state lives in
`.mini-obsidian/community-plugins.json`. In the UI: settings (gear) → 社区插件; plugin
commands appear in the quick switcher after `>`.

Working: commands, ribbon/status bar, settings tabs with `loadData`/`saveData`, vault and
metadataCache access, code-block and markdown post-processors, Notice/Modal/Menu,
requestUrl, Obsidian's DOM helpers. Partial: views mounted in the right sidebar,
Svelte-driven rendering (Calendar panel, Dataview query tables). Missing: CodeMirror
live-preview extensions, `app.internalPlugins`. Desktop-only plugins need the Electron
build (`nodeIntegration` stays off; a whitelisted Node bridge is injected).

When a plugin misbehaves, `mo plugin ls` shows install state and the app's 插件状态 tab
shows the load error with a stack.

## DO / DON'T

- DO read a note before overwriting it (`mo read <note>` first).
- DO prefer `--append` and `mo new`; a full `mo write` replaces the whole file.
- DO use `mo mv` rather than `mv` — plain `mv` breaks every `[[link]]` pointing at the note.
- DO pass `--json` when parsing output in a script.
- DON'T touch `.obsidian/` or `.mini-obsidian/` by hand; config changes go through the UI.
- DON'T edit the same note the user may have open without saying so — the app reloads
  external edits, but unsaved UI edits win.
- DON'T invent note names in answers; check with `mo ls` / `mo search`.

## Ports and processes

`mo open` starts `server.js` in the background on 4321 (override: `--port`). If something
is already listening, it reuses it. The Electron app uses 4399 for its in-process server.
