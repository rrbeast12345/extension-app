'use strict';
// Keeps one copy of the app in charge:
//  - a newer version takes over from an older one that's already running (for example one that
//    Claude Desktop started in the background), and
//  - the compiled app copies itself to a fixed place so Claude's settings never point at an old download.
const fs = require('fs');
const path = require('path');
const { APP_VERSION, paths } = require('./config');

function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function probe(cfg) {
  try {
    const r = await fetch(`http://127.0.0.1:${cfg.port}/api/ping`);
    const j = await r.json();
    if (j.app === 'claude-extension-uploader') return { running: true, version: j.version || '0' };
  } catch {}
  return { running: false, version: null };
}

/**
 * If an older version is running, ask it to stop so this one can take over.
 * Returns { running, version, action: 'none' | 'took_over' | 'older_cannot_stop' | 'keep' }.
 */
async function takeOverIfOlder(cfg, myVersion = APP_VERSION) {
  const p = await probe(cfg);
  if (!p.running) return { ...p, action: 'none' };
  if (compareVersions(p.version, myVersion) >= 0) return { ...p, action: 'keep' };
  try {
    const r = await fetch(`http://127.0.0.1:${cfg.port}/api/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
    if (!r.ok) return { ...p, action: 'older_cannot_stop' };
  } catch {
    return { ...p, action: 'older_cannot_stop' };
  }
  for (let i = 0; i < 50; i++) {
    if (!(await probe(cfg)).running) return { ...p, action: 'took_over' };
    await new Promise((r) => setTimeout(r, 100));
  }
  return { ...p, action: 'older_cannot_stop' };
}

// ---------- fixed install location for the compiled app ----------
function isCompiled() {
  return !/^(node|bun)(\.exe)?$/i.test(path.basename(process.execPath));
}

function stableBinPath() {
  const name = process.platform === 'win32' ? 'ExtensionUploader.exe' : 'ExtensionUploader';
  return path.join(paths().state, 'bin', name);
}

function installedStableVersion() {
  try { return fs.readFileSync(path.join(paths().state, 'bin', 'version.txt'), 'utf8').trim(); } catch { return null; }
}

/** Copy this executable to ~/ClaudeExtensions/.uploader/bin unless an equal or newer one is already there. */
function installStableCopy() {
  if (!isCompiled()) return null;
  const dest = stableBinPath();
  if (path.resolve(process.execPath) === path.resolve(dest)) return dest;
  const current = installedStableVersion();
  if (fs.existsSync(dest) && current && compareVersions(current, APP_VERSION) >= 0) return dest;
  const dir = path.dirname(dest);
  fs.mkdirSync(dir, { recursive: true });
  // Clean up leftovers from earlier swaps (Windows can't delete a running .exe, only rename it).
  for (const f of fs.readdirSync(dir)) {
    if (f.includes('.old-')) try { fs.unlinkSync(path.join(dir, f)); } catch {}
  }
  const tmp = `${dest}.new-${process.pid}`;
  // Read + write (not copy) so macOS doesn't carry over the download's quarantine flag.
  fs.writeFileSync(tmp, fs.readFileSync(process.execPath), { mode: 0o755 });
  if (fs.existsSync(dest)) {
    try { fs.renameSync(dest, `${dest}.old-${Date.now()}`); } catch {}
  }
  fs.renameSync(tmp, dest);
  fs.writeFileSync(path.join(dir, 'version.txt'), APP_VERSION);
  return dest;
}

/** Point an existing Claude Desktop entry for this app at the fixed location. Never adds one by itself. */
function refreshClaudeDesktopEntry(command) {
  const { claudeDesktopConfigPath } = require('./platform');
  const file = claudeDesktopConfigPath();
  let conf;
  try { conf = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return false; }
  const entry = conf && conf.mcpServers && conf.mcpServers['chrome-extension-uploader'];
  if (!entry || (entry.command === command.command && JSON.stringify(entry.args) === JSON.stringify(command.args))) return false;
  conf.mcpServers['chrome-extension-uploader'] = { ...entry, command: command.command, args: command.args };
  fs.writeFileSync(file + '.bak', fs.readFileSync(file));
  fs.writeFileSync(file, JSON.stringify(conf, null, 2));
  return true;
}

module.exports = {
  compareVersions, probe, takeOverIfOlder, isCompiled, stableBinPath, installStableCopy, refreshClaudeDesktopEntry,
};
