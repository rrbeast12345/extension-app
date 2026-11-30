'use strict';
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const { URL } = require('url');
const installer = require('./installer');
const { acceptUpgrade } = require('./ws');
const { writeBridge, BRIDGE_VERSION, BRIDGE_ID } = require('./bridge');
const { APP_NAME, APP_VERSION, paths, saveConfig } = require('./config');
const platform = require('./platform');
const { renderUi } = require('./ui');
const { DownloadsWatcher } = require('./watcher');
const { GithubSync, normalizeRepo, normalizeFolder } = require('./github-sync');
const { compareVersions } = require('./lifecycle');

const MAX_BODY = 250 * 1024 * 1024;

class App {
  constructor(cfg, { log = console.error, onShutdown = null } = {}) {
    this.cfg = cfg;
    this.onShutdown = onShutdown;
    this.print = log;
    this.bridge = null;
    this.bridgeInfo = { version: null, lastSeen: null, everConnected: false };
    this.chromeExts = [];
    this.pending = new Map();
    this.events = [];
    this.server = null;
    this.watcher = null;
    this.github = new GithubSync(this);
    this.queue = Promise.resolve();
  }

  // ---------- logging ----------
  log(level, message, slug) {
    const ev = { time: new Date().toISOString(), level, message, slug: slug || null };
    this.events.unshift(ev);
    this.events.length = Math.min(this.events.length, 100);
    this.print(`[${level}] ${message}`);
  }

  // ---------- bridge ----------
  bridgeConnected() {
    return !!(this.bridge && this.bridge.open);
  }

