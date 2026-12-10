# Mini Obsidian

English | [简体中文](README.zh-CN.md)

A minimal, local-first Markdown knowledge base and Obsidian-compatible desktop/web/CLI workspace.

A **vault** is just a plain folder of `.md` files — no proprietary database, zero runtime dependencies for the server and CLI, and a clean separation of config into `.mini-obsidian/` so pointing it at an existing Obsidian vault never touches `.obsidian/`.

## Features

- **Desktop App (Electron)** + **Web App (zero dependencies)** + **CLI (`mo`)** + **Agent Skill**
- **MetadataCache & Link Graph**: parses `[[wikilinks]]`, `![[embeds]]`, `#tags`, headings, and YAML frontmatter into `resolvedLinks` / `unresolvedLinks` tables (shared between UI and CLI via `lib/core.js`).
- **Obsidian Link Resolution**: case-insensitive basename matching, same-folder tie-breaking, click unresolved links to create notes, rename notes while automatically rewriting `[[links]]` across the vault.
- **Edit / Split / Reading Modes** with `[[` wikilink autocomplete, tabs, full-text search, quick switcher (`Ctrl/Cmd+P`), daily notes, force-directed graph (`Ctrl/Cmd+G`), light/dark themes, outline & word count.
- **Community Plugin Compatibility (Experimental)**: runs Obsidian community plugins (including **Obsidian Git** for commit/pull/push/history/source control).

## Quick Start

Requires **Node.js 18+**.

### Option 1: Desktop App (Electron, recommended — needed for `obsidian-git` & Node plugins)

```bash
git clone https://github.com/adlternative/mini-obsidian.git
cd mini-obsidian

npm install
npm start
```

Optional flags / env:

```bash
npm start -- --vault=/path/to/notes   # open any folder of Markdown files
MINI_OBSIDIAN_PORT=4500 npm start     # custom internal port (default: 4399)
```

### Option 2: Web Mode (zero dependencies, no `npm install` needed)

```bash
cd mini-obsidian
node server.js                        # opens on http://127.0.0.1:4321
node server.js /path/to/notes         # specify a vault folder
PORT=8080 node server.js              # custom port
```

On first launch against an empty folder, demo notes are seeded automatically.
Settings are stored in `.mini-obsidian/` and will not overwrite `.obsidian/`.

## Migrate from Obsidian (One-Click)

Both the UI and CLI can migrate your existing Obsidian vaults non-destructively (never modifies or deletes `.obsidian/`):

- **UI**: **Settings (gear icon) → 从 Obsidian 迁移** auto-discovers your local Obsidian vaults from Obsidian's registry, shows note/plugin/Git counts, and lets you either **migrate in-place & open** (writes `.mini-obsidian/`) or **import into the current vault**.
- **CLI**:

```bash
mo migrate --list                          # discover all local Obsidian vaults
mo migrate /path/to/obsidian-vault         # migrate config + plugins (+ data.json) in-place into .mini-obsidian/
mo migrate /path/to/obsidian-vault --to ~/mini-notes --open   # copy notes, .git, config & plugins to a new folder
mo migrate --all                           # migrate all discovered Obsidian vaults in-place
```

What gets migrated: theme (`appearance.json`), daily notes folder/format (`daily-notes.json`), community plugins + `data.json` + enabled list (`community-plugins.json`), and `.git/` (when copying to a new folder).

## CLI (`mo`)

Operate directly on `.md` files on disk without starting a server:

```bash
npm link   # or: alias mo='node /path/to/mini-obsidian/bin/mo.js'

mo ls [--tree] [--sort=mtime] [--tag=name]          # list notes
mo read <note> [--meta] [--lines=3:9]               # read note or metadata
mo search <query> [--regex] [--count]               # full-text search (path:line: text)
mo new <title> [--dir=sub] [--text=content]         # create note (or pipe stdin)
mo write <note> --text=content [--append|--prepend] # write / append
mo mv <from> <to>                                   # rename and rewrite [[links]]
mo rm <note> --force                                # delete (dry-run without --force)
mo links <note> / mo backlinks <note>               # outgoing / backlinks
mo tags [tag] / mo unresolved / mo orphans          # tags, broken links, isolated notes
mo graph [--format=mermaid|dot|json]                # link graph
mo daily [--date=YYYY-MM-DD]                        # open or create daily note
mo info                                             # vault stats
mo open [note] / mo serve [--port=4321]             # launch Web UI (jumps to ?file=)
mo init [dir]                                       # initialize a new vault
```

- Every command supports `--json` for scripts and agents.
- `<note>` accepts a relative path, path with/without `.md`, or unique basename.
- Vault discovery order: `--vault` → `$MINI_OBSIDIAN_VAULT` → nearest ancestor with `.obsidian` / `.mini-obsidian` → current directory (if it contains notes) → bundled `vault/`.
- Link resolution is shared with the UI via `lib/core.js`, so `mo backlinks` and `mo graph` match the app.

## Agent Skill

