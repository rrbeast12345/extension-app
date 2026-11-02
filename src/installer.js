'use strict';
// Core logic: turn a zip / folder / file list into an unpacked extension folder
// that Chrome can load, and keep a registry of what we manage.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readZip } = require('./zip');
const { paths, ensureDirs, BRIDGE_ID } = require('./config');

const HOOK_FILE = 'claude-uploader-hook.js';
const SW_WRAPPER = 'claude-uploader-sw.js';
const INJECTED = new Set([HOOK_FILE, SW_WRAPPER]);
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\.git\/)/;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

// ---------- Chrome extension IDs ----------
function hashToId(buf) {
  const hex = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

/** ID Chrome assigns to an unpacked extension loaded from `absPath` (no "key" in manifest). */
function chromeIdFromPath(absPath, platform = process.platform) {
  if (platform === 'win32') {
    // Chrome upper-cases the drive letter and hashes the UTF-16LE path bytes.
    let p = absPath.replace(/\//g, '\\');
    if (/^[a-z]:/.test(p)) p = p[0].toUpperCase() + p.slice(1);
    return hashToId(Buffer.from(p, 'utf16le'));
  }
  return hashToId(Buffer.from(absPath, 'utf8'));
}

function chromeIdFromKey(base64Key) {
  return hashToId(Buffer.from(String(base64Key).replace(/\s+/g, ''), 'base64'));
}

// ---------- helpers ----------
function slugify(name) {
  const s = String(name || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || 'extension';
}

function safeRel(p) {
  const n = String(p).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!n || n.startsWith('/') || /^[a-zA-Z]:/.test(n)) throw new Error(`Unsafe path in extension: ${p}`);
  const parts = n.split('/');
  if (parts.some((x) => x === '..')) throw new Error(`Unsafe path in extension: ${p}`);
  return parts.filter((x) => x && x !== '.').join('/');
}

/** Lenient JSON (Chrome tolerates comments in manifest.json). */
function parseJsonLenient(text, label) {
  text = String(text).replace(/^﻿/, '');
  try {
    return JSON.parse(text);
  } catch (e1) {
    // strip // and /* */ comments outside strings, then trailing commas
    let out = '';
    let inStr = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        out += c;
        if (c === '\\') { out += text[++i] || ''; continue; }
        if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; out += c; continue; }
      if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
      if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; continue; }
      out += c;
    }
    out = out.replace(/,(\s*[}\]])/g, '$1');
    try {
      return JSON.parse(out);
    } catch {
      throw new Error(`${label} is not valid JSON: ${e1.message}`);
    }
  }
}

/** Resolve "__MSG_name__" using _locales/<default_locale>/messages.json. */
function resolveMessage(value, manifest, files) {
  const m = /^__MSG_(.+)__$/.exec(String(value || ''));
  if (!m) return value;
  const loc = manifest.default_locale || 'en';
  const buf = files.get(`_locales/${loc}/messages.json`);
  if (!buf) return value;
  try {
    const msgs = parseJsonLenient(buf.toString('utf8'), 'messages.json');
    const key = Object.keys(msgs).find((k) => k.toLowerCase() === m[1].toLowerCase());
    return key && msgs[key].message ? msgs[key].message : value;
  } catch {
    return value;
  }
}

// ---------- collecting files ----------
function addFile(map, rel, data) {
  rel = safeRel(rel);
  if (!rel || JUNK.test(rel) || JUNK.test(rel + '/')) return;
  map.set(rel, data);
}

function filesFromZip(buf) {
  const map = new Map();
  for (const e of readZip(buf)) addFile(map, e.name, e.data);
  return map;
}

