// Electron main process — mirrors Obsidian's shell choices where they matter:
// hiddenInset title bar + traffic lights at (19,12), dark background, vault = folder.
'use strict';
const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');

// Run the zero-dep vault server in-process on a private port.
process.env.PORT = process.env.MINI_OBSIDIAN_PORT || '4399';
const vaultArg = process.argv.find(a => a.startsWith('--vault='));
if (vaultArg) {
  process.argv[2] = vaultArg.slice(8);
} else if (app.isPackaged) {
  // Packaged app: __dirname is inside read-only app.asar; keep the vault in userData.
  process.argv[2] = path.join(app.getPath('userData'), 'vault');
}
require('./server.js');
const PORT = process.env.PORT;

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1024,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: '#1c1c1c',
    title: 'Mini Obsidian',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 19, y: 12 }, // same as Obsidian 1.15.0
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'electron-preload.js'),
      // Plugins like obsidian-git spawn `git` and open an askpass HTTP server;
      // ChildProcess/Stream/Buffer break across contextBridge, so the local-only
      // desktop window keeps Node enabled while locking navigation to localhost.
      nodeIntegration: true,
      contextIsolation: false,
      spellcheck: false,
    },
  });
  win.loadURL(`http://localhost:${PORT}`);
  win.once('ready-to-show', () => win.show());
  win.webContents.on('will-navigate', (e, targetUrl) => {
    if (!targetUrl.startsWith(`http://localhost:${PORT}/`)) {
      e.preventDefault();
      if (/^https?:/.test(targetUrl)) shell.openExternal(targetUrl);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('closed', () => { win = null; });
}

const isMac = process.platform === 'darwin';
const template = [
  ...(isMac ? [{
    label: 'Mini Obsidian',
    submenu: [
      { role: 'about', label: '关于 Mini Obsidian' },
      { type: 'separator' },
      { role: 'hide', label: '隐藏' },
      { role: 'hideOthers', label: '隐藏其他' },
      { role: 'unhide', label: '全部显示' },
      { type: 'separator' },
      { role: 'quit', label: '退出' },
    ],
  }] : []),
  {
    label: '文件',
    submenu: [
      { label: '新建笔记', accelerator: 'CmdOrCtrl+N', click: () => win?.webContents.executeJavaScript('newNote()') },
      { label: '快速切换', accelerator: 'CmdOrCtrl+P', click: () => win?.webContents.executeJavaScript('openSwitcher()') },
      { label: '打开/创建今天的日记', click: () => win?.webContents.executeJavaScript('dailyNote()') },
      { type: 'separator' },
      { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => win?.webContents.executeJavaScript('flushSave()') },
      { type: 'separator' },
      isMac ? { role: 'close', label: '关闭窗口' } : { role: 'quit', label: '退出' },
    ],
  },
  {
    label: '编辑',
    submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' },
    ],
  },
  {
    label: '视图',
    submenu: [
      { label: '切换编辑/阅读视图', accelerator: 'CmdOrCtrl+E', click: () => win?.webContents.executeJavaScript('cycleMode()') },
      { label: '查看关系图谱', accelerator: 'CmdOrCtrl+G', click: () => win?.webContents.executeJavaScript('toggleGraph()') },
      { label: '搜索仓库', accelerator: 'CmdOrCtrl+Shift+F', click: () => win?.webContents.executeJavaScript('showSearch()') },
      { type: 'separator' },
      { role: 'resetZoom', label: '实际大小' }, { role: 'zoomIn', label: '放大' }, { role: 'zoomOut', label: '缩小' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: '全屏' },
    ],
  },
];

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (!isMac) app.quit(); });