`skill/SKILL.md` provides structured instructions so coding agents (Pi, Claude Code, etc.) can safely read, search, edit, and link your vault:

```bash
mo skill install                      # installs to ~/.pi/agent/skills, ~/.claude/skills, ~/.agents/skills
mo skill install --target=pi          # or target one: pi | claude | agents
mo skill install --dir=/path/to/skills
mo skill print                        # print SKILL.md
```

## Community Plugins (Experimental)

Place plugin folders (`manifest.json` + `main.js`, optional `styles.css`) under `.mini-obsidian/plugins/<id>/`, or install via CLI:

```bash
mo plugin add /path/to/plugin-dir --enable
mo plugin ls
mo plugin enable <id> / mo plugin disable <id>
mo plugin rm <id>
```

It also discovers plugins in `.obsidian/plugins/` when pointed at an existing Obsidian vault (new installs always write to `.mini-obsidian/plugins/`).
Enable/disable in **Settings (gear icon) → 社区插件**, and run plugin commands via `Ctrl/Cmd+P` then typing `>`.

Mini Obsidian provides a hand-written `obsidian` API shim (`public/plugin-api.js`) plus `@codemirror/*` / `@lezer/*` stubs and `Electron` allowlisted Node module access (`electron-preload.js`).

### Verified with **Obsidian Git** (`obsidian-git`)

Tested against the real `Vinzent03/obsidian-git` release in desktop mode with a Git-backed vault:
- Native `git` CLI via `simple-git` (branch bar, status bar, `Commit-and-sync`, `Pull`, `Push`, `Fetch`, `List changed files`, `Switch branch`)
- Source Control sidebar (`Staged Changes` / `Changes` / `Recently Pulled Files`), History view, and declarative `PluginSettingTab` (all settings rendered)
- Auto-backup timers & `Prompt`/`FuzzySuggestModal`

> Note: `obsidian-git` uses native `git` (`child_process`), so **Desktop mode (`npm start`)** is required for full Git sync.

### Supported vs. Not Supported

- **Supported**: `Plugin` lifecycle, `addCommand` (`callback`/`checkCallback`/`editorCallback`), ribbon & status bar, `SettingTab` (classic & declarative `getSettingDefinitions`), `loadData`/`saveData`, `Vault` / `MetadataCache` / `Workspace` core APIs, `MarkdownPostProcessor` / `MarkdownCodeBlockProcessor`, `Notice` / `Modal` / `SuggestModal` / `FuzzySuggestModal` / `Menu`, `requestUrl` (via local proxy), Obsidian DOM helpers.
- **Not supported**: CodeMirror 6 live-preview editor extensions (the editor is a `<textarea>`), `app.internalPlugins`, Canvas, Sync/Publish, and some plugins relying on internal Obsidian APIs (e.g. Calendar's daily-note internal plugin lookup or Dataview's query table renderer).

Try the bundled minimal plugin:

```bash
mo plugin add examples/plugin-hello --enable
```

## Packaging

Build a macOS `.dmg` installer (output in `dist/`):

```bash
npm install
npm run dist         # Apple Silicon (arm64)
npm run dist -- x64  # Intel Mac
```

On first launch, the packaged app initializes a demo vault in `~/Library/Application Support/mini-obsidian/vault` (override with `--vault=`).

## Shortcuts

| Key | Action |
|---|---|
| `Ctrl/Cmd+P` | Quick switcher / create note / `>` plugin commands |
| `Ctrl/Cmd+N` | New note |
| `Ctrl/Cmd+G` | Graph view |
| `Ctrl/Cmd+E` | Cycle Reading → Edit → Split mode |
| `Ctrl/Cmd+S` | Save immediately |
| `Ctrl/Cmd+Shift+F` | Search vault |

## Security Note

The local HTTP server binds to `127.0.0.1` by default (set `HOST=0.0.0.0` only if you intentionally want LAN access). In desktop mode, navigation is locked to `localhost`, and community plugins run in-process with local vault/Node access — only install plugins you trust.

## Project Layout

```
electron-main.js     Electron main process (hiddenInset title bar, locked localhost nav)
electron-preload.js  Allowlisted Node/Electron bridge for desktop plugins
server.js            Zero-dep HTTP + SSE file-watch vault server
bin/mo.js            CLI (`mo`)
lib/core.js          Shared Markdown metadata parser + Obsidian link-resolution rules
lib/vault.js         Disk vault operations (discover, read/write, rename + link rewrite)
lib/plugins.js       Community plugin discovery, install/remove, data.json
lib/migrate.js       One-click non-destructive migration from Obsidian vaults
skill/SKILL.md       Agent skill definition
examples/plugin-hello/  Minimal example Obsidian plugin
public/              Frontend workspace (app.js, markdown.js, metadata.js, graph.js, plugin-api.js, plugins.js)
test/core.test.js    Zero-dep test suite (`npm test`)
```

## License

MIT © [ZheNing Hu](mailto:adlternative@gmail.com)
