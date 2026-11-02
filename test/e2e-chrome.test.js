'use strict';
// End-to-end: real Chromium + bridge extension + app. Skipped when Playwright's Chromium isn't installed.
// Run with: node --test test/e2e-chrome.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

let chromiumPath = process.env.CHROME_PATH;
try { if (!chromiumPath) chromiumPath = require('playwright').chromium.executablePath(); } catch {}
const skip = !chromiumPath || !fs.existsSync(chromiumPath) ? 'Chromium not available' : false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, label = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test('bridge connects, installs, and hot-updates an extension in Chromium', { skip, timeout: 120000 }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ceu-e2e-'));
  process.env.EXT_UPLOADER_HOME = home;
  const port = 48000 + Math.floor(Math.random() * 1000);
  process.env.EXT_UPLOADER_PORT = String(port);
  for (const k of Object.keys(require.cache)) if (k.includes(`${path.sep}src${path.sep}`)) delete require.cache[k];
  const { loadConfig, BRIDGE_ID } = require('../src/config');
  const { App } = require('../src/server');
  const app = new App(loadConfig(), { log: () => {} });
  await app.start();

  const dbgPort = port + 1000;
  // Real users have Developer mode on (required for "Load unpacked").
  fs.mkdirSync(path.join(home, 'profile', 'Default'), { recursive: true });
  fs.writeFileSync(path.join(home, 'profile', 'Default', 'Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
  const chrome = spawn(chromiumPath, [
    '--headless=new', '--no-sandbox', '--no-first-run', `--remote-debugging-port=${dbgPort}`,
    '--enable-unsafe-extension-debugging', `--user-data-dir=${path.join(home, 'profile')}`, 'about:blank',
  ], { stdio: 'ignore' });

  try {
    const ver = await until(async () => {
      try { return await (await fetch(`http://127.0.0.1:${dbgPort}/json/version`)).json(); } catch { return null; }
    }, 20000, 'chromium');
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let n = 0;
    const pend = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
    const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++n;
      pend.set(id, (d) => (d.error ? reject(new Error(d.error.message)) : resolve(d.result)));
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const evalInWorker = async (extId, expr) => {
      const { targetInfos } = await cdp('Target.getTargets');
      const t = targetInfos.find((x) => x.type === 'service_worker' && x.url.includes(extId));
      if (!t) return undefined;
      const { sessionId } = await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
      await cdp('Target.detachFromTarget', { sessionId }).catch(() => {});
      return r.result.value;
    };

    // 1) User loads the bridge once (simulated "Load unpacked"). Simulate an out-of-date bridge
    //    being loaded: it must update itself from the current files on disk.
    const bridgeManifest = path.join(home, 'bridge', 'manifest.json');
    const current = fs.readFileSync(bridgeManifest, 'utf8');
    fs.writeFileSync(bridgeManifest, current.replace(/"version": "[^"]+"/, '"version": "0.9.0"'));
    const { id: bridgeId } = await cdp('Extensions.loadUnpacked', { path: path.join(home, 'bridge') });
    fs.writeFileSync(bridgeManifest, current);
    assert.strictEqual(bridgeId, BRIDGE_ID, 'bridge has a fixed ID');
    await until(() => app.bridgeConnected(), 15000, 'bridge connection');
    const { BRIDGE_VERSION } = require('../src/bridge');
    await until(() => app.bridgeConnected() && app.status().bridge.version === BRIDGE_VERSION, 15000, 'bridge self-update');
    assert.strictEqual(app.status().bridge.outdated, false);

    // 2) Claude installs a brand-new extension -> needs one-time Load unpacked.
    const files = (v, extra = {}) => [
      { path: 'manifest.json', content: JSON.stringify({ manifest_version: 3, name: 'E2E Ext', version: v, background: { service_worker: 'bg.js' }, ...extra }) },
      { path: 'bg.js', content: `self.V = ${JSON.stringify(v)};` },
    ];
    const r1 = await app.install({ files: files('1.0') }, { assist: false });
    assert.strictEqual(r1.status, 'needs_load_unpacked');

    // 3) User loads it once.
    const { id: extId } = await cdp('Extensions.loadUnpacked', { path: r1.path });
    const entry = require('../src/installer').getEntry(r1.slug);
    assert.strictEqual(extId, entry.computedId, 'predicted Chrome ID from folder path');
    await until(() => app.status().extensions[0].chrome === 'loaded', 10000, 'extension detected as loaded');
    assert.strictEqual(await until(() => evalInWorker(extId, 'self.V'), 10000, 'worker'), '1.0');

    // 4) Code update -> reloaded instantly, new code running.
    const r2 = await app.install({ files: [files('1.0')[0], { path: 'bg.js', content: 'self.V = "code-2";' }] });
    assert.strictEqual(r2.status, 'reloaded', r2.message);
    assert.strictEqual(r2.new, false);
    await until(async () => (await evalInWorker(extId, 'self.V')) === 'code-2', 10000, 'new code running');

    // 5) Manifest update -> still loaded and enabled afterwards.
    const r3 = await app.install({ files: files('2.0', { description: 'now with a description' }) });
    assert.strictEqual(r3.status, 'reloaded', r3.message);
    assert.strictEqual(r3.reload.method, 'full', 'full reload via the injected hook');
    assert.strictEqual(r3.reload.info.version, '2.0', 'Chrome re-read manifest.json');
    assert.deepStrictEqual(r3.warnings, []);
    assert.strictEqual(await until(() => evalInWorker(extId, 'self.V'), 10000, 'worker after reload'), '2.0');
    assert.strictEqual(app.status().extensions[0].chrome, 'loaded');

    // 6) Manual reload from the UI / MCP.
    const r4 = await app.reload(r1.slug);
    assert.strictEqual(r4.method, 'full');

    // 7) A same-named extension loaded from some other folder is a different copy: the app must not
    //    "reload" it (that would reload the old folder) and must say so.
    const otherDir = path.join(home, 'elsewhere', 'other-copy');
    fs.mkdirSync(otherDir, { recursive: true });
    fs.writeFileSync(path.join(otherDir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Old Copy Ext', version: '1.5' }));
    await cdp('Extensions.loadUnpacked', { path: otherDir });
    await until(() => app.chromeExts.some((x) => x.name === 'Old Copy Ext'), 10000, 'other copy visible');
    const r5 = await app.install({ files: [{ path: 'manifest.json', content: JSON.stringify({ manifest_version: 3, name: 'Old Copy Ext', version: '1.6' }) }] }, { assist: false });
    assert.strictEqual(r5.status, 'needs_load_unpacked');
    assert.ok(r5.otherCopy, 'reports the other copy');
    assert.match(r5.message, /different copy/);
    assert.strictEqual(app.status().extensions.find((e) => e.slug === r5.slug).chrome, 'other_copy');
    ws.close();
  } finally {
    chrome.kill();
    await app.stop();
  }
});
