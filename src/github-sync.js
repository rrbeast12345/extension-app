'use strict';
// GitHub sync: lets cloud chats (e.g. Claude Code on the web) install extensions on this computer.
// A cloud session commits an extension to <name>/ at the repo root, or <folder>/<name>/ when a folder is set,
// (or a <name>.zip there) on any branch of a repo
// and pushes. This app polls the repo with a read-only token and installs/updates whatever changed.
const fs = require('fs');
const path = require('path');
const { paths } = require('./config');

const POLL_MS = 20000;

function statePath() {
  return path.join(paths().state, 'github-sync.json');
}

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    return { repo: s.repo || null, branches: s.branches || {}, seen: s.seen || {}, slugs: s.slugs || {} };
  } catch {
    return { repo: null, branches: {}, seen: {}, slugs: {} };
  }
}

function saveState(s) {
  fs.writeFileSync(statePath(), JSON.stringify(s, null, 2));
}

/** '' means the repo root (each top-level folder is an extension). */
function normalizeFolder(folder) {
  const f = String(folder == null ? '' : folder).trim().replace(/\\/g, '/').replace(/^[./]+|\/+$/g, '');
  return f;
}

function normalizeRepo(repo) {
  const r = String(repo || '').trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  return /^[\w.-]+\/[\w.-]+$/.test(r) ? r : null;
}

class GithubSync {
  constructor(app) {
    this.app = app;
    this.timer = null;
    this.busy = false;
    this.status = { lastCheck: null, lastError: null, lastInstall: null, note: null };
  }

  get settings() {
    return this.app.cfg.github || {};
  }