  attachBridge(conn) {
    if (this.bridge) this.bridge.close();
    this.bridge = conn;
    this.bridgeInfo.everConnected = true;
    this.bridgeInfo.lastSeen = Date.now();
    this.log('info', 'Chrome bridge connected.');
    const ping = setInterval(() => conn.send(JSON.stringify({ type: 'ping' })), 20000);
    conn.on('message', (text) => {
      this.bridgeInfo.lastSeen = Date.now();
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (msg.type === 'result' && this.pending.has(msg.reqId)) {
        const p = this.pending.get(msg.reqId);
        this.pending.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new Error(msg.error || 'Bridge request failed'));
      } else if (msg.type === 'hello' || msg.type === 'extensions') {
        if (msg.bridgeVersion) this.bridgeInfo.version = msg.bridgeVersion;
        if (msg.type === 'hello') this.maybeUpdateBridge(msg.bridgeVersion);
        this.setChromeExtensions(msg.extensions || []);
      }
    });
    conn.on('close', () => {
      clearInterval(ping);
      if (this.bridge === conn) {
        this.bridge = null;
        this.log('warn', 'Chrome bridge disconnected (Chrome closed or bridge turned off).');
      }
    });
  }

  /** The bridge's files on disk are always current; ask an older running bridge to reload itself. */
  maybeUpdateBridge(version) {
    if (!version || compareVersions(version, BRIDGE_VERSION) >= 0 || this.bridgeInfo.updateAsked) return;
    this.bridgeInfo.updateAsked = true;
    this.bridgeRequest('selfReload', {}, 5000)
      .then(() => this.log('info', `Updating the Chrome bridge (${version} → ${BRIDGE_VERSION}).`))
      .catch(() => this.log('warn', 'The Chrome bridge is out of date. Click the reload icon on "Claude Extension Bridge" ' +
        'at chrome://extensions once (or restart Chrome). After that it updates itself.'));
  }

  bridgeRequest(type, payload = {}, timeoutMs = 20000) {
    if (!this.bridgeConnected()) return Promise.reject(new Error('Chrome bridge is not connected.'));
    const reqId = crypto.randomBytes(8).toString('hex');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('Chrome bridge did not respond in time.'));
      }, timeoutMs);
      this.pending.set(reqId, { resolve, reject, timer });
      this.bridge.send(JSON.stringify({ type, reqId, ...payload }));
    });
  }

  setChromeExtensions(list) {
    const prevIds = new Set(this.chromeExts.map((e) => e.id));
    this.chromeExts = list;
    const reg = installer.loadRegistry();
    let changed = false;
    for (const e of reg.extensions) {
      const match = this.matchChrome(e);
      const id = match ? match.id : null;
      if (id && e.chromeId !== id) {
        e.chromeId = id;
        changed = true;
      }
      if (match && !prevIds.has(match.id) && prevIds.size) {
        this.log('success', `"${e.name}" is now loaded in Chrome. Future updates will apply automatically.`, e.slug);
      }
    }
    if (changed) installer.saveRegistry(reg);
  }

  /** The Chrome extension loaded from this entry's folder (Chrome derives the ID from the folder path). */
  matchChrome(entry) {
    const exts = this.chromeExts;
    const exact = exts.find((x) => x.id === entry.computedId);
    if (exact) return exact;
    // On macOS/Linux the ID is exact, so never guess: a same-named extension is a different copy
    // loaded from another folder, and reloading it would not pick up our files.
    if (process.platform !== 'win32') return null;
    const m = entry.chromeId && exts.find((x) => x.id === entry.chromeId);
    if (m) return m;
    const byName = exts.filter((x) => x.installType === 'development' && x.name === entry.name);
    return byName.length === 1 ? byName[0] : null;
  }

  /** A same-named unpacked extension that Chrome loaded from a different folder. */
  otherCopy(entry) {
    const m = this.matchChrome(entry);
    return this.chromeExts.find((x) => x.installType === 'development' && x.name === entry.name && (!m || x.id !== m.id)) || null;
  }

  // ---------- operations ----------
  serialize(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  install(opts, { assist = true } = {}) {
    return this.serialize(() => this._install(opts, { assist }));
  }

  async _install(opts, { assist }) {
    const res = installer.install(opts);
    const e = res.entry;
    const out = {
      slug: e.slug,
      name: e.name,
      version: e.version,
      path: e.dir,
      new: res.isNew,
      warnings: [...res.warnings],
      status: null,
      message: null,
    };
    const verb = res.isNew ? 'Saved new extension' : 'Updated';
    if (!this.bridgeConnected()) {
      if (res.isNew) {
        out.status = 'needs_load_unpacked';
        out.message = `${verb} "${e.name}" ${e.version}. Chrome isn't connected (is Chrome open with the Claude Extension Bridge loaded?). ` +
          `One-time step: in chrome://extensions click "Load unpacked" and choose: ${e.dir}`;
      } else {
        out.status = 'saved_chrome_not_connected';
        out.message = `${verb} "${e.name}" to ${e.version} on disk. Chrome isn't connected right now, so it will pick up the new files ` +
          `next time Chrome starts (or click the reload icon for it on chrome://extensions).`;
      }
      this.log(res.isNew ? 'action' : 'warn', out.message, e.slug);
      return out;
    }

    const chromeExt = this.matchChrome(e);
    if (!chromeExt) {
      const other = this.otherCopy(e);
      out.status = 'needs_load_unpacked';
      out.message = other
        ? `${verb} "${e.name}" ${e.version}, but Chrome is running a different copy of "${e.name}" (version ${other.version}) ` +
          `that was loaded from another folder, so it can't update. One-time fix: on the Chrome Extensions page, click Remove on ` +
          `the old "${e.name}", then click "Load unpacked" and choose this folder: ${e.dir} . After that, every update installs automatically.`
        : `${verb} "${e.name}" ${e.version}. One-time step for new extensions: on the Chrome Extensions page, turn on ` +
          `Developer mode, click "Load unpacked" and choose this folder: ${e.dir} . After that, every update installs automatically.`;
      if (other) out.otherCopy = { id: other.id, version: other.version };
      if (assist) {
        const copied = await platform.copyToClipboard(e.dir).catch(() => false);
        // Don't open chrome://extensions automatically: the user asked for new extensions not to open that page.
        out.message += copied
          ? ' Open chrome://extensions when you\'re ready.' + (process.platform === 'darwin'
            ? ' (The path is on your clipboard: in the folder picker press Cmd+Shift+G, paste, press Enter, then click Select.)'
            : ' (The path is on your clipboard: paste it into the folder picker\'s address bar, press Enter, then click Select Folder.)')
          : '';
      }
      this.log('action', out.message, e.slug);
      return out;
    }

    installer.updateEntry(e.slug, { chromeId: chromeExt.id });
    try {
      const r = await this.bridgeRequest('reload', { id: chromeExt.id, hooked: e.hooked });
      out.reload = r;
      if (r.method === 'none') {
        out.status = 'updated_extension_disabled';
        out.message = `${verb} "${e.name}" to ${e.version}. ${r.note}`;
      } else {
        out.status = 'reloaded';
        out.message = `${verb} "${e.name}" to ${e.version} and reloaded it in Chrome.`;
        const fullReload = r.method === 'full';
        const chromeVersion = r.info && r.info.version;
        if (res.manifestChanged && !fullReload && chromeVersion !== e.version) {
          out.warnings.push('manifest.json changed but Chrome only hot-reloaded the code. To apply manifest changes ' +
            '(permissions, new scripts, name/version), click the reload icon on chrome://extensions or restart Chrome.');
        }
      }
      this.log('success', out.message, e.slug);
    } catch (err) {
      out.status = 'saved_reload_failed';
      out.message = `${verb} "${e.name}" on disk, but reloading in Chrome failed: ${err.message}`;
      this.log('error', out.message, e.slug);
    }
    return out;
  }

  async reload(slug) {
    const e = installer.getEntry(slug);
    if (!e) throw new Error(`No extension "${slug}".`);
    const ext = this.matchChrome(e);
    if (!this.bridgeConnected()) throw new Error('Chrome bridge is not connected.');
    if (!ext) throw new Error(`"${e.name}" is not loaded in Chrome yet. Load it once with "Load unpacked": ${e.dir}`);
    const r = await this.bridgeRequest('reload', { id: ext.id, hooked: e.hooked });
    this.log('success', `Reloaded "${e.name}" in Chrome.`, slug);
    return r;
  }

  async remove(slug) {
    const e = installer.getEntry(slug);
    if (!e) throw new Error(`No extension "${slug}".`);
    const ext = this.matchChrome(e);
    if (ext && this.bridgeConnected()) {
      // Chrome shows its own confirmation dialog; if the user cancels, keep everything.
      await this.bridgeRequest('uninstall', { id: ext.id }, 120000);
    }
    installer.removeEntry(slug, { deleteFiles: true });
    this.log('info', `Removed "${e.name}".`, slug);
    return { removed: slug, uninstalledFromChrome: !!ext };
  }

  source(slug, { maxBytes = 400 * 1024 } = {}) {
    const { entry, files } = installer.readCleanSource(slug);
    const out = [];
    let budget = maxBytes;
    for (const [p, data] of [...files].sort((a, b) => (a[0] === 'manifest.json' ? -1 : a[0].localeCompare(b[0])))) {
      const text = isProbablyText(p, data);
      if (text && data.length <= budget) {
        out.push({ path: p, size: data.length, content: data.toString('utf8') });
        budget -= data.length;
      } else {
        out.push({ path: p, size: data.length, content: null, note: text ? 'omitted (size limit)' : 'binary file' });
      }
    }
    return { slug, name: entry.name, version: entry.version, path: entry.dir, files: out };
  }

  status() {
    const reg = installer.loadRegistry();
    const connected = this.bridgeConnected();
    const extensions = reg.extensions
      .slice()
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map((e) => {
        const c = connected ? this.matchChrome(e) : null;
        return {
          slug: e.slug,
          name: e.name,
          version: e.version,
          description: e.description,
          path: e.dir,
          updatedAt: e.updatedAt,
          chrome: !connected ? 'unknown' : c ? (c.enabled ? 'loaded' : 'disabled') : this.otherCopy(e) ? 'other_copy' : 'not_loaded',
          chromeId: c ? c.id : e.chromeId || null,
          chromeVersion: c ? c.version : null,
          fullReload: !!e.hooked,
        };
      });
    return {
      app: APP_NAME,
      version: APP_VERSION,
      home: paths().home,
      bridge: {
        connected,
        everConnected: this.bridgeInfo.everConnected,
        path: paths().bridge,
        id: BRIDGE_ID,
        version: this.bridgeInfo.version,
        outdated: !!(this.bridgeInfo.version && compareVersions(this.bridgeInfo.version, BRIDGE_VERSION) < 0),
      },
      watch: { enabled: !!this.cfg.watchDownloads, dir: this.cfg.downloadsDir },
      github: this.github.publicStatus(),
      autostart: { enabled: this.autostartEnabled },
      extensions,
      events: this.events.slice(0, 50),
    };
  }

  setWatch(enabled, dir) {
    this.cfg.watchDownloads = !!enabled;
    if (dir) this.cfg.downloadsDir = dir;
    saveConfig(this.cfg);
    this.watcher.configure(this.cfg.watchDownloads, this.cfg.downloadsDir);
  }

  setGithub({ enabled, repo, token, folder }) {
    const g = { ...(this.cfg.github || {}) };
    if (repo !== undefined) {
      const r = String(repo).trim() ? normalizeRepo(repo) : '';
      if (r === null) throw Object.assign(new Error('Repo must look like owner/name (or a github.com URL).'), { status: 400 });
      g.repo = r;
    }
    if (token) g.token = String(token).trim();
    if (folder !== undefined) g.folder = normalizeFolder(folder);
    if (enabled !== undefined) g.enabled = !!enabled;
    if (g.enabled && (!g.repo || !g.token)) throw Object.assign(new Error('Enter the repo and a token first.'), { status: 400 });
    this.cfg.github = g;
    saveConfig(this.cfg);
    this.github.status.lastError = null;
    this.github.configure();
    this.log('info', g.enabled ? `GitHub sync on: watching ${g.repo} (${g.folder ? g.folder + '/' : 'top-level folders'} on every branch).` : 'GitHub sync off.');
    return this.github.publicStatus();
  }

  setAutostart(enabled) {
    const autostart = require('./autostart');
    this.cfg.autostart = !!enabled;
    saveConfig(this.cfg);
    if (enabled) autostart.enable();
    else autostart.disable();
    this.autostartEnabled = autostart.isEnabled();
    this.log('info', enabled ? 'The app will start automatically when you log in.' : "The app won't start at login anymore.");
    return { enabled: this.autostartEnabled };
  }

  connectClaudeDesktop() {
    const file = platform.claudeDesktopConfigPath();
    let conf = {};
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8');
      try { conf = raw.trim() ? JSON.parse(raw) : {}; } catch { throw new Error(`Couldn't parse ${file}; fix or delete it and try again.`); }
      fs.writeFileSync(file + '.bak', raw);
    } else {
      fs.mkdirSync(require('path').dirname(file), { recursive: true });
    }
    conf.mcpServers = conf.mcpServers || {};
    conf.mcpServers['chrome-extension-uploader'] = platform.selfCommand('mcp');
    fs.writeFileSync(file, JSON.stringify(conf, null, 2));
    this.log('success', 'Added to Claude Desktop. Quit and reopen Claude Desktop to use it.');
    return { file };
  }

  // ---------- HTTP ----------
  start() {
    writeBridge(this.cfg);
    this.watcher = new DownloadsWatcher(this);
    this.watcher.configure(this.cfg.watchDownloads, this.cfg.downloadsDir);
    this.github.configure();
    try { this.autostartEnabled = require('./autostart').isEnabled(); } catch { this.autostartEnabled = false; }
    this.server = http.createServer((req, res) => this.handle(req, res).catch((err) => {
      sendJson(res, err.status || 500, { error: err.message || String(err) });
    }));
    this.server.on('upgrade', (req, socket) => this.handleUpgrade(req, socket));
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.cfg.port, '127.0.0.1', () => {
        this.server.removeListener('error', reject);
        this.log('info', `${APP_NAME} running at http://127.0.0.1:${this.cfg.port}/`);
        resolve(this);
      });
    });
  }

  stop() {
    if (this.watcher) this.watcher.configure(false);
    this.github.stop();
    if (this.bridge) this.bridge.close();
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  hostOk(req) {
    const host = String(req.headers.host || '');
    return host === `127.0.0.1:${this.cfg.port}` || host === `localhost:${this.cfg.port}`;
  }

  tokenOk(req, url) {
    const h = String(req.headers.authorization || '');
    const t = h.startsWith('Bearer ') ? h.slice(7) : req.headers['x-uploader-token'] || url.searchParams.get('token');
    return typeof t === 'string' && t.length === this.cfg.token.length &&
      crypto.timingSafeEqual(Buffer.from(t), Buffer.from(this.cfg.token));
  }

  handleUpgrade(req, socket) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const origin = String(req.headers.origin || '');
    if (url.pathname !== '/bridge' || !this.hostOk(req) || !this.tokenOk(req, url) ||
        (origin && !origin.startsWith('chrome-extension://'))) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const conn = acceptUpgrade(req, socket);
    if (!conn) { socket.destroy(); return; }
    this.attachBridge(conn);
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!this.hostOk(req)) return sendJson(res, 403, { error: 'Bad host' });
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /' || route === 'GET /index.html') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      });
      return res.end(renderUi({ token: this.cfg.token, port: this.cfg.port, platform: process.platform, mcp: platform.selfCommand('mcp'), version: APP_VERSION }));
    }
    if (route === 'GET /api/ping') return sendJson(res, 200, { app: 'claude-extension-uploader', version: APP_VERSION });

    if (!url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
    if (!this.tokenOk(req, url)) return sendJson(res, 401, { error: 'Missing or wrong token' });

    switch (route) {
      case 'GET /api/status':
        return sendJson(res, 200, this.status());
      case 'GET /api/extensions':
        return sendJson(res, 200, { extensions: this.status().extensions, bridgeConnected: this.bridgeConnected() });
      case 'POST /api/install': {
        const ct = String(req.headers['content-type'] || '').split(';')[0].trim();
        const body = await readBody(req);
        let opts;
        if (ct === 'application/json') {
          const j = JSON.parse(body.toString('utf8') || '{}');
          opts = {
            files: j.files, zipPath: j.zip_path, folderPath: j.folder_path,
            zip: j.zip_base64 ? Buffer.from(j.zip_base64, 'base64') : undefined,
            target: j.target || undefined, merge: !!j.merge, deletePaths: j.delete_paths, source: j.source || 'api',
          };
          for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
        } else {
          opts = { zip: body, target: url.searchParams.get('target') || undefined, source: url.searchParams.get('source') || 'upload' };
          if (!opts.target) delete opts.target;
        }
        const assist = url.searchParams.get('assist') !== '0';
        try {
          return sendJson(res, 200, await this.install(opts, { assist }));
        } catch (err) {
          this.log('error', `Install failed: ${err.message}`);
          return sendJson(res, 400, { error: err.message });
        }
      }
      case 'POST /api/reload': {
        const j = await readJson(req);
        return sendJson(res, 200, await this.reload(j.slug));
      }
      case 'GET /api/source':
        return sendJson(res, 200, this.source(url.searchParams.get('slug')));
      case 'POST /api/remove': {
        const j = await readJson(req);
        return sendJson(res, 200, await this.remove(j.slug));
      }
      case 'POST /api/open-chrome-extensions': {
        const j = await readJson(req);
        const ok = await this.bridgeRequest('openExtensionsPage', { id: j.chromeId || null }).then(() => true)
          .catch(() => platform.openChromeExtensionsPage());
        return sendJson(res, 200, { ok });
      }
      case 'POST /api/reveal': {
        const j = await readJson(req);
        let p = paths().home;
        if (j.what === 'bridge') p = paths().bridge;
        else if (j.slug) { const e = installer.getEntry(j.slug); if (e) p = e.dir; }
        return sendJson(res, 200, { ok: await platform.reveal(p), path: p });
      }
      case 'POST /api/copy': {
        const j = await readJson(req);
        return sendJson(res, 200, { ok: await platform.copyToClipboard(String(j.text || '')) });
      }
      case 'POST /api/settings': {
        const j = await readJson(req);
        this.setWatch(j.watchDownloads, j.downloadsDir);
        return sendJson(res, 200, { ok: true });
      }
      case 'POST /api/github':
        return sendJson(res, 200, this.setGithub(await readJson(req)));
      case 'POST /api/github/check': {
        const r = await this.github.poll({ force: true }); // rescan every branch
        return sendJson(res, 200, { ...r, ...this.github.publicStatus() });
      }
      case 'POST /api/shutdown': {
        // A newer version is taking over.
        sendJson(res, 200, { ok: true });
        this.log('info', 'A newer version of the app is taking over. Stopping this one.');
        setTimeout(() => this.stop().then(() => this.onShutdown && this.onShutdown()), 50);
        return;
      }
      case 'POST /api/autostart': {
        const j = await readJson(req);
        return sendJson(res, 200, this.setAutostart(j.enabled));
      }
      case 'POST /api/connect-claude-desktop':
        return sendJson(res, 200, this.connectClaudeDesktop());
      default:
        return sendJson(res, 404, { error: 'Not found' });
    }
  }
}

function isProbablyText(p, data) {
  if (/\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|wasm|zip|pdf|mp3|mp4|webm|bin)$/i.test(p)) return false;
  return !data.subarray(0, 4096).includes(0);
}

function sendJson(res, status, obj) {
  if (res.headersSent) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Upload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const b = await readBody(req);
  try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

module.exports = { App };