function filesFromFolder(dir) {
  const map = new Map();
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Folder not found: ${dir}`);
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) addFile(map, path.relative(root, full), fs.readFileSync(full));
    }
  };
  walk(root);
  return map;
}

function filesFromList(list) {
  if (!Array.isArray(list)) throw new Error('"files" must be an array of { path, content, encoding? }.');
  const map = new Map();
  for (const f of list) {
    if (!f || typeof f.path !== 'string') throw new Error('Each file needs a "path".');
    const enc = f.encoding === 'base64' ? 'base64' : 'utf8';
    addFile(map, f.path, Buffer.from(f.content == null ? '' : String(f.content), enc));
  }
  return map;
}

/** If manifest.json is inside a single sub-folder, make that folder the root. */
function normalizeRoot(map) {
  const manifests = [...map.keys()].filter((k) => k === 'manifest.json' || k.endsWith('/manifest.json'));
  if (!manifests.length) throw new Error('No manifest.json found. A Chrome extension needs a manifest.json file.');
  const depth = (k) => k.split('/').length;
  manifests.sort((a, b) => depth(a) - depth(b));
  if (manifests.length > 1 && depth(manifests[0]) === depth(manifests[1])) {
    throw new Error(`Found several manifest.json files (${manifests.slice(0, 3).join(', ')}). Upload one extension at a time.`);
  }
  const prefix = manifests[0].slice(0, -'manifest.json'.length);
  if (!prefix) return map;
  const out = new Map();
  for (const [k, v] of map) if (k.startsWith(prefix)) out.set(k.slice(prefix.length), v);
  return out;
}

// ---------- reload hook injection ----------
function hookSource() {
  return `// Added by Claude Extension Uploader so updates apply instantly (full reload,
// including manifest changes). It only reacts to the uploader's bridge extension.
// Harmless to keep; removed automatically if you export the source.
try {
  chrome.runtime.onMessageExternal.addListener(function (msg, sender, reply) {
    if (sender && sender.id === '${BRIDGE_ID}' && msg && msg.type === 'claude-uploader-reload') {
      reply({ ok: true });
      setTimeout(function () { chrome.runtime.reload(); }, 50);
    }
  });
} catch (e) {}
`;
}

/**
 * Returns { manifest, files, hooked } where manifest/files include the reload hook when possible.
 * `files` is mutated.
 */
function injectHook(manifest, files) {
  const m = JSON.parse(JSON.stringify(manifest));
  const bg = m.background || {};
  let hooked = false;

  if (m.manifest_version === 3 || m.manifest_version === undefined) {
    if (bg.service_worker) {
      const sw = safeRel(bg.service_worker);
      if (!files.has(sw)) return { manifest: m, files, hooked: false };
      const dir = sw.includes('/') ? sw.slice(0, sw.lastIndexOf('/') + 1) : '';
      const base = sw.slice(dir.length);
      const wrapper = dir + SW_WRAPPER;
      const src = bg.type === 'module'
        ? `import '/${HOOK_FILE}';\nimport './${base}';\n`
        : `importScripts('/${HOOK_FILE}', './${base}');\n`;
      files.set(wrapper, Buffer.from(`// Added by Claude Extension Uploader (loads the reload hook, then your worker).\n${src}`));
      m.background = { ...bg, service_worker: wrapper };
      hooked = true;
    } else if (!m.background) {
      m.background = { service_worker: HOOK_FILE };
      hooked = true;
    }
  } else if (m.manifest_version === 2 && Array.isArray(bg.scripts)) {
    m.background = { ...bg, scripts: [HOOK_FILE, ...bg.scripts] };
    hooked = true;
  }

  if (hooked) {
    files.set(HOOK_FILE, Buffer.from(hookSource()));
    // If the extension restricts which extensions may message it, allow the bridge.
    const ec = m.externally_connectable;
    if (ec && typeof ec === 'object') {
      const ids = Array.isArray(ec.ids) ? ec.ids : [];
      if (!ids.includes('*') && !ids.includes(BRIDGE_ID)) ec.ids = [...ids, BRIDGE_ID];
    }
  }
  return { manifest: m, files, hooked };
}

/**
 * If the upload is a folder we prepared earlier (e.g. someone zipped ~/ClaudeExtensions/extensions/x
 * and re-uploaded it), strip our hook so we don't wrap it twice. Mutates and returns manifest.
 */
