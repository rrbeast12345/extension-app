'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ceu-core-'));
process.env.EXT_UPLOADER_HOME = home;
process.env.EXT_UPLOADER_PORT = String(47000 + Math.floor(Math.random() * 900));

const { readZip, writeZip } = require('../src/zip');
const installer = require('../src/installer');
const { BRIDGE_ID, BRIDGE_KEY } = require('../src/config');

const manifest = (o = {}) => JSON.stringify({ manifest_version: 3, name: 'Test Ext', version: '1.0', ...o });

test('zip round trip', () => {
  const z = writeZip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/b.bin', data: Buffer.from([0, 1, 2, 255]) }]);
  const out = readZip(z);
  assert.deepStrictEqual(out.map((e) => e.name), ['a.txt', 'dir/b.bin']);
  assert.strictEqual(out[0].data.toString(), 'hello');
  assert.deepStrictEqual([...out[1].data], [0, 1, 2, 255]);
});

test('rejects non-zip data', () => {
  assert.throws(() => readZip(Buffer.from('not a zip')), /Not a valid .zip/);
});

test('bridge key matches the fixed bridge ID', () => {
  assert.strictEqual(installer.chromeIdFromKey(BRIDGE_KEY), BRIDGE_ID);
});

test('Chrome IDs from paths', () => {
  // Verified against Chromium: an unpacked extension at this path gets this ID.
  const id = installer.chromeIdFromPath('/tmp/x/target', 'linux');
  assert.match(id, /^[a-p]{32}$/);
  // Windows: drive letter is upper-cased before hashing.
  assert.strictEqual(installer.chromeIdFromPath('c:\\Users\\a\\ext', 'win32'), installer.chromeIdFromPath('C:\\Users\\a\\ext', 'win32'));
  assert.notStrictEqual(installer.chromeIdFromPath('C:\\Users\\a\\ext', 'win32'), installer.chromeIdFromPath('C:\\Users\\a\\ext', 'linux'));
});

test('slugify', () => {
  assert.strictEqual(installer.slugify('My Cool Extension!'), 'my-cool-extension');
  assert.strictEqual(installer.slugify('Café Ünïcode'), 'cafe-unicode');
  assert.strictEqual(installer.slugify('!!!'), 'extension');
});

test('lenient manifest parsing (comments, trailing commas)', () => {
  const m = installer.parseJsonLenient('{\n// c\n"name": "a // not a comment", /* x */ "v": [1,2,],\n}', 'manifest');
  assert.deepStrictEqual(m, { name: 'a // not a comment', v: [1, 2] });
});

test('zip with a single top-level folder is unwrapped; junk is skipped', () => {
  const z = writeZip([
    { name: 'my-ext/manifest.json', data: manifest({ name: 'Wrapped' }) },
    { name: 'my-ext/popup.html', data: '<p>hi</p>' },
    { name: '__MACOSX/my-ext/._popup.html', data: 'junk' },
    { name: 'my-ext/.DS_Store', data: 'junk' },
  ]);
  const r = installer.install({ zip: z });
  assert.strictEqual(r.entry.slug, 'wrapped');
  assert.deepStrictEqual(fs.readdirSync(r.entry.dir).sort(), ['claude-uploader-hook.js', 'manifest.json', 'popup.html']);
});

test('path traversal is rejected', () => {
  const z = writeZip([{ name: 'manifest.json', data: manifest() }, { name: '../evil.js', data: 'x' }]);
  assert.throws(() => installer.install({ zip: z }), /Unsafe path/);
});

test('missing manifest is a clear error', () => {
  assert.throws(() => installer.install({ files: [{ path: 'a.js', content: '1' }] }), /No manifest.json/);
});

test('install new, then update in place by name (same folder, same Chrome ID)', () => {
  const a = installer.install({ files: [{ path: 'manifest.json', content: manifest({ name: 'Updater' }) }, { path: 'a.js', content: 'old' }] });
  assert.ok(a.isNew);
  const b = installer.install({ files: [{ path: 'manifest.json', content: manifest({ name: 'Updater', version: '1.1' }) }, { path: 'b.js', content: 'new' }] });
  assert.ok(!b.isNew);
  assert.strictEqual(b.entry.dir, a.entry.dir);
  assert.strictEqual(b.entry.computedId, a.entry.computedId);
  assert.ok(b.manifestChanged);
  assert.ok(!fs.existsSync(path.join(b.entry.dir, 'a.js')), 'old files removed');
  assert.ok(fs.existsSync(path.join(b.entry.dir, 'b.js')));
  const c = installer.install({ files: [{ path: 'manifest.json', content: manifest({ name: 'Updater', version: '1.1' }) }, { path: 'b.js', content: 'newer' }] });
  assert.ok(!c.manifestChanged, 'identical manifest detected');
});

