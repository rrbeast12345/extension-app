'use strict';
// The app's web UI (single page, no external resources).
const { ICON_SVG_TIGHT, iconDataUri } = require('./icon');
const { setupPrompt } = require('./setup-prompt');

function renderUi({ token, port, platform, mcp, version }) {
  const boot = JSON.stringify({ token, port, platform, mcp, setupPrompt: setupPrompt() }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Extension Uploader</title>
<link rel="icon" type="image/svg+xml" href="${iconDataUri(ICON_SVG_TIGHT)}">
<style>
:root{--bg:#f6f5f2;--card:#fff;--text:#1d1c1a;--muted:#6b6862;--line:#e4e1da;--accent:#c96442;--accent-ink:#fff;--ok:#1f7a4d;--ok-bg:#e5f4ec;--warn:#9a6200;--warn-bg:#fdf3dc;--err:#b3261e;--err-bg:#fbe9e7;--code:#f1efea}
@media (prefers-color-scheme: dark){:root{--bg:#1b1a18;--card:#252421;--text:#ecebe7;--muted:#a19d95;--line:#383631;--accent:#d97757;--accent-ink:#1b1a18;--ok:#6fcf97;--ok-bg:#1f3328;--warn:#f2c46d;--warn-bg:#3a3020;--err:#f28b82;--err-bg:#3d2423;--code:#2f2d29}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:880px;margin:0 auto;padding:28px 16px 60px}
header{display:flex;align-items:center;gap:12px;margin-bottom:20px;flex-wrap:wrap}
h1{font-size:20px;margin:0;flex:1;letter-spacing:-.01em;display:flex;align-items:center;gap:10px}
.logo{width:36px;height:36px;flex:none;display:block}
h2{font-size:15px;margin:0 0 12px}
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600}
.pill.ok{background:var(--ok-bg);color:var(--ok)} .pill.bad{background:var(--err-bg);color:var(--err)}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;margin-bottom:16px}
.muted{color:var(--muted)} .small{font-size:12px}
button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--text);padding:6px 12px;border-radius:8px;cursor:pointer}
button:hover{border-color:var(--muted)}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);font-weight:600}
button.link{border:none;background:none;padding:0;color:var(--accent);cursor:pointer}
code,.path{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;background:var(--code);padding:2px 6px;border-radius:5px;word-break:break-all}
ol{margin:0;padding-left:20px} ol li{margin:8px 0}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#drop{border:2px dashed var(--line);border-radius:12px;padding:30px 16px;text-align:center;cursor:pointer;transition:.15s}
#drop.over{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 8%,transparent)}
#drop strong{font-size:15px}
select{font:inherit;padding:5px 8px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text);max-width:100%}
.banner{border-radius:10px;padding:12px 14px;margin-top:14px;font-size:13px}
.banner.ok{background:var(--ok-bg)} .banner.warn{background:var(--warn-bg)} .banner.err{background:var(--err-bg)}
.banner .row{margin-top:8px}
.ext{display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--line);align-items:flex-start}
.ext:first-of-type{border-top:none}
.ext .info{flex:1;min-width:0}
.ext .name{font-weight:600}
.tag{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap}
.tag.loaded{background:var(--ok-bg);color:var(--ok)} .tag.not_loaded,.tag.other_copy{background:var(--warn-bg);color:var(--warn)}
.tag.disabled,.tag.unknown{background:var(--code);color:var(--muted)}
.actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.actions button{padding:4px 9px;font-size:12px}
.log{max-height:220px;overflow:auto;font-size:12px}
.log div{padding:4px 0;border-top:1px solid var(--line)} .log div:first-child{border-top:none}
.lvl-error{color:var(--err)} .lvl-success{color:var(--ok)} .lvl-warn,.lvl-action{color:var(--warn)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
@media (max-width:700px){.grid{grid-template-columns:1fr}.ext{flex-wrap:wrap}.ext .info{flex-basis:100%}.actions{justify-content:flex-start;width:100%}}
pre{white-space:pre-wrap;word-break:break-all;margin:6px 0 0}
label.switch{display:flex;gap:8px;align-items:center;cursor:pointer}
.form{display:grid;grid-template-columns:140px 1fr;gap:8px 12px;align-items:center;margin:12px 0}
.form input[type=text],.form input[type=password]{font:inherit;padding:6px 9px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text);width:100%}
@media (max-width:700px){.form{grid-template-columns:1fr}}
details summary{cursor:pointer;color:var(--accent)}
#start{border-color:var(--accent)}
#start ol li{margin:10px 0}
</style>
</head>
<body>
<main>
  <header>
    <h1><img class="logo" src="${iconDataUri(ICON_SVG_TIGHT)}" alt=""> Extension Uploader <span class="muted small" style="font-weight:400">v${version || ''}</span></h1>
    <span id="pill" class="pill bad"><span class="dot"></span><span id="pilltext">Checking Chrome…</span></span>
  </header>

  <section class="card" id="setup" hidden>
    <h2>One-time setup: connect Chrome</h2>
    <p class="muted" style="margin-top:0">Chrome only lets you add your own extensions through its Extensions page, so this app uses a small helper extension, the <b>Claude Extension Bridge</b>, to reload your extensions automatically. Set it up once:</p>
    <ol>
      <li><button id="openChrome">Open Chrome's Extensions page</button> <span class="muted small">(or type <code>chrome://extensions</code> in Chrome)</span></li>
      <li>Turn on <b>Developer mode</b> (top-right corner).</li>
      <li>Click <b>Load unpacked</b> and choose this folder:<br>
        <span class="path" id="bridgePath"></span>
        <div class="row" style="margin-top:6px"><button id="copyBridge">Copy path</button><button id="revealBridge">Show folder</button></div>
        <div class="muted small" style="margin-top:4px" id="pickerTip"></div></li>
    </ol>
    <p class="muted small" style="margin-bottom:0">This message goes away when the bridge connects. If you close this app, the bridge reconnects within about 30 seconds of reopening it.</p>
  </section>

  <section class="card" id="start" hidden>
    <h2>Start here: let Claude set everything up</h2>
    <p class="muted" style="margin-top:0">Claude can make the Chrome extensions you ask for and send them straight to this app. To set that up, Claude needs a free online folder for your extensions (a GitHub "repository"). You don't need to know any coding: Claude does the work and tells you each step.</p>
    <ol>
      <li>If you don't have one yet, make a free GitHub account at <span class="path">github.com/signup</span>.</li>
      <li><button class="primary" id="copySetup">Copy setup message</button></li>
      <li>Open Claude at <span class="path">claude.ai</span>, paste the message (<span class="pasteKey"></span>) and send it.</li>
      <li>Follow Claude's steps. At the end, Claude tells you what to type in the <b>Install from cloud chats</b> box further down this page.</li>
    </ol>
    <p class="muted small" style="margin-bottom:0">This box goes away once the app is connected to your repository. You can copy the message again from the <b>Install from cloud chats</b> box.</p>
  </section>

  <section class="card">
    <div id="drop" tabindex="0" role="button" aria-label="Upload extension zip">
      <strong>Drop an extension .zip here</strong>
      <div class="muted">or click to choose. New extensions are added, existing ones are updated and reloaded.</div>
      <input type="file" id="file" accept=".zip,application/zip" multiple hidden>
    </div>
    <div class="row" style="margin-top:12px">
      <span class="muted small">Install as</span>
      <select id="target"><option value="">Auto: match by extension name</option></select>
    </div>
    <div id="result"></div>
  </section>

  <section class="card">
    <h2>Your extensions</h2>
    <div id="list"></div>
  </section>

  <div class="grid">
    <section class="card">
      <h2>Let Claude install directly</h2>
      <p class="muted small" style="margin-top:0">Claude can then install and update extensions itself. No zip needed.</p>
      <div class="row"><button class="primary" id="connectDesktop">Add to Claude Desktop</button></div>
      <div class="muted small" id="desktopNote" style="margin-top:6px">Restart Claude Desktop after adding.</div>
      <p class="small" style="margin:14px 0 4px"><b>Claude Code</b>: run this once in a terminal:</p>
      <pre><code id="ccCmd"></code></pre>
      <div class="row" style="margin-top:6px"><button id="copyCc">Copy command</button></div>
    </section>
    <section class="card">
      <h2>Settings</h2>
      <label class="switch" style="margin-bottom:10px"><input type="checkbox" id="autostart"> <span>Start automatically when I log in (runs in the background)</span></label>
      <label class="switch"><input type="checkbox" id="watch"> <span>Install extension zips as soon as they land in Downloads</span></label>
      <p class="muted small" id="watchDir"></p>
      <p class="muted small" style="margin-bottom:0">Only zips that contain a <code>manifest.json</code> are used. Great for zips you download from claude.ai.</p>
    </section>
  </div>

  <section class="card" id="cloud">
    <h2>Install from cloud chats (GitHub)</h2>
    <p class="muted small" style="margin-top:0">Cloud chats (like Claude Code on the web) can't reach this computer directly. Instead, they push the extension to a GitHub repo, and this app picks it up from any branch within about 20 seconds.</p>
    <div class="form">
      <label class="small" for="ghRepo">Repo</label><input type="text" id="ghRepo" placeholder="owner/repo-name" autocomplete="off" spellcheck="false">
      <label class="small" for="ghFolder">Folder in repo</label><input type="text" id="ghFolder" placeholder="Leave empty: each top-level folder is an extension" autocomplete="off" spellcheck="false">
      <label class="small" for="ghToken">GitHub token</label><input type="password" id="ghToken" placeholder="github_pat_…" autocomplete="off">
    </div>
    <div class="row">
      <label class="switch"><input type="checkbox" id="ghEnabled"> <span>Watch this repo</span></label>
      <button class="primary" id="ghSave">Save</button>
      <button id="ghCheck">Check now</button>
    </div>
    <p class="small" id="ghStatus" style="margin-bottom:0"></p>
    <details style="margin-top:10px" class="small">
      <summary>How to make a token (1 minute)</summary>
      <ol>
        <li>Open <span class="path">github.com/settings/personal-access-tokens/new</span> (Settings, then Developer settings, then Fine-grained tokens).</li>
        <li>Name it "Extension Uploader". Set the expiration you like.</li>
        <li><b>Repository access</b>: Only select repositories, then pick your repo.</li>
        <li><b>Permissions</b>: Repository permissions, then <b>Contents: Read-only</b>. Nothing else.</li>
        <li>Generate the token, paste it above, and click Save.</li>
      </ol>
      <p>Best: use a repo just for extensions, with each extension in its own top-level folder (leave "Folder in repo" empty). That repo's README and CLAUDE.md tell cloud chats what to do. See this app's README for a template.</p>
    </details>
    <details style="margin-top:6px" class="small">
      <summary>Don't have a repo yet? Let Claude make one</summary>
      <p>Copy this message, paste it into Claude (<span class="path">claude.ai</span>) and send it. Claude makes your extensions repo and walks you through the token and this box, one step at a time.</p>
      <div class="row"><button id="copySetup2">Copy setup message</button></div>
    </details>
  </section>

  <section class="card">
    <h2>Activity</h2>
    <div class="log" id="log"><span class="muted">Nothing yet.</span></div>
  </section>
  <p class="muted small">Extensions live in <span class="path" id="homePath"></span></p>
