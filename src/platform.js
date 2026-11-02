'use strict';
// OS integration for macOS and Windows (Linux best-effort).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, ...opts });
      child.on('error', () => resolve(false));
      child.on('exit', (code) => resolve(code === 0));
      if (opts.input != null) child.stdin.end(opts.input);
      else child.stdin.end();
    } catch {
      resolve(false);
    }
  });
}

function openUrl(url) {
  if (process.platform === 'darwin') return run('open', [url]);
  if (process.platform === 'win32') return run('rundll32', ['url.dll,FileProtocolHandler', url]);
  return run('xdg-open', [url]);
}

function reveal(p) {
  if (process.platform === 'darwin') return run('open', [p]);
  if (process.platform === 'win32') return run('explorer.exe', [p]).then(() => true); // explorer exits 1 even on success
  return run('xdg-open', [p]);
}

/** Open chrome://extensions without the bridge (web pages can't link to chrome:// URLs). */
async function openChromeExtensionsPage() {
  const url = 'chrome://extensions/';
  if (process.platform === 'darwin') return run('open', ['-a', 'Google Chrome', url]);
  if (process.platform === 'win32') {
    const candidates = [
      path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    ];
    const exe = candidates.find((c) => { try { return fs.existsSync(c); } catch { return false; } });
    if (exe) {
      spawn(exe, [url], { detached: true, stdio: 'ignore' }).unref();
      return true;
    }
    return run('cmd.exe', ['/d', '/s', '/c', 'start "" chrome "chrome://extensions/"']);
  }
  return run('google-chrome', [url]);
}

function copyToClipboard(text) {
  if (process.platform === 'darwin') return run('pbcopy', [], { input: text });
  if (process.platform === 'win32') {
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -Value $env:EXT_UPLOADER_CLIP'], {
      env: { ...process.env, EXT_UPLOADER_CLIP: text },
    });
  }
  return run('xclip', ['-selection', 'clipboard'], { input: text });
}

function claudeDesktopConfigPath() {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
  return path.join(os.homedir(), '.config', 'Claude', 'claude_desktop_config.json');
}

/** How to launch this app in MCP mode: { command, args }. Works for compiled binaries and `node src/main.js`. */
function selfCommand(mode = 'mcp') {
  const exe = process.execPath;
  const base = path.basename(exe).toLowerCase();
  const runtime = /^(node|bun)(\.exe)?$/.test(base);
  if (runtime) return { command: exe, args: [path.resolve(__dirname, 'main.js'), mode] };
  // Prefer the fixed copy (see lifecycle.js) so Claude's settings survive app updates.
  const stable = require('./lifecycle').stableBinPath();
  return { command: fs.existsSync(stable) ? stable : exe, args: [mode] };
}

module.exports = { openUrl, reveal, openChromeExtensionsPage, copyToClipboard, claudeDesktopConfigPath, selfCommand };