function unwrapPrepared(manifest, files) {
  const bg = manifest.background;
  if (bg && typeof bg.service_worker === 'string') {
    const sw = bg.service_worker.replace(/^\.?\//, '');
    if (sw === HOOK_FILE) {
      delete manifest.background;
    } else if (sw.split('/').pop() === SW_WRAPPER && files.has(sw)) {
      const src = files.get(sw).toString('utf8');
      const m = /(?:import\s+|,\s*)['"]\.\/([^'"]+)['"]/.exec(src);
      if (m) {
        const dir = sw.slice(0, sw.length - SW_WRAPPER.length);
        bg.service_worker = dir + m[1];
      }
    }
  }
  if (bg && Array.isArray(bg.scripts)) bg.scripts = bg.scripts.filter((s) => s !== HOOK_FILE);
  for (const k of [...files.keys()]) if (INJECTED.has(k.split('/').pop())) files.delete(k);
  return manifest;
}

// ---------- registry ----------
function loadRegistry() {
  try {
    const r = JSON.parse(fs.readFileSync(paths().registry, 'utf8'));
    return Array.isArray(r.extensions) ? r : { extensions: [] };
  } catch {
    return { extensions: [] };
  }
}
function saveRegistry(reg) {
  ensureDirs();
  const p = paths().registry;
  fs.writeFileSync(p + '.tmp', JSON.stringify(reg, null, 2));
  fs.renameSync(p + '.tmp', p);
}
function getEntry(slug) {
  return loadRegistry().extensions.find((e) => e.slug === slug) || null;
}
function updateEntry(slug, patch) {
  const reg = loadRegistry();
  const e = reg.extensions.find((x) => x.slug === slug);
  if (!e) return null;
  Object.assign(e, patch);
  saveRegistry(reg);
  return e;
}

// ---------- disk ----------
function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

function writeFilesTo(dir, files) {
  for (const [rel, data] of files) {
    const full = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
  }
}

/** Replace the contents of `dest` with `files`, keeping the folder path (Chrome's ID depends on it). */
function replaceFolder(dest, files) {
  const p = paths();
  const staging = path.join(p.tmp, `stage-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
  writeFilesTo(staging, files);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(staging, dest);
    return;
  }
  const old = path.join(p.tmp, `old-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
  try {
    fs.renameSync(dest, old);
    fs.renameSync(staging, dest);
    rmrf(old);
  } catch (e) {
    // Windows can refuse to rename a folder that's in use; fall back to emptying it in place.
    if (!fs.existsSync(dest) && fs.existsSync(old)) fs.renameSync(old, dest);
    for (const ent of fs.readdirSync(dest)) rmrf(path.join(dest, ent));
    writeFilesTo(dest, files);
    rmrf(staging);
  }
}

/** The extension's files as the author wrote them (our hook removed, original manifest restored). */
function readCleanSource(slug) {
  const e = getEntry(slug);
  if (!e) throw new Error(`No extension "${slug}". Use list_extensions to see slugs.`);
  const files = filesFromFolder(e.dir);
  for (const k of [...files.keys()]) {
    const base = k.split('/').pop();
    if (INJECTED.has(base)) files.delete(k);
  }
  const orig = path.join(paths().originals, slug, 'manifest.json');
  if (fs.existsSync(orig)) files.set('manifest.json', fs.readFileSync(orig));
  return { entry: e, files };
}

// ---------- install ----------
/**
 * Install or update an extension on disk.
 * opts: { zip (Buffer) | zipPath | folderPath | files, target?, merge?, deletePaths?, source? }
 * Returns { entry, isNew, manifestChanged, warnings }
 */
function install(opts) {
  ensureDirs();
  const p = paths();
  let files;
  let target = opts.target ? String(opts.target) : null;
  const sources = ['zip', 'zipPath', 'folderPath', 'files'].filter((k) => opts[k] != null);
  if (sources.length !== 1) throw new Error('Provide exactly one of: files, zip_path, folder_path (or a zip upload).');

  if (opts.zip) files = filesFromZip(opts.zip);
  else if (opts.zipPath) files = filesFromZip(fs.readFileSync(opts.zipPath));
  else if (opts.folderPath) files = filesFromFolder(opts.folderPath);
  else files = filesFromList(opts.files);

  const reg = loadRegistry();

  if (opts.merge) {
    if (!target) throw new Error('"merge" needs "target" (the slug of the extension to patch).');
    const base = readCleanSource(target).files;
    for (const d of opts.deletePaths || []) base.delete(safeRel(d));
    for (const [k, v] of files) base.set(k, v);
    files = base;
  } else {
    files = normalizeRoot(files);
  }

  let total = 0;
  for (const v of files.values()) total += v.length;
  if (total > MAX_TOTAL_BYTES) throw new Error('Extension is larger than 200 MB.');

  const manifestBuf = files.get('manifest.json');
  if (!manifestBuf) throw new Error('No manifest.json at the extension root.');
  const manifest = unwrapPrepared(parseJsonLenient(manifestBuf.toString('utf8'), 'manifest.json'), files);
  const warnings = [];
  if (!manifest.name) throw new Error('manifest.json is missing "name".');
  if (!manifest.version) throw new Error('manifest.json is missing "version".');
  if (!manifest.manifest_version) throw new Error('manifest.json is missing "manifest_version" (use 3).');
  if (manifest.manifest_version === 2) warnings.push('Manifest V2 extensions no longer run in current Chrome. Use "manifest_version": 3.');
  for (const k of files.keys()) {
    if (!k.includes('/') && k.startsWith('_')) warnings.push(`Chrome refuses root files starting with "_" (${k}).`);
    else if (k.startsWith('_') && !k.startsWith('_locales/') && !k.startsWith('_metadata/')) {
      const top = k.split('/')[0];
      warnings.push(`Chrome refuses root folders starting with "_" (${top}).`);
      break;
    }
  }
  const name = String(resolveMessage(manifest.name, manifest, files));

  // Which registry entry does this belong to?
  let entry = null;
  if (target) {
    entry = reg.extensions.find((e) => e.slug === target);
    if (!entry) throw new Error(`No extension with slug "${target}". Omit "target" to install as new.`);
  } else {
    entry = reg.extensions.find((e) => e.name === name) || null;
  }
  const isNew = !entry;
  let slug;
  if (entry) slug = entry.slug;
  else {
    const baseSlug = slugify(name);
    slug = baseSlug;
    for (let i = 2; reg.extensions.some((e) => e.slug === slug); i++) slug = `${baseSlug}-${i}`;
  }
  const dir = path.join(p.extensions, slug);

  // Original manifest (for change detection + clean source export)
  const origDir = path.join(p.originals, slug);
  const origPath = path.join(origDir, 'manifest.json');
  let manifestChanged = true;
  if (!isNew && fs.existsSync(origPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(origPath, 'utf8'));
      manifestChanged = JSON.stringify(prev) !== JSON.stringify(manifest);
    } catch {}
  }

  const inject = opts.inject !== false;
  const { manifest: finalManifest, hooked } = inject ? injectHook(manifest, files) : { manifest, hooked: false };
  files.set('manifest.json', Buffer.from(JSON.stringify(finalManifest, null, 2)));

  replaceFolder(dir, files);
  fs.mkdirSync(origDir, { recursive: true });
  fs.writeFileSync(origPath, JSON.stringify(manifest, null, 2));

  const now = new Date().toISOString();
  const computedId = manifest.key ? chromeIdFromKey(manifest.key) : chromeIdFromPath(dir);
  const fresh = loadRegistry();
  let e = fresh.extensions.find((x) => x.slug === slug);
  if (!e) {
    e = { slug, createdAt: now };
    fresh.extensions.push(e);
  }
  Object.assign(e, {
    name,
    version: String(manifest.version),
    description: String(resolveMessage(manifest.description || '', manifest, files)).slice(0, 300),
    dir,
    computedId,
    chromeId: e.chromeId && e.computedId === computedId ? e.chromeId : null,
    hooked,
    updatedAt: now,
    source: opts.source || 'api',
    fileCount: files.size,
  });
  saveRegistry(fresh);
  return { entry: e, isNew, manifestChanged, warnings };
}

function removeEntry(slug, { deleteFiles = true } = {}) {
  const reg = loadRegistry();
  const e = reg.extensions.find((x) => x.slug === slug);
  if (!e) throw new Error(`No extension "${slug}".`);
  reg.extensions = reg.extensions.filter((x) => x.slug !== slug);
  saveRegistry(reg);
  if (deleteFiles) {
    rmrf(e.dir);
    rmrf(path.join(paths().originals, slug));
  }
  return e;
}

module.exports = {
  install, readCleanSource, removeEntry, loadRegistry, saveRegistry, getEntry, updateEntry,
  chromeIdFromPath, chromeIdFromKey, slugify, parseJsonLenient, normalizeRoot, injectHook,
  filesFromZip, filesFromFolder, filesFromList, writeFilesTo, HOOK_FILE, SW_WRAPPER,
};