</main>
<script>
const BOOT = ${boot};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state = null, lastJson = '', ghFilled = false;

async function api(method, path, body, raw) {
  const opts = { method, headers: { Authorization: 'Bearer ' + BOOT.token } };
  if (raw) { opts.body = raw; opts.headers['Content-Type'] = 'application/zip'; }
  else if (body) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
  return j;
}

function shellQuote(s) {
  if (BOOT.platform === 'win32') return '"' + s + '"';
  return /^[\\w\\/.:-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\\\''") + "'";
}
$('#ccCmd').textContent = 'claude mcp add --scope user chrome-extension-uploader -- ' + [BOOT.mcp.command, ...BOOT.mcp.args].map(shellQuote).join(' ');
$('#pickerTip').textContent = BOOT.platform === 'darwin'
  ? 'Tip: in the folder picker press Cmd+Shift+G, paste the path, press Enter, then click Select.'
  : 'Tip: paste the path into the folder picker\\'s address bar, press Enter, then click Select Folder.';

async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch (e) { await api('POST', '/api/copy', { text }).catch(() => {}); }
}
function flash(btn, text) { const t = btn.textContent; btn.textContent = text; setTimeout(() => (btn.textContent = t), 1400); }

function statusTag(c) {
  return { loaded: 'Running in Chrome', not_loaded: 'Needs one-time Load unpacked', other_copy: 'Chrome is running a different copy', disabled: 'Turned off in Chrome', unknown: 'Chrome not connected' }[c] || c;
}

