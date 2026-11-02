'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ceu-gh-'));
process.env.EXT_UPLOADER_HOME = home;
process.env.EXT_UPLOADER_PORT = String(46000 + Math.floor(Math.random() * 900));

const { writeZip } = require('../src/zip');
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

// ---- fake GitHub ----
const blobs = new Map();
const trees = new Map(); // commit sha -> tree entries
const commitDates = new Map();
let branches = {}; // name -> commit sha
let requests = [];

function commit(files, date) {
  const entries = [];
  const dirs = new Map();
  for (const [p, content] of Object.entries(files)) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const sha = sha1('blob' + buf.toString('base64'));
    blobs.set(sha, buf);
    entries.push({ path: p, type: 'blob', sha });
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      dirs.set(d, (dirs.get(d) || '') + p + sha);
    }
  }
  for (const [d, acc] of dirs) entries.push({ path: d, type: 'tree', sha: sha1('tree' + acc) });
  const c = sha1(JSON.stringify(entries) + date);
  trees.set(c, entries);
  commitDates.set(c, date);
  return c;
}

const server = http.createServer((req, res) => {
  requests.push(req.url);
  const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.headers.authorization !== 'Bearer good-token') return json({ message: 'Bad credentials' }, 401);
  let m;
  if ((m = /^\/repos\/me\/exts\/branches/.exec(req.url))) {
    return json(Object.entries(branches).map(([name, sha]) => ({ name, commit: { sha } })));
  }
  if ((m = /^\/repos\/me\/exts\/git\/trees\/(\w+)/.exec(req.url))) return json({ tree: trees.get(m[1]) });
  if ((m = /^\/repos\/me\/exts\/commits\/(\w+)/.exec(req.url))) return json({ commit: { committer: { date: commitDates.get(m[1]) } } });
  if ((m = /^\/repos\/me\/exts\/git\/blobs\/(\w+)/.exec(req.url))) {
    return json({ content: blobs.get(m[1]).toString('base64').replace(/(.{60})/g, '$1\n'), encoding: 'base64' });
  }
  json({ message: 'Not Found' }, 404);
});

const ext = (version, extra = '') => ({
  'extensions/cloud-ext/manifest.json': JSON.stringify({ manifest_version: 3, name: 'Cloud Ext', version }),
  'extensions/cloud-ext/popup.js': `console.log(${JSON.stringify(version + extra)})`,
  'README.md': 'repo',
});

test('GitHub sync installs from any branch, updates, and never downgrades', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { loadConfig } = require('../src/config');
  const { App } = require('../src/server');
  const installer = require('../src/installer');
  const cfg = loadConfig();
  const app = new App(cfg, { log: () => {} });
  const apiBase = `http://127.0.0.1:${server.address().port}`;
  const popup = () => fs.readFileSync(path.join(installer.getEntry('cloud-ext').dir, 'popup.js'), 'utf8');

  try {
    // Wrong token -> clear error, nothing installed.
    cfg.github = { enabled: true, repo: 'me/exts', token: 'bad', folder: 'extensions', apiBase };
    await app.github.poll();
    assert.match(app.github.status.lastError, /rejected the token/);

    cfg.github.token = 'good-token';
    const mainV1 = commit(ext('1.0'), '2026-01-01T00:00:00Z');
    const claudeV2 = commit(ext('2.0'), '2026-01-02T00:00:00Z');
    branches = { main: mainV1, 'claude/one': claudeV2 };
    let r = await app.github.poll();
    assert.strictEqual(app.github.status.lastError, null);
    assert.strictEqual(r.installed, 1, 'only the newest version is installed');
    assert.strictEqual(installer.getEntry('cloud-ext').version, '2.0');

    // Nothing changed -> no work.
    requests = [];
    r = await app.github.poll();
    assert.strictEqual(r.installed, 0);
    assert.deepStrictEqual(requests.map((u) => u.split('?')[0]), ['/repos/me/exts/branches']);

    // A new cloud session branches off main (old v1 content, but a newer commit) -> must NOT downgrade.
    branches['claude/two'] = commit({ ...ext('1.0'), 'other.txt': 'x' }, '2026-01-03T00:00:00Z');
    r = await app.github.poll();
    assert.strictEqual(r.installed, 0);
    assert.strictEqual(installer.getEntry('cloud-ext').version, '2.0');

    // That session then pushes an update -> installed.
    branches['claude/two'] = commit(ext('3.0', '-new'), '2026-01-04T00:00:00Z');
    r = await app.github.poll();
    assert.strictEqual(r.installed, 1);
    assert.strictEqual(installer.getEntry('cloud-ext').version, '3.0');
    assert.match(popup(), /3\.0-new/);

    // Renaming the extension in the repo still updates the same installed one (tracked by repo path).
    branches['claude/two'] = commit({ ...ext('3.1'), 'extensions/cloud-ext/manifest.json': JSON.stringify({ manifest_version: 3, name: 'Cloud Ext Renamed', version: '3.1' }) }, '2026-01-05T00:00:00Z');
    await app.github.poll();
    assert.strictEqual(installer.getEntry('cloud-ext').name, 'Cloud Ext Renamed');
    assert.strictEqual(installer.loadRegistry().extensions.length, 1);

    // A zip committed into the folder also works.
    const zip = writeZip([{ name: 'manifest.json', data: JSON.stringify({ manifest_version: 3, name: 'Zipped Cloud', version: '1.0' }) }]);
    branches['claude/three'] = commit({ 'extensions/zipped.zip': zip }, '2026-01-06T00:00:00Z');
    r = await app.github.poll();
    assert.strictEqual(r.installed, 1);
    assert.ok(installer.getEntry('zipped-cloud'));

    // Folder set to "extensions" but the repo has extensions at the top level: falls back to the root.
    branches = { main: commit({
      'README.md': '# x',
      'fallback-ext/manifest.json': JSON.stringify({ manifest_version: 3, name: 'Fallback Ext', version: '1.0' }),
    }, '2026-01-07T00:00:00Z') };
    r = await app.github.poll();
    assert.strictEqual(r.installed, 1);
    assert.ok(installer.getEntry('fallback-ext'));
    assert.match(app.github.status.note, /no "extensions\/" folder/);

    // Dedicated extensions repo: each top-level folder is an extension (folder setting empty).
    cfg.github.folder = '';
    branches = { main: commit({
      'README.md': '# My extensions',
      'CLAUDE.md': 'notes',
      '.github/workflows/x.yml': 'on: push',
      'docs/notes.md': 'not an extension',
      'tab-counter/manifest.json': JSON.stringify({ manifest_version: 3, name: 'Tab Counter', version: '1.0' }),
      'tab-counter/popup.html': '<p>tabs</p>',
      'dark-mode/manifest.json': JSON.stringify({ manifest_version: 3, name: 'Dark Mode', version: '1.0' }),
    }, '2026-02-01T00:00:00Z') };
    r = await app.github.poll();
    assert.strictEqual(app.github.status.lastError, null);
    assert.strictEqual(r.installed, 2);
    assert.strictEqual(app.github.status.note, null);
    assert.ok(installer.getEntry('tab-counter'));
    assert.ok(installer.getEntry('dark-mode'));
    assert.strictEqual(app.github.publicStatus().folder, '');

    // Settings validation via the app.
    assert.throws(() => app.setGithub({ repo: 'not a repo' }), /owner\/name/);
    const st = app.setGithub({ repo: 'https://github.com/me/exts.git', enabled: false });
    assert.strictEqual(st.repo, 'me/exts');
    assert.strictEqual(st.hasToken, true);
  } finally {
    app.github.stop();
    server.close();
  }
});
