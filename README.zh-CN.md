# Mini Obsidian

[English](README.md) | 简体中文

一个轻量、本地优先的 Markdown 知识库，兼容 Obsidian 仓库格式、常用交互与社区插件（桌面版 / Web 版 / CLI / Agent Skill）。

**仓库（Vault）就是普通的 `.md` 文件夹**——没有私有数据库，服务端和 CLI 零第三方运行时依赖；配置保存在 `.mini-obsidian/`，指向现有 Obsidian 仓库时不会破坏原有的 `.obsidian/`。

## 特性

- **Electron 桌面版** + **零依赖 Web 版** + **CLI（`mo`）** + **Agent Skill**
- **MetadataCache 与关系图谱**：解析 `[[双向链接]]`、`![[嵌入]]`、`#标签`、标题与 YAML frontmatter，生成与 Obsidian 一致的 `resolvedLinks` / `unresolvedLinks` 表（前端与 CLI 共用 `lib/core.js`）。
- **Obsidian 链接解析规则**：大小写不敏感按文件名匹配、同目录消歧优先；点击未创建链接自动新建笔记；重命名笔记时自动改写全仓库引用它的 `[[链接]]`。
- **阅读 / 双栏 / 源码模式**：支持 `[[` 自动补全、多标签页、全文搜索、快速切换（`Ctrl/Cmd+P`）、日记、力导向关系图谱（`Ctrl/Cmd+G`）、深浅主题、大纲与字数统计。
- **社区插件兼容（实验性）**：支持加载 Obsidian 社区插件（已实测支持 **Obsidian Git** 完成 commit / pull / push / 历史记录 / Source Control 面板）。

## 快速开始

要求：**Node.js 18+**。

### 方式一：Electron 桌面版（推荐，运行 `obsidian-git` 等 Node 插件需要）

```bash
git clone https://github.com/adlternative/mini-obsidian.git
cd mini-obsidian

npm install
npm start
```

可选参数与环境变量：

```bash
npm start -- --vault=/path/to/notes   # 指定任意 Markdown 文件夹作为仓库
MINI_OBSIDIAN_PORT=4500 npm start     # 更换内部端口（默认 4399）
```

### 方式二：Web 版（零安装，不需要 `npm install`）

```bash
cd mini-obsidian
node server.js                        # 打开 http://127.0.0.1:4321
node server.js /path/to/notes         # 指定仓库文件夹
PORT=8080 node server.js              # 更换端口
```

首次指向空文件夹会自动生成几篇中文演示笔记。配置保存在 `.mini-obsidian/`，不会碰 `.obsidian/`。

## 一键从 Obsidian 迁移

支持在界面和命令行中无损迁移现有 Obsidian 仓库（绝不修改或删除原 `.obsidian/`）：

- **界面**：左下角齿轮 → **从 Obsidian 迁移**，自动扫描本机 Obsidian 已注册的仓库（显示笔记数、插件数、Git 状态），支持一键**迁移并打开**（原地生成 `.mini-obsidian/`）或**导入到当前仓库**。
- **命令行**：

```bash
mo migrate --list                          # 自动发现本机 Obsidian 仓库
mo migrate /path/to/obsidian-vault         # 原地迁移配置与插件（含 data.json）到 .mini-obsidian/
mo migrate /path/to/obsidian-vault --to ~/mini-notes --open   # 复制全量笔记、.git、配置与插件到新目录
mo migrate --all                           # 一键原地迁移所有已发现的 Obsidian 仓库
```

迁移内容：深浅主题（`appearance.json`）、日记目录与格式（`daily-notes.json`）、社区插件目录 + `data.json` + 启用列表（`community-plugins.json`），复制到新目录时默认保留 `.git/`。

## CLI（`mo`）

直接读写磁盘上的 `.md` 文件，无需启动服务：

```bash
npm link   # 或：alias mo='node /path/to/mini-obsidian/bin/mo.js'

mo ls [--tree] [--sort=mtime] [--tag=标签]          # 列出笔记
mo read <笔记> [--meta] [--lines=3:9]               # 读取正文或元数据
mo search <关键词> [--regex] [--count]              # 全文搜索（path:line: 文本）
mo new <标题> [--dir=目录] [--text=内容]            # 新建笔记（也支持 stdin）
mo write <笔记> --text=内容 [--append|--prepend]    # 覆盖 / 追加写入
mo mv <原> <新>                                     # 重命名并自动更新 [[链接]]
mo rm <笔记> --force                                # 删除（不加 --force 仅预演）
mo links <笔记> / mo backlinks <笔记>               # 出链 / 反链
mo tags [标签] / mo unresolved / mo orphans         # 标签、未创建链接、孤立笔记
mo graph [--format=mermaid|dot|json]                # 关系图谱
mo daily [--date=YYYY-MM-DD]                        # 打开或创建当日日记
mo info                                             # 仓库统计
mo open [笔记] / mo serve [--port=4321]             # 启动 Web 界面（?file= 定位）
mo init [目录]                                      # 初始化新仓库
```

- 所有命令均支持 `--json`，方便脚本和 Agent 调用。
- `<笔记>` 支持相对路径、带/不带 `.md`、或唯一文件名（basename）。
- 仓库自动查找顺序：`--vault` → `$MINI_OBSIDIAN_VAULT` → 向上查找 `.obsidian`/`.mini-obsidian` → 当前目录（含笔记时）→ 内置 `vault/`。
- 链接解析逻辑与界面共用 `lib/core.js`，命令行和界面结果一致。