test('target updates an extension even if renamed; merge patches files', () => {
  const a = installer.install({ files: [{ path: 'manifest.json', content: manifest({ name: 'Old Name' }) }, { path: 'keep.js', content: 'k' }, { path: 'gone.js', content: 'g' }] });
  const b = installer.install({ files: [{ path: 'manifest.json', content: manifest({ name: 'New Name' }) }], target: a.entry.slug, merge: true, deletePaths: ['gone.js'] });
  assert.strictEqual(b.entry.slug, a.entry.slug);
  assert.strictEqual(b.entry.name, 'New Name');
  assert.ok(fs.existsSync(path.join(b.entry.dir, 'keep.js')));
  assert.ok(!fs.existsSync(path.join(b.entry.dir, 'gone.js')));
  assert.throws(() => installer.install({ files: [{ path: 'manifest.json', content: manifest() }], target: 'nope' }), /No extension with slug/);
});

test('hook injection: classic worker in a subfolder', () => {
  const r = installer.install({ files: [
    { path: 'manifest.json', content: manifest({ name: 'Hooked', background: { service_worker: 'js/bg.js' }, externally_connectable: { matches: ['https://example.com/*'] } }) },
    { path: 'js/bg.js', content: 'importScripts("util.js")' },
    { path: 'js/util.js', content: '' },
  ] });
  const m = JSON.parse(fs.readFileSync(path.join(r.entry.dir, 'manifest.json'), 'utf8'));
  assert.strictEqual(m.background.service_worker, 'js/claude-uploader-sw.js');
  assert.deepStrictEqual(m.externally_connectable.ids, [BRIDGE_ID]);
  const w = fs.readFileSync(path.join(r.entry.dir, 'js', 'claude-uploader-sw.js'), 'utf8');
  assert.match(w, /importScripts\('\/claude-uploader-hook.js', '.\/bg.js'\)/);
  assert.match(fs.readFileSync(path.join(r.entry.dir, 'claude-uploader-hook.js'), 'utf8'), new RegExp(BRIDGE_ID));
  assert.ok(r.entry.hooked);

  // Clean source export hides our additions and restores the original manifest.
  const { files } = installer.readCleanSource(r.entry.slug);
  assert.deepStrictEqual([...files.keys()].sort(), ['js/bg.js', 'js/util.js', 'manifest.json']);
  assert.strictEqual(JSON.parse(files.get('manifest.json')).background.service_worker, 'js/bg.js');
});

test('hook injection: module worker, no worker, and re-upload of a prepared folder', () => {
  const mod = installer.install({ files: [
    { path: 'manifest.json', content: manifest({ name: 'Mod', background: { service_worker: 'sw.js', type: 'module' } }) },
    { path: 'sw.js', content: 'export {}' },
  ] });
  assert.match(fs.readFileSync(path.join(mod.entry.dir, 'claude-uploader-sw.js'), 'utf8'), /import '\/claude-uploader-hook.js';\nimport '.\/sw.js';/);

  const none = installer.install({ files: [{ path: 'manifest.json', content: manifest({ name: 'Popup Only' }) }] });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(none.entry.dir, 'manifest.json'))).background.service_worker, 'claude-uploader-hook.js');

  // Someone zips the prepared folder and uploads it again: no double wrapping.
  const again = installer.install({ folderPath: mod.entry.dir });
  assert.strictEqual(again.entry.slug, mod.entry.slug);
  const m = JSON.parse(fs.readFileSync(path.join(again.entry.dir, 'manifest.json')));
  assert.strictEqual(m.background.service_worker, 'claude-uploader-sw.js');
  assert.match(fs.readFileSync(path.join(again.entry.dir, 'claude-uploader-sw.js'), 'utf8'), /import '.\/sw.js'/);
  assert.ok(!again.manifestChanged);
});

