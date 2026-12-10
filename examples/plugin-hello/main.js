const { Plugin, Notice, PluginSettingTab, Setting, MarkdownView } = require('obsidian');

module.exports = class HelloPlugin extends Plugin {
  async onload() {
    const data = Object.assign({ greet: '插件你好', highlight: true }, await this.loadData());

    this.addRibbonIcon('zap', 'Hello: 打个招呼', () => new Notice('👋 ' + data.greet));
    // desktop build hands plugins a whitelisted Node bridge (window.moNode)
    let env = '浏览器版';
    try { env = typeof require('fs').readFileSync === 'function' ? '桌面版·Node ✓' : '浏览器版'; } catch (e) { env = '浏览器版'; }
    this.addStatusBarItem().textContent = 'Hello 已启用 (' + env + ')';

    this.addCommand({
      id: 'hello-greet',
      name: 'Hello: 打个招呼',
      callback: () => new Notice('👋 ' + data.greet),
    });
    this.addCommand({
      id: 'hello-count',
      name: 'Demo: 统计仓库笔记与词数',
      callback: async () => {
        const files = this.app.vault.getMarkdownFiles();
        let words = 0;
        for (const f of files) {
          const text = await this.app.vault.cachedRead(f);
          words += (text.match(/\S+/g) || []).length;
        }
        new Notice(`共 ${files.length} 篇笔记，${words} 个词`);
      },
    });
    this.addCommand({
      id: 'hello-open',
      name: 'Hello: 打开「从这里开始」',
      callback: async () => {
        const f = this.app.vault.getAbstractFileByPath('从这里开始.md');
        if (!f) return new Notice('没找到 从这里开始.md');
        const leaf = this.app.workspace.getLeaf('tab');
        const view = new MarkdownView(leaf);
        new Notice('当前活动文件: ' + (this.app.workspace.getActiveFile()?.basename || '无'));
        await this.app.workspace.openLinkText?.('从这里开始', '', false);
      },
    });

    this.registerMarkdownPostProcessor((el, ctx) => {
      if (!data.highlight) return;
      el.querySelectorAll('p').forEach(p => {
        if (p.textContent.includes('TODO')) p.style.borderLeft = '3px solid #d0a53f';
      });
    });

    this.addSettingTab(new class extends PluginSettingTab {
      display() {
        const { containerEl } = this;
        containerEl.empty();
        new Setting(containerEl).setName('打招呼文案').addText(t => t
          .setValue(data.greet)
          .onChange(async v => { data.greet = v; await this.plugin.saveData(data); }));
        new Setting(containerEl).setName('高亮 TODO 段落').addToggle(t => t
          .setValue(data.highlight)
          .onChange(async v => { data.highlight = v; await this.plugin.saveData(data); }));
      }
    });

    // node-style require must be blocked in the browser build and allowed on desktop
    try { require('fs'); this.fsAvailable = true; }
    catch (e) { this.fsAvailable = false; }
    console.log('[hello] onload, node fs available:', this.fsAvailable);
  }
  onunload() { console.log('[hello] onunload'); }
};