## Agent Skill

`skill/SKILL.md` 为编码 Agent（Pi / Claude Code 等）提供安全读写笔记库的操作规范：

```bash
mo skill install                      # 安装到 ~/.pi/agent/skills、~/.claude/skills、~/.agents/skills
mo skill install --target=pi          # 单独安装：pi | claude | agents
mo skill install --dir=/path/to/skills
mo skill print                        # 查看内容
```

## 社区插件（实验性）

将插件目录（`manifest.json` + `main.js`，可选 `styles.css`）放到 `.mini-obsidian/plugins/<id>/`，或使用 CLI 安装：

```bash
mo plugin add /path/to/plugin-dir --enable
mo plugin ls
mo plugin enable <id> / mo plugin disable <id>
mo plugin rm <id>
```

指向已有 Obsidian 仓库时也会自动读取 `.obsidian/plugins/`（新安装默认写入 `.mini-obsidian/plugins/`）。
界面入口：左下角齿轮 → **社区插件**；插件注册的命令可在 `Ctrl/Cmd+P` 后输入 `>` 执行。

通过手写 `obsidian` 模块垫片（`public/plugin-api.js`）、`@codemirror/*` / `@lezer/*` 兼容层，以及桌面端白名单 Node 桥（`electron-preload.js`）运行社区插件。

### 已实测：**Obsidian Git**（`obsidian-git`）

使用原版 `Vinzent03/obsidian-git` 在桌面端连接真实 Git 仓库实测通过：
- 通过原生 `git`（`simple-git`）运行：状态栏当前分支、变更计数、`Commit-and-sync`、`Pull`、`Push`、`Fetch`、`List changed files`、`Switch branch`
- 右侧边栏 Source Control 面板（`Staged Changes` / `Changes` / `Recently Pulled Files`）、History 历史面板、完整设置项（72 项设置均正常渲染）
- 定时自动备份与交互弹窗（`SuggestModal` / `FuzzySuggestModal`）

> 提示：`obsidian-git` 需要调用系统 `git`，请使用**桌面版（`npm start`）**。

### 兼容范围说明

- **已支持**：`Plugin` 生命周期、`addCommand`（`callback`/`checkCallback`/`editorCallback`）、Ribbon 图标与状态栏、`SettingTab`（含声明式 `getSettingDefinitions`）、`loadData`/`saveData`、`Vault` / `MetadataCache` / `Workspace` 常用 API、`MarkdownPostProcessor` / `MarkdownCodeBlockProcessor`、`Notice` / `Modal` / `SuggestModal` / `FuzzySuggestModal` / `Menu`、`requestUrl`（本地代理绕 CORS）、Obsidian DOM 扩展方法。
- **暂不支持**：CodeMirror 6 实时预览与行内扩展（编辑器目前是 `<textarea>`）、`app.internalPlugins`、Canvas、Sync/Publish，以及强依赖特定内部接口的视图（如 Calendar 日历视图、Dataview 查询表格）。

可先用内置示例插件体验：

```bash
mo plugin add examples/plugin-hello --enable
```

## 打包分发

构建 macOS `.dmg` 安装包（输出在 `dist/`）：

```bash
npm install
npm run dist         # Apple Silicon (arm64)
npm run dist -- x64  # Intel Mac
```

打包版首次启动会在 `~/Library/Application Support/mini-obsidian/vault` 生成演示仓库，也可用 `--vault=` 指定其他目录。

## 快捷键

| 按键 | 功能 |
|---|---|
| `Ctrl/Cmd+P` | 快速切换 / 新建笔记 / 输入 `>` 执行插件命令 |
| `Ctrl/Cmd+N` | 新建笔记 |
| `Ctrl/Cmd+G` | 打开关系图谱 |
| `Ctrl/Cmd+E` | 切换 阅读 / 编辑 / 双栏 模式 |
| `Ctrl/Cmd+S` | 立即保存 |
| `Ctrl/Cmd+Shift+F` | 全仓库搜索 |

## 安全说明

本地服务默认仅监听 `127.0.0.1`（仅在明确需要局域网访问时才设置 `HOST=0.0.0.0`）。桌面版锁定导航仅限 `localhost`；社区插件与普通桌面软件一样拥有本地文件/命令权限，请仅安装来源可信的插件。

## 目录结构

```
electron-main.js     Electron 主进程（hiddenInset 标题栏、锁定 localhost 导航）
electron-preload.js  桌面版插件白名单 Node/Electron 桥
server.js            零依赖 HTTP + SSE 文件监听服务端
bin/mo.js            命令行工具 `mo`
lib/core.js          共享 Markdown 元数据解析与 Obsidian 链接解析规则
lib/vault.js         本地仓库读写、发现与重命名改链
lib/plugins.js       社区插件扫描、安装/卸载、data.json 读写
lib/migrate.js       Obsidian 一键无损迁移（配置、插件与数据、笔记与 .git）
skill/SKILL.md       Agent Skill 说明
examples/plugin-hello/  最小示例插件
public/              前端界面与插件宿主（app.js, markdown.js, metadata.js, graph.js, plugin-api.js, plugins.js）
test/core.test.js    零依赖测试套件（`npm test`）
```

## 开源协议

MIT © [ZheNing Hu](mailto:adlternative@gmail.com)