function render(s) {
  const b = s.bridge;
  $('#pill').className = 'pill ' + (b.connected ? 'ok' : 'bad');
  $('#pilltext').textContent = b.connected ? (b.outdated ? 'Chrome connected (bridge update available: reload it)' : 'Chrome connected') : 'Chrome not connected';
  $('#setup').hidden = b.connected;
  $('#start').hidden = !!s.github.repo;
  $('#bridgePath').textContent = b.path;
  $('#homePath').textContent = s.home;
  $('#watch').checked = s.watch.enabled;
  $('#autostart').checked = !!(s.autostart && s.autostart.enabled);
  $('#watchDir').textContent = 'Watching: ' + s.watch.dir;
  const g = s.github;
  if (!ghFilled) { $('#ghRepo').value = g.repo; $('#ghFolder').value = g.folder; ghFilled = true; }
  $('#ghToken').placeholder = g.hasToken ? 'Saved. Paste a new one to replace it' : 'github_pat_…';
  $('#ghEnabled').checked = g.enabled;
  const gs = $('#ghStatus');
  if (!g.enabled) { gs.className = 'small muted'; gs.textContent = 'Off.'; }
  else if (g.lastError) { gs.className = 'small lvl-error'; gs.textContent = g.lastError; }
  else if (g.note) { gs.className = 'small lvl-warn'; gs.textContent = g.note; }
  else {
    gs.className = 'small lvl-success';
    gs.textContent = 'Watching ' + g.repo + ' (' + (g.folder ? g.folder + '/' : 'top-level folders') + ' on every branch)' + (g.lastCheck ? '. Last checked ' + new Date(g.lastCheck).toLocaleTimeString() : '') +
      (g.lastInstall ? '. Last install: ' + g.lastInstall.path + ' from ' + g.lastInstall.branch + ' at ' + new Date(g.lastInstall.time).toLocaleTimeString() : '') + '.';
  }

  const sel = $('#target'); const cur = sel.value;
  sel.innerHTML = '<option value="">Auto: match by extension name</option>' +
    s.extensions.map((e) => '<option value="' + esc(e.slug) + '">Update: ' + esc(e.name) + '</option>').join('');
  sel.value = s.extensions.some((e) => e.slug === cur) ? cur : '';

  $('#list').innerHTML = s.extensions.length ? s.extensions.map((e) =>
    '<div class="ext"><div class="info"><div class="row"><span class="name">' + esc(e.name) + '</span><span class="muted small">v' + esc(e.version) +
    '</span><span class="tag ' + e.chrome + '">' + statusTag(e.chrome) + '</span></div>' +
    (e.description ? '<div class="muted small">' + esc(e.description) + '</div>' : '') +
    '<div class="small" style="margin-top:4px"><span class="path">' + esc(e.path) + '</span></div>' +
    '<div class="muted small">Updated ' + new Date(e.updatedAt).toLocaleString() + (e.fullReload ? '' : ' · code-only reloads') + '</div></div>' +
    '<div class="actions">' +
      (e.chrome === 'not_loaded' || e.chrome === 'other_copy' ? '<button class="primary" data-act="load" data-slug="' + esc(e.slug) + '">How to fix</button>' : '') +
      (e.chrome === 'loaded' ? '<button data-act="reload" data-slug="' + esc(e.slug) + '">Reload</button>' : '') +
      '<button data-act="copy" data-path="' + esc(e.path) + '">Copy path</button>' +
      '<button data-act="reveal" data-slug="' + esc(e.slug) + '">Show folder</button>' +
      '<button data-act="remove" data-slug="' + esc(e.slug) + '" data-name="' + esc(e.name) + '">Remove</button>' +
    '</div></div>').join('') : '<span class="muted">No extensions yet. Drop a zip above or ask Claude to install one.</span>';

  $('#log').innerHTML = s.events.length ? s.events.map((ev) =>
    '<div class="lvl-' + ev.level + '"><span class="muted">' + new Date(ev.time).toLocaleTimeString() + '</span> ' + esc(ev.message) + '</div>').join('')
    : '<span class="muted">Nothing yet.</span>';
}

