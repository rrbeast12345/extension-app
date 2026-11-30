'use strict';
// The "Claude Extension Bridge" — a tiny Chrome extension the user loads once.
// It keeps a WebSocket open to this app and reloads managed extensions on request.
const fs = require('fs');
const path = require('path');
const { BRIDGE_KEY, BRIDGE_ID, paths } = require('./config');

const BRIDGE_VERSION = '1.2.0';

const manifest = {
  manifest_version: 3,
  name: 'Claude Extension Bridge',
  version: BRIDGE_VERSION,
  description: 'Connects Chrome to the Claude Extension Uploader app so extensions update instantly.',
  key: BRIDGE_KEY,
  permissions: ['management', 'alarms'],
  background: { service_worker: 'background.js' },
  icons: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
  action: { default_title: 'Claude Extension Bridge', default_icon: { 16: 'icons/16.png', 32: 'icons/32.png' } },
  minimum_chrome_version: '116',
};

const background = String.raw`
importScripts('config.js'); // defines self.UPLOADER = { port, token }
const C = self.UPLOADER;
let ws = null;
let retry = null;
let connecting = false;

function badge(ok) {
  chrome.action.setBadgeText({ text: ok ? '' : '!' });
  chrome.action.setBadgeBackgroundColor({ color: '#d93025' });
  chrome.action.setTitle({ title: ok ? 'Claude Extension Bridge: connected' : 'Claude Extension Bridge: app not running' });
}

function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function summarize(e) {
  return { id: e.id, name: e.name, version: e.version, enabled: e.enabled,
    installType: e.installType, disabledReason: e.disabledReason || null, type: e.type };
}

async function list() {
  const all = await chrome.management.getAll();
  return all.filter((e) => e.id !== chrome.runtime.id).map(summarize);
}

async function pushList(type) {
  try { send({ type: type || 'extensions', bridgeVersion: chrome.runtime.getManifest().version, extensions: await list() }); } catch (e) {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (id) => chrome.management.get(id).catch(() => null);

async function toggle(id) {
  await chrome.management.setEnabled(id, false);
  await chrome.management.setEnabled(id, true);
}

async function reload(id, hooked) {
  const before = await get(id);
  if (!before) throw new Error('Extension is not installed in this Chrome profile.');
  if (!before.enabled) {
    return { method: 'none', info: summarize(before),
      note: 'Extension is turned off in Chrome. Files are updated and will be used when you turn it on.' };
  }
  if (hooked) {
    let acked = false;
    try {
      const r = await Promise.race([chrome.runtime.sendMessage(id, { type: 'claude-uploader-reload' }), sleep(2500)]);
      acked = !!(r && r.ok);
    } catch (e) {}
    if (acked) {
      // Wait for Chrome to finish re-reading the extension from disk.
      await sleep(700);
      for (let i = 0; i < 20; i++) {
        const e = await get(id);
        if (e && e.enabled) return { method: 'full', info: summarize(e) };
        await sleep(250);
      }
      const e = await get(id);
      if (!e) throw new Error('Chrome could not load the new version. Open chrome://extensions to see the error.');
      await chrome.management.setEnabled(id, true).catch(() => {});
      return { method: 'full+enable', info: summarize((await get(id)) || e) };
    }
  }
  await toggle(id);
  return { method: 'toggle', info: summarize(await get(id)) };
}

async function handle(msg) {
  switch (msg.type) {
    case 'list': return list();
    case 'reload': return reload(msg.id, !!msg.hooked);
    case 'enable': await chrome.management.setEnabled(msg.id, !!msg.enabled); return summarize(await get(msg.id));
    case 'selfReload': setTimeout(() => chrome.runtime.reload(), 100); return true;
    case 'uninstall': await chrome.management.uninstall(msg.id, { showConfirmDialog: true }); return true;
    case 'openExtensionsPage': {
      const url = msg.id ? 'chrome://extensions/?id=' + msg.id : 'chrome://extensions/';
      const tab = await chrome.tabs.create({ url });
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      return true;
    }
    default: throw new Error('Unknown request ' + msg.type);
  }
}

async function connect() {
  if (connecting || (ws && (ws.readyState === 0 || ws.readyState === 1))) return;
  clearTimeout(retry);
  connecting = true;
  try {
    // Check quietly first. If the app isn't running, a failed fetch stays silent,
    // while a failed WebSocket shows up as an error on chrome://extensions.
    try {
      await fetch('http://127.0.0.1:' + C.port + '/api/ping', { mode: 'no-cors', cache: 'no-store' });
    } catch (e) {
      badge(false);
      retry = setTimeout(connect, 5000);
      return;
    }
    try {
      ws = new WebSocket('ws://127.0.0.1:' + C.port + '/bridge?token=' + encodeURIComponent(C.token));
    } catch (e) { ws = null; return; }
  } finally {
    connecting = false;
  }
  ws.onopen = () => { badge(true); pushList('hello'); };
  ws.onmessage = async (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.type === 'ping') { send({ type: 'pong' }); return; }
    if (!msg.reqId) return;
    try {
      const result = await handle(msg);
      send({ type: 'result', reqId: msg.reqId, ok: true, result });
    } catch (e) {
      send({ type: 'result', reqId: msg.reqId, ok: false, error: String((e && e.message) || e) });
    }
  };
  ws.onclose = () => { ws = null; badge(false); retry = setTimeout(connect, 3000); };
  ws.onerror = () => {};
}

for (const ev of ['onInstalled', 'onUninstalled', 'onEnabled', 'onDisabled']) {
  chrome.management[ev].addListener(() => pushList());
}
chrome.alarms.create('keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: 'http://127.0.0.1:' + C.port + '/' });
});
connect();
`;

/** Write (or refresh) the bridge extension folder. Returns its path. */
function writeBridge(cfg) {
  const dir = paths().bridge;
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    'manifest.json': JSON.stringify(manifest, null, 2),
    'background.js': background.trimStart(),
    'config.js': `// Generated by Claude Extension Uploader. Do not share: contains your local access token.\nself.UPLOADER = ${JSON.stringify({ port: cfg.port, token: cfg.token })};\n`,
    'README.txt': 'Load this folder once in chrome://extensions (Developer mode > Load unpacked).\n' +
      'It lets the Claude Extension Uploader app reload your extensions instantly.\n',
  };
  const pngs = require('./icon-png');
  for (const size of [16, 32, 48, 128]) files[`icons/${size}.png`] = Buffer.from(pngs[size], 'base64');
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    let current = null;
    try { current = fs.readFileSync(full); } catch {}
    if (!current || !current.equals(data)) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, data);
    }
  }
  return dir;
}

module.exports = { writeBridge, BRIDGE_VERSION, BRIDGE_ID };
