'use strict';
// MCP server over stdio (newline-delimited JSON-RPC 2.0) so Claude Desktop / Claude Code can drive the app.
// It talks to the running app over HTTP; if the app isn't running, it starts it in this process.
const readline = require('readline');
const { APP_VERSION } = require('./config');

const INSTRUCTIONS = `Installs Chrome extensions you write straight into the user's own Chrome profile.
Workflow: write the extension (Manifest V3), call install_extension with all of its files. The first time an extension is
installed the user must do a one-time "Load unpacked" in Chrome (the tool copies the path for them; it doesn't open the page);
after that, calling install_extension again with the same manifest "name" (or target=<slug>) updates it and reloads it
in Chrome instantly. Use list_extensions to see slugs and whether each one is loaded, and get_extension_source to read
the current code before editing an existing extension.`;

const TOOLS = [
  {
    name: 'install_extension',
    description:
      'Install a new Chrome extension, or update an existing one, in the user\'s Chrome profile. Provide exactly one source: ' +
      '"files" (preferred: the full set of files you wrote), "zip_path", or "folder_path". An extension whose manifest "name" ' +
      'matches an existing one is updated in place and reloaded in Chrome; pass "target" to update a specific extension even ' +
      'if you renamed it. With merge=true only the given files are changed (others are kept).',
    inputSchema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          description: 'Extension files. Must include manifest.json (at the root).',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: 'Relative path, e.g. "manifest.json" or "icons/icon128.png"' },
              content: { type: 'string', description: 'File contents (text, or base64 when encoding is "base64")' },
              encoding: { type: 'string', enum: ['utf8', 'base64'], default: 'utf8' },
            },
            required: ['path', 'content'],
          },
        },
        zip_path: { type: 'string', description: 'Absolute path to a .zip of the extension on this computer.' },
        folder_path: { type: 'string', description: 'Absolute path to a folder containing the extension on this computer.' },
        target: { type: 'string', description: 'Slug of an existing extension to update (see list_extensions). Optional.' },
        merge: { type: 'boolean', description: 'Only with target: patch the listed files into the existing extension instead of replacing all files.' },
        delete_paths: { type: 'array', items: { type: 'string' }, description: 'With merge: files to delete.' },
      },
    },
  },
  {
    name: 'list_extensions',
    description: 'List extensions managed by the uploader, with slug, version, folder and whether each is loaded in Chrome. Also reports whether Chrome is connected.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_extension_source',
    description: 'Return the current source files of a managed extension (as you or the user last uploaded it). Use before editing an existing extension.',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' } }, required: ['slug'] },
  },
  {
    name: 'reload_extension',
    description: 'Reload a managed extension in Chrome without changing its files.',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' } }, required: ['slug'] },
  },
  {
    name: 'open_chrome_extensions_page',
    description: 'Open chrome://extensions in the user\'s Chrome (useful to see errors or do the one-time "Load unpacked").',
    inputSchema: { type: 'object', properties: {} },
  },
];

class Client {
  constructor(cfg) {
    this.base = `http://127.0.0.1:${cfg.port}`;
    this.token = cfg.token;
  }
  async call(method, path, body) {
    const res = await fetch(this.base + path, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    return j;
  }
}

async function ensureServer(cfg) {
  // Use the running app unless it's an older version we can replace.
  const t = await require('./lifecycle').takeOverIfOlder(cfg);
  if (t.action === 'keep' || t.action === 'older_cannot_stop') return null;
  const { App } = require('./server');
  const app = new App(cfg, { log: (m) => process.stderr.write(m + '\n') });
  await app.start();
  return app;
}

async function runTool(client, name, args) {
  args = args || {};
  switch (name) {
    case 'install_extension': {
      const r = await client.call('POST', '/api/install', { ...args, source: 'claude' });
      const lines = [r.message];
      for (const w of r.warnings || []) lines.push(`Warning: ${w}`);
      lines.push('', JSON.stringify({ slug: r.slug, status: r.status, version: r.version, path: r.path }, null, 2));
      return lines.join('\n');
    }
    case 'list_extensions': {
      const s = await client.call('GET', '/api/status');
      const head = s.bridge.connected
        ? 'Chrome is connected.'
        : 'Chrome is NOT connected (Chrome closed, or the "Claude Extension Bridge" extension isn\'t loaded). Installs are saved to disk but can\'t be reloaded until it reconnects.';
      return head + '\n' + JSON.stringify(s.extensions.map(({ description, ...e }) => e), null, 2);
    }
    case 'get_extension_source': {
      const s = await client.call('GET', `/api/source?slug=${encodeURIComponent(args.slug || '')}`);
      return JSON.stringify(s, null, 2);
    }
    case 'reload_extension': {
      const r = await client.call('POST', '/api/reload', { slug: args.slug });
      return `Reloaded (${r.method}). Chrome reports version ${r.info && r.info.version}.`;
    }
    case 'open_chrome_extensions_page': {
      await client.call('POST', '/api/open-chrome-extensions', {});
      return 'Opened chrome://extensions.';
    }
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

async function runMcp(cfg) {
  // Never write anything but protocol messages to stdout.
  console.log = (...a) => process.stderr.write(a.join(' ') + '\n');
  let client = null;
  let starting = null;
  const getClient = async () => {
    if (client) {
      // The UI app may have been closed since; restart in-process if needed.
      await ensureServer(cfg);
      return client;
    }
    if (!starting) starting = ensureServer(cfg).then(() => (client = new Client(cfg)));
    return starting;
  };

  let inFlight = 0;
  let closed = false;
  const write = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
  const maybeExit = () => { if (closed && inFlight === 0) process.exit(0); };
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    const { id, method, params } = msg;
    const reply = (result) => id !== undefined && write({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => id !== undefined && write({ jsonrpc: '2.0', id, error: { code, message } });
    try {
      switch (method) {
        case 'initialize':
          getClient().catch((e) => process.stderr.write(`Couldn't start app: ${e.message}\n`));
          return reply({
            protocolVersion: (params && params.protocolVersion) || '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'chrome-extension-uploader', version: APP_VERSION },
            instructions: INSTRUCTIONS,
          });
        case 'ping':
          return reply({});
        case 'tools/list':
          return reply({ tools: TOOLS });
        case 'tools/call': {
          inFlight++;
          try {
            const c = await getClient();
            const text = await runTool(c, params.name, params.arguments);
            return reply({ content: [{ type: 'text', text }] });
          } catch (e) {
            return reply({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
          } finally {
            inFlight--;
            setImmediate(maybeExit);
          }
        }
        default:
          if (method && method.startsWith('notifications/')) return;
          return fail(-32601, `Method not found: ${method}`);
      }
    } catch (e) {
      return fail(-32603, e.message);
    }
  });
  rl.on('close', () => { closed = true; maybeExit(); });
}

module.exports = { runMcp, TOOLS, runTool, Client, ensureServer };