async function refresh() {
  try {
    const s = await api('GET', '/api/status');
    const j = JSON.stringify(s);
    state = s;
    if (j !== lastJson) { lastJson = j; render(s); }
  } catch (e) {
    $('#pill').className = 'pill bad'; $('#pilltext').textContent = 'App not running';
  }
}

function showResult(r, isErr) {
  const box = $('#result');
  if (isErr) { box.innerHTML = '<div class="banner err">' + esc(r) + '</div>'; return; }
  const cls = r.status === 'reloaded' ? 'ok' : (r.status === 'needs_load_unpacked' ? 'warn' : (r.status || '').includes('failed') ? 'err' : 'warn');
  let html = '<div class="banner ' + cls + '">' + esc(r.message);
  for (const w of r.warnings || []) html += '<div style="margin-top:6px"><b>Note:</b> ' + esc(w) + '</div>';
  if (r.status === 'needs_load_unpacked') {
    html += '<div class="row"><span class="path">' + esc(r.path) + '</span></div><div class="row">' +
      '<button data-act="copy" data-path="' + esc(r.path) + '">Copy path</button>' +
      '<button data-act="chrome">Open Chrome Extensions</button></div>';
  }
  box.innerHTML = html + '</div>';
}

async function upload(files) {
  for (const f of files) {
    if (!/\\.zip$/i.test(f.name)) { showResult(f.name + ' is not a .zip file.', true); continue; }
    $('#result').innerHTML = '<div class="banner warn">Installing ' + esc(f.name) + '…</div>';
    try {
      const t = $('#target').value;
      const r = await api('POST', '/api/install?source=upload' + (t ? '&target=' + encodeURIComponent(t) : ''), null, f);
      showResult(r);
    } catch (e) { showResult(f.name + ': ' + e.message, true); }
    refresh();
  }
}

