#!/usr/bin/env node
'use strict';
const path = require('path');
const fs = require('fs');
const { loadConfig, saveConfig, APP_NAME, APP_VERSION } = require('./config');

const HELP = `${APP_NAME} ${APP_VERSION}

Usage:
  extension-uploader                 Start the app and open it in your browser
  extension-uploader --no-open       Start without opening the browser
  extension-uploader --background    Run in the background (what the login item uses)
  extension-uploader mcp             Run as an MCP server (for Claude Desktop / Claude Code)
  extension-uploader install <zip-or-folder> [--target <slug>]
  extension-uploader list
`;

/**
 * Keep a log in ~/ClaudeExtensions/.uploader/app.log. The packaged apps have no console window,
 * so this is the only record when something goes wrong at login.
 */
function setUpLogFile() {
  const { paths } = require('./config');
  const file = path.join(paths().state, 'app.log');
  try {
    if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.old');
  } catch {}
  const toTerminal = !!(process.stdout && process.stdout.isTTY);
  const write = (orig) => (...a) => {
    const line = a.map((x) => (typeof x === 'string' ? x : x && x.stack ? x.stack : JSON.stringify(x))).join(' ');
    try { fs.appendFileSync(file, line + '\n'); } catch {}
    if (toTerminal) orig(...a);
  };
  console.log = write(console.log.bind(console));
  console.error = write(console.error.bind(console));
  process.on('uncaughtException', (e) => { console.error('Uncaught:', e); process.exit(1); });
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('-') ? args[0] : 'app';
  if (args.includes('--help') || args.includes('-h') || cmd === 'help') {
    process.stdout.write(HELP);
    return;
  }
  const cfg = loadConfig();

  if (cmd === 'mcp') {
    return require('./mcp').runMcp(cfg);
  }

  if (cmd === 'install' || cmd === 'list') {
    const { ensureServer, runTool, Client } = require('./mcp');
    const local = await ensureServer(cfg);
    const client = new Client(cfg);
    let text;
    if (cmd === 'list') text = await runTool(client, 'list_extensions', {});
    else {
      const src = args[1];
      if (!src) throw new Error('Usage: install <zip-or-folder> [--target <slug>]');
      const abs = path.resolve(src);
      const ti = args.indexOf('--target');
      const toolArgs = fs.statSync(abs).isDirectory() ? { folder_path: abs } : { zip_path: abs };
      if (ti > 0) toolArgs.target = args[ti + 1];
      if (local) await new Promise((r) => setTimeout(r, 1500)); // give the Chrome bridge a moment to connect
      text = await runTool(client, 'install_extension', toolArgs);
    }
    process.stdout.write(text + '\n');
    if (local) await local.stop();
    process.exit(0);
  }

  // Default: the app with its web UI.
  setUpLogFile();
  console.log(`--- ${new Date().toISOString()} ${APP_NAME} ${APP_VERSION} starting (${args.join(' ') || 'app'})`);
  const platform = require('./platform');
  const lifecycle = require('./lifecycle');
  const autostart = require('./autostart');
  const url = `http://127.0.0.1:${cfg.port}/`;
  const background = args.includes('--background');
  const openBrowser = !background && !args.includes('--no-open');

  // Keep a fixed copy of this app so Claude's settings keep working after updates.
  try {
    if (lifecycle.installStableCopy() && lifecycle.refreshClaudeDesktopEntry(platform.selfCommand('mcp'))) {
      console.log('Updated Claude Desktop to use this version. Restart Claude Desktop to apply.');
    }
  } catch (e) {
    console.log(`(Couldn't set up the fixed app copy: ${e.message})`);
  }

  let t = await lifecycle.takeOverIfOlder(cfg);
  if (t.action === 'keep') {
    console.log(`${APP_NAME} ${t.version} is already running at ${url}`);
    if (openBrowser) await platform.openUrl(url);
    return;
  }
  if (t.action === 'older_cannot_stop') {
    console.log(`\n  An older version (${t.version}) of ${APP_NAME} is already running.` +
      `\n  It was probably started in the background by Claude Desktop or Claude Code.` +
      `\n  Quit Claude Desktop (and close any other Extension Uploader window).` +
      `\n  This version starts automatically as soon as the old one stops.\n`);
    while ((await lifecycle.probe(cfg)).running) await new Promise((r) => setTimeout(r, 1000));
    console.log('Old version stopped. Starting…');
  }

  // Start at login. On by default; it can be turned off in the app.
  if (cfg.autostart === undefined) {
    cfg.autostart = true;
    saveConfig(cfg);
  }
  if (cfg.autostart) {
    try {
      autostart.enable(); // also refreshes the entry so it points at the current copy
    } catch (e) {
      console.log(`(Couldn't turn on start at login: ${e.message})`);
    }
    if (!background) {
      // Hand over to the background copy so this window doesn't need to stay open.
      try { autostart.startBackground(); } catch {}
      for (let i = 0; i < 50; i++) {
        if ((await lifecycle.probe(cfg)).running) {
          console.log(`\n  ${APP_NAME} is running in the background and starts automatically when you log in.` +
            `\n  You can close this window. Open ${url} any time (or open the app again).\n`);
          if (openBrowser) await platform.openUrl(url);
          process.exit(0);
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      console.log("(The background copy didn't start, so the app runs in this window instead.)");
    }
  }

  const { App } = require('./server');
  const app = new App(cfg, { log: (m) => console.log(m), onShutdown: () => process.exit(0) });
  try {
    await app.start();
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.error(`Port ${cfg.port} is used by another program. Set "port" in ${require('./config').paths().config} to a free port.`);
      process.exit(1);
    }
    throw e;
  }
  if (!background) console.log(`\n  ${APP_NAME} is running. Keep this window open.\n  Open ${url} if your browser didn't open.\n`);
  if (openBrowser) platform.openUrl(url);
  const shutdown = () => app.stop().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e && e.message ? e.message : e);
  process.exit(1);
});
