'use strict';
// Watches the Downloads folder: any new .zip that contains a manifest.json is installed/updated automatically.
const fs = require('fs');
const path = require('path');
const { readZip } = require('./zip');

class DownloadsWatcher {
  constructor(app) {
    this.app = app;
    this.watcher = null;
    this.dir = null;
    this.timers = new Map();
    this.seen = new Map(); // file -> "size:mtime"
    this.startedAt = Date.now();
  }

  configure(enabled, dir) {
    if (this.watcher) { this.watcher.close(); this.watcher = null; }
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    if (!enabled || !dir) return;
    if (!fs.existsSync(dir)) {
      this.app.log('warn', `Downloads folder not found: ${dir} (auto-install from downloads is off).`);
      return;
    }
    this.dir = dir;
    this.startedAt = Date.now();
    try {
      this.watcher = fs.watch(dir, (evt, name) => name && this.schedule(String(name)));
      this.watcher.on('error', () => {});
    } catch (e) {
      this.app.log('warn', `Couldn't watch ${dir}: ${e.message}`);
    }
  }

  schedule(name) {
    if (!/\.zip$/i.test(name)) return;
    const full = path.join(this.dir, name);
    clearTimeout(this.timers.get(full));
    this.timers.set(full, setTimeout(() => this.check(full, 0), 1200));
  }

  async check(full, attempt) {
    this.timers.delete(full);
    let st;
    try { st = fs.statSync(full); } catch { return; }
    if (!st.isFile() || st.mtimeMs < this.startedAt - 5000) return;
    const sig = `${st.size}:${st.mtimeMs}`;
    if (this.seen.get(full) === sig) return;
    // wait until the file stops growing
    await new Promise((r) => setTimeout(r, 600));
    let st2;
    try { st2 = fs.statSync(full); } catch { return; }
    if (st2.size !== st.size || st2.mtimeMs !== st.mtimeMs) {
      if (attempt < 20) this.timers.set(full, setTimeout(() => this.check(full, attempt + 1), 800));
      return;
    }
    this.seen.set(full, sig);
    let buf;
    try {
      buf = fs.readFileSync(full);
      const entries = readZip(buf);
      if (!entries.some((e) => /(^|\/)manifest\.json$/.test(e.name))) return; // not an extension
    } catch {
      return; // not a readable zip, ignore quietly
    }
    this.app.log('info', `Found extension zip in Downloads: ${path.basename(full)}`);
    try {
      await this.app.install({ zip: buf, source: 'downloads' });
    } catch (e) {
      this.app.log('error', `Couldn't install ${path.basename(full)}: ${e.message}`);
    }
  }
}

module.exports = { DownloadsWatcher };