const drop = $('#drop');
drop.addEventListener('click', () => $('#file').click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') $('#file').click(); });
$('#file').addEventListener('change', (e) => { upload([...e.target.files]); e.target.value = ''; });
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => upload([...e.dataTransfer.files]));
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const { act, slug, path } = btn.dataset;
  try {
    if (act === 'copy') { await copy(path); flash(btn, 'Copied'); }
    else if (act === 'reveal') await api('POST', '/api/reveal', { slug });
    else if (act === 'chrome') await api('POST', '/api/open-chrome-extensions', {});
    else if (act === 'reload') { const r = await api('POST', '/api/reload', { slug }); flash(btn, r.method === 'none' ? 'Turned off' : 'Reloaded'); }
    else if (act === 'load') {
      const ext = state.extensions.find((x) => x.slug === slug);
      await copy(ext.path);
      await api('POST', '/api/open-chrome-extensions', {});
      const pre = ext.chrome === 'other_copy' ? 'Chrome is running a different copy of "' + ext.name + '" from another folder. On the Chrome Extensions page, first click Remove on the old one. Then ' : 'Path copied. On the Chrome Extensions page ';
      showResult({ status: 'needs_load_unpacked', path: ext.path, message: pre + 'click "Load unpacked" and choose this folder (Developer mode must be on; the path is on your clipboard). ' + $('#pickerTip').textContent });
    } else if (act === 'remove') {
      if (!confirm('Remove "' + btn.dataset.name + '"? Chrome will ask to confirm uninstalling it, and its folder will be deleted.')) return;
      await api('POST', '/api/remove', { slug });
    }
  } catch (err) { showResult(err.message, true); }
  refresh();
});