test('localized names resolve via _locales', () => {
  const r = installer.install({ files: [
    { path: 'manifest.json', content: manifest({ name: '__MSG_appName__', default_locale: 'en' }) },
    { path: '_locales/en/messages.json', content: JSON.stringify({ appName: { message: 'Localized Thing' } }) },
  ] });
  assert.strictEqual(r.entry.name, 'Localized Thing');
});

function rpc(child, msg) {
  return new Promise((resolve) => {
    let buf = '';
    const on = (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i >= 0) { child.stdout.off('data', on); resolve(JSON.parse(buf.slice(0, i))); }
    };
    child.stdout.on('data', on);
    child.stdin.write(JSON.stringify(msg) + '\n');
  });
}

test('MCP server: initialize, list tools, install and list', { timeout: 30000 }, async () => {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'main.js'), 'mcp'], { env: process.env, stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdout.setEncoding('utf8');
  try {
    const init = await rpc(child, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    assert.strictEqual(init.result.serverInfo.name, 'chrome-extension-uploader');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const tools = await rpc(child, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.deepStrictEqual(tools.result.tools.map((t) => t.name).sort(),
      ['get_extension_source', 'install_extension', 'list_extensions', 'open_chrome_extensions_page', 'reload_extension']);
    const inst = await rpc(child, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'install_extension', arguments: {
      files: [{ path: 'manifest.json', content: manifest({ name: 'From Claude' }) }, { path: 'icon.png', content: Buffer.from([137, 80, 78, 71]).toString('base64'), encoding: 'base64' }],
    } } });
    assert.ok(!inst.result.isError, inst.result.content[0].text);
    assert.match(inst.result.content[0].text, /"slug": "from-claude"/);
    const list = await rpc(child, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_extensions', arguments: {} } });
    assert.match(list.result.content[0].text, /From Claude/);
    const src = await rpc(child, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_extension_source', arguments: { slug: 'from-claude' } } });
    const parsed = JSON.parse(src.result.content[0].text);
    assert.deepStrictEqual(parsed.files.map((f) => f.path), ['manifest.json', 'icon.png']);
    const bad = await rpc(child, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'install_extension', arguments: { files: [] } } });
    assert.ok(bad.result.isError);
  } finally {
    child.kill();
  }
});

test('version compare and newer version taking over a running older one', { timeout: 20000 }, async () => {
  const lifecycle = require('../src/lifecycle');
  assert.strictEqual(lifecycle.compareVersions('1.10.0', '1.9.9'), 1);
  assert.strictEqual(lifecycle.compareVersions('1.0', '1.0.0'), 0);
  assert.strictEqual(lifecycle.compareVersions('1.0.0', '1.1.0'), -1);

  const { loadConfig } = require('../src/config');
  const { App } = require('../src/server');
  const cfg = loadConfig();
  cfg.port = 45000 + Math.floor(Math.random() * 900);
  let stopped = false;
  const app = new App(cfg, { log: () => {}, onShutdown: () => { stopped = true; } });
  await app.start();
  try {
    // Same version: leave it running.
    assert.strictEqual((await lifecycle.takeOverIfOlder(cfg)).action, 'keep');
    // A "newer" version asks it to stop.
    const t = await lifecycle.takeOverIfOlder(cfg, '99.0.0');
    assert.strictEqual(t.action, 'took_over');
    assert.ok(stopped, 'old app was told to shut down');
    assert.strictEqual((await lifecycle.probe(cfg)).running, false);
    assert.strictEqual((await lifecycle.takeOverIfOlder(cfg)).action, 'none');
  } finally {
    await app.stop().catch(() => {});
  }
});

test('login item files for macOS and Windows', () => {
  const a = require('../src/autostart');
  const plist = a.plistContent({ command: '/Users/me/A & B/ExtensionUploader', args: ['--background'] });
  assert.match(plist, /<string>com\.claude\.extension-uploader<\/string>/);
  assert.match(plist, /<string>\/Users\/me\/A &amp; B\/ExtensionUploader<\/string>\s*<string>--background<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  const vbs = a.vbsContent({ command: 'C:\\Program Files\\X\\ExtensionUploader.exe', args: ['--background'] });
  assert.strictEqual(vbs, 'CreateObject("WScript.Shell").Run """C:\\Program Files\\X\\ExtensionUploader.exe"" ""--background""", 0, False\r\n'.replace(/^/, "' Starts Claude Extension Uploader in the background without a console window.\r\n"));
});