  configure() {
    clearInterval(this.timer);
    this.timer = null;
    const s = this.settings;
    if (!s.enabled || !s.repo || !s.token) return;
    this.timer = setInterval(() => this.poll().catch(() => {}), s.pollMs || POLL_MS);
    if (this.timer.unref) this.timer.unref();
    setTimeout(() => this.poll().catch(() => {}), 500);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  publicStatus() {
    const s = this.settings;
    return {
      enabled: !!s.enabled,
      repo: s.repo || '',
      folder: normalizeFolder(s.folder),
      hasToken: !!s.token,
      ...this.status,
    };
  }

  async api(p, { raw = false } = {}) {
    const s = this.settings;
    const base = s.apiBase || 'https://api.github.com';
    const res = await fetch(base + p, {
      headers: {
        Authorization: `Bearer ${s.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'claude-extension-uploader',
      },
    });
    if (res.status === 401) throw new Error('GitHub rejected the token (expired or wrong). Paste a new one.');
    if (res.status === 404) throw new Error(`Repo ${s.repo} not found, or the token can't read it.`);
    if (res.status === 403 || res.status === 429) {
      throw new Error(`GitHub refused the request (${res.status}): rate limit or missing "Contents: read" permission.`);
    }
    if (!res.ok) throw new Error(`GitHub error ${res.status} for ${p}`);
    return raw ? res : res.json();
  }

  async poll({ force = false } = {}) {
    const s = this.settings;
    if (this.busy || !s.repo || !s.token) return { installed: 0 };
    this.busy = true;
    let installed = 0;
    try {
      const repo = normalizeRepo(s.repo);
      if (!repo) throw new Error(`"${s.repo}" isn't a repo. Use the form owner/name.`);
      const folder = normalizeFolder(s.folder);
      let state = loadState();
      if (state.repo !== `${repo}:${folder}`) state = { repo: `${repo}:${folder}`, branches: {}, seen: {}, slugs: {} };

      const branches = [];
      for (let page = 1; page <= 10; page++) {
        const list = await this.api(`/repos/${repo}/branches?per_page=100&page=${page}`);
        branches.push(...list);
        if (list.length < 100) break;
      }
      const changed = branches.filter((b) => force || state.branches[b.name] !== b.commit.sha);
      let note = changed.length ? null : this.status.note;

      // Only content we've never seen counts as new. (A fresh branch made from main may carry an
      // older copy of an extension; that must not downgrade the installed one.)
      const isSeen = (it) => (state.seen[it.path] || []).includes(it.sha);
      const markSeen = (p, sha) => {
        const list = state.seen[p] || (state.seen[p] = []);
        if (!list.includes(sha)) list.push(sha);
        if (list.length > 300) list.splice(0, list.length - 300);
      };
      // Candidate per extension path; newest commit wins across branches.
      const candidates = new Map();
      const alsoSeen = [];
      for (const b of changed) {
        const sha = b.commit.sha;
        const tree = await this.api(`/repos/${repo}/git/trees/${sha}?recursive=1`);
        const entries = tree.tree || [];
        // If the configured folder doesn't exist on this branch, fall back to top-level folders.
        let prefix = folder ? folder + '/' : '';
        if (folder && !entries.some((e) => e.type === 'tree' && e.path === folder)) {
          prefix = '';
          note = `There's no "${folder}/" folder in ${repo}, so top-level folders are used. Clear "Folder in repo" to hide this.`;
        }
        const blobs = new Map(entries.filter((e) => e.type === 'blob').map((e) => [e.path, e]));
        const items = [];
        for (const e of entries) {
          if (!e.path.startsWith(prefix)) continue;
          const rest = e.path.slice(prefix.length);
          if (!rest || rest.includes('/')) continue;
          if (e.type === 'tree' && blobs.has(`${e.path}/manifest.json`)) items.push({ path: e.path, sha: e.sha, kind: 'dir' });
          else if (e.type === 'blob' && /\.zip$/i.test(rest)) items.push({ path: e.path, sha: e.sha, kind: 'zip' });
        }
        const fresh = items.filter((it) => !isSeen(it));
        if (fresh.length) {
          const commit = await this.api(`/repos/${repo}/commits/${sha}`);
          const date = Date.parse((commit.commit && commit.commit.committer && commit.commit.committer.date) || 0) || 0;
          for (const it of fresh) {
            const prev = candidates.get(it.path);
            if (!prev || date > prev.date) {
              if (prev) alsoSeen.push(prev);
              candidates.set(it.path, { ...it, date, branch: b.name, entries });
            } else alsoSeen.push(it);
          }
        }
        state.branches[b.name] = sha;
      }

      for (const it of alsoSeen) markSeen(it.path, it.sha);
      for (const it of [...candidates.values()].sort((a, b) => a.date - b.date)) {
        const label = `${it.path} (branch ${it.branch})`;
        try {
          const opts = { source: 'github' };
          if (it.kind === 'zip') {
            const blob = await this.api(`/repos/${repo}/git/blobs/${it.sha}`);
            opts.zip = Buffer.from(blob.content, 'base64');
          } else {
            const files = it.entries.filter((e) => e.type === 'blob' && e.path.startsWith(it.path + '/'));
            if (files.length > 500) throw new Error('more than 500 files');
            const list = [];
            for (let i = 0; i < files.length; i += 6) {
              const chunk = await Promise.all(files.slice(i, i + 6).map(async (f) => {
                const blob = await this.api(`/repos/${repo}/git/blobs/${f.sha}`);
                return { path: f.path.slice(it.path.length + 1), content: blob.content.replace(/\n/g, ''), encoding: 'base64' };
              }));
              list.push(...chunk);
            }
            opts.files = list;
          }
          const slug = state.slugs[it.path];
          if (slug && require('./installer').getEntry(slug)) opts.target = slug;
          this.app.log('info', `New version of ${label} on GitHub. Installing…`);
          const r = await this.app.install(opts);
          state.slugs[it.path] = r.slug;
          markSeen(it.path, it.sha);
          installed++;
          this.status.lastInstall = { path: it.path, branch: it.branch, slug: r.slug, status: r.status, time: new Date().toISOString() };
        } catch (e) {
          markSeen(it.path, it.sha); // don't retry a broken version forever; a new push retries
          this.app.log('error', `Couldn't install ${label} from GitHub: ${e.message}`);
        }
        saveState(state);
      }
      saveState(state);
      if (note && note !== this.status.note) this.app.log('warn', note);
      this.status.note = note;
      if (this.status.lastError) this.app.log('info', 'GitHub sync is working again.');
      this.status.lastError = null;
    } catch (e) {
      if (this.status.lastError !== e.message) this.app.log('error', `GitHub sync: ${e.message}`);
      this.status.lastError = e.message;
    } finally {
      this.status.lastCheck = new Date().toISOString();
      this.busy = false;
    }
    return { installed };
  }
}

module.exports = { GithubSync, normalizeRepo, normalizeFolder };