$('#openChrome').onclick = () => api('POST', '/api/open-chrome-extensions', {}).catch((e) => showResult(e.message, true));
$('#copyBridge').onclick = async (e) => { await copy(state.bridge.path); flash(e.target, 'Copied'); };
$('#revealBridge').onclick = () => api('POST', '/api/reveal', { what: 'bridge' });
for (const b of document.querySelectorAll('.pasteKey')) b.textContent = BOOT.platform === 'darwin' ? 'Cmd+V' : 'Ctrl+V';
for (const id of ['#copySetup', '#copySetup2']) $(id).onclick = async (e) => { await copy(BOOT.setupPrompt); flash(e.target, 'Copied'); };
$('#copyCc').onclick = async (e) => { await copy($('#ccCmd').textContent); flash(e.target, 'Copied'); };
$('#connectDesktop').onclick = async (e) => {
  try { const r = await api('POST', '/api/connect-claude-desktop', {}); $('#desktopNote').textContent = 'Added to ' + r.file + '. Quit and reopen Claude Desktop.'; flash(e.target, 'Added'); }
  catch (err) { $('#desktopNote').textContent = err.message; }
};
async function saveGithub(enabledOverride) {
  const body = { repo: $('#ghRepo').value, folder: $('#ghFolder').value, enabled: enabledOverride !== undefined ? enabledOverride : $('#ghEnabled').checked };
  if ($('#ghToken').value.trim()) body.token = $('#ghToken').value.trim();
  if (!body.repo.trim()) body.enabled = false;
  try { await api('POST', '/api/github', body); $('#ghToken').value = ''; return true; }
  catch (err) { const gs = $('#ghStatus'); gs.className = 'small lvl-error'; gs.textContent = err.message; return false; }
}
$('#ghSave').onclick = async (e) => {
  if (!$('#ghEnabled').checked && $('#ghRepo').value.trim()) $('#ghEnabled').checked = true;
  if (await saveGithub()) flash(e.target, 'Saved');
  lastJson = ''; refresh();
};
$('#ghEnabled').onchange = async (e) => { if (!(await saveGithub(e.target.checked))) e.target.checked = false; lastJson = ''; refresh(); };
$('#ghCheck').onclick = async (e) => {
  e.target.textContent = 'Checking…';
  try { const r = await api('POST', '/api/github/check', {}); e.target.textContent = r.installed ? 'Installed ' + r.installed : 'Up to date'; }
  catch (err) { e.target.textContent = 'Failed'; }
  setTimeout(() => (e.target.textContent = 'Check now'), 1600);
  lastJson = ''; refresh();
};
$('#autostart').onchange = (e) => api('POST', '/api/autostart', { enabled: e.target.checked }).catch((err) => showResult(err.message, true)).then(() => { lastJson = ''; refresh(); });
$('#watch').onchange = (e) => api('POST', '/api/settings', { watchDownloads: e.target.checked }).then(refresh);

refresh();
setInterval(refresh, 1500);
</script>
</body>
</html>`;
}

module.exports = { renderUi };
