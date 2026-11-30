'use strict';
// Start the app automatically at login, in the background (no Terminal / console window).
//   macOS:   ~/Library/LaunchAgents/com.claude.extension-uploader.plist (launchd, restarts it if it crashes)
//   Windows: HKCU\...\Run entry. The packaged .exe has no console window, so it runs directly;
//            running from source (node.exe) goes through a tiny VBScript launcher to stay hidden.
//   Linux:   ~/.config/autostart/claude-extension-uploader.desktop
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { paths } = require('./config');

const LABEL = 'com.claude.extension-uploader';
const WIN_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const WIN_VALUE = 'ClaudeExtensionUploader';

function backgroundCommand() {
  const { selfCommand } = require('./platform');
  return selfCommand('--background');
}

function logFile() {
  return path.join(paths().state, 'app.log');
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------- macOS ----------
function plistPath() {
  return path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
}

function plistContent(cmd) {
  const args = [cmd.command, ...cmd.args].map((a) => `      <string>${xml(a)}</string>`).join('\n');
  const env = process.env.EXT_UPLOADER_HOME
    ? `  <key>EnvironmentVariables</key>\n  <dict>\n    <key>EXT_UPLOADER_HOME</key>\n    <string>${xml(process.env.EXT_UPLOADER_HOME)}</string>\n  </dict>\n`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <!-- Restart after a crash, but not after a clean exit (e.g. when a newer version takes over). -->
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${xml(logFile().replace(/app\.log$/, 'launchd.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(logFile().replace(/app\.log$/, 'launchd.log'))}</string>
${env}</dict>
</plist>
`;
}

function launchctl(...args) {
  return spawnSync('launchctl', args, { encoding: 'utf8' });
}
const guiDomain = () => `gui/${process.getuid()}`;
const macLoaded = () => launchctl('print', `${guiDomain()}/${LABEL}`).status === 0;

// ---------- Windows ----------
function vbsPath() {
  return path.join(paths().state, 'bin', 'start-hidden.vbs');
}

function vbsContent(cmd) {
  const q = (s) => `""${String(s).replace(/"/g, '')}""`; // doubled quotes inside a VBScript string
  const line = [cmd.command, ...cmd.args].map(q).join(' ');
  return `' Starts Claude Extension Uploader in the background without a console window.\r\n` +
    `CreateObject("WScript.Shell").Run "${line}", 0, False\r\n`;
}

function reg(args) {
  return spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true });
}

// ---------- Linux ----------
function desktopPath() {
  return path.join(os.homedir(), '.config', 'autostart', 'claude-extension-uploader.desktop');
}

// ---------- public API ----------
function isEnabled() {
  if (process.platform === 'darwin') return fs.existsSync(plistPath());
  if (process.platform === 'win32') return reg(['query', WIN_RUN_KEY, '/v', WIN_VALUE]).status === 0;
  return fs.existsSync(desktopPath());
}

/** Register the login item. Returns true if the background copy was started by registering it. */
function enable() {
  const cmd = backgroundCommand();
  fs.mkdirSync(paths().state, { recursive: true });
  if (process.platform === 'darwin') {
    fs.mkdirSync(path.dirname(plistPath()), { recursive: true });
    fs.writeFileSync(plistPath(), plistContent(cmd));
    if (!macLoaded()) {
      // Loading it also starts it now (RunAtLoad).
      const r = launchctl('bootstrap', guiDomain(), plistPath());
      if (r.status !== 0 && !macLoaded()) throw new Error(`launchctl couldn't register the login item: ${(r.stderr || '').trim()}`);
      return true;
    }
    return false;
  }
  if (process.platform === 'win32') {
    let value;
    if (require('./lifecycle').isCompiled()) {
      value = [cmd.command, ...cmd.args].map((a) => (a.startsWith('-') ? a : `"${a}"`)).join(' ');
      try { fs.unlinkSync(vbsPath()); } catch {}
    } else {
      fs.mkdirSync(path.dirname(vbsPath()), { recursive: true });
      fs.writeFileSync(vbsPath(), vbsContent(cmd));
      value = `wscript.exe "${vbsPath()}"`;
    }
    const r = reg(['add', WIN_RUN_KEY, '/v', WIN_VALUE, '/t', 'REG_SZ', '/d', value, '/f']);
    if (r.status !== 0) throw new Error(`Couldn't add the startup entry: ${(r.stderr || '').trim()}`);
    return false;
  }
  fs.mkdirSync(path.dirname(desktopPath()), { recursive: true });
  const exec = [cmd.command, ...cmd.args].map((a) => `"${a}"`).join(' ');
  fs.writeFileSync(desktopPath(), `[Desktop Entry]\nType=Application\nName=Claude Extension Uploader\nExec=${exec}\nX-GNOME-Autostart-enabled=true\nNoDisplay=true\n`);
  return false;
}

/** Remove the login item. A copy that's running keeps running until logout or quit. */
function disable() {
  if (process.platform === 'darwin') {
    try { fs.unlinkSync(plistPath()); } catch {}
    return;
  }
  if (process.platform === 'win32') {
    reg(['delete', WIN_RUN_KEY, '/v', WIN_VALUE, '/f']);
    return;
  }
  try { fs.unlinkSync(desktopPath()); } catch {}
}

/** Start the background copy now (same way login would). */
function startBackground() {
  if (process.platform === 'darwin') {
    if (!macLoaded()) return enable();
    return launchctl('kickstart', `${guiDomain()}/${LABEL}`).status === 0;
  }
  const cmd = backgroundCommand();
  if (process.platform === 'win32' && !require('./lifecycle').isCompiled() && fs.existsSync(vbsPath())) {
    spawn('wscript.exe', [vbsPath()], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return true;
  }
  // The app writes its own log (app.log).
  spawn(cmd.command, cmd.args, { detached: true, stdio: 'ignore', windowsHide: true, env: process.env }).unref();
  return true;
}

module.exports = { isEnabled, enable, disable, startBackground, plistContent, vbsContent, LABEL };
