#!/usr/bin/env node
'use strict';
const path = require('path');
const fs = require('fs');
const { loadConfig, APP_NAME, APP_VERSION } = require('./config');

const HELP = `${APP_NAME} ${APP_VERSION}

Usage:
  extension-uploader                 Start the app and open it in your browser
  extension-uploader --no-open       Start without opening the browser
  extension-uploader mcp             Run as an MCP server (for Claude Desktop / Claude Code)
  extension-uploader install <zip-or-folder> [--target <slug>]
  extension-uploader list
`;

async function isRunning(cfg) {
  try {
    const r = await fetch(`http://127.0.0.1:${cfg.port}/api/ping`);
    const j = await r.json();
    return j.app === 'claude-extension-uploader';
  } catch {
    return false;
  }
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
  const platform = require('./platform');
  const url = `http://127.0.0.1:${cfg.port}/`;
  if (await isRunning(cfg)) {
    console.log(`${APP_NAME} is already running at ${url}`);
    if (!args.includes('--no-open')) await platform.openUrl(url);
    return;
  }
  const { App } = require('./server');
  const app = new App(cfg, { log: (m) => console.log(m) });
  try {
    await app.start();
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.error(`Port ${cfg.port} is used by another program. Set "port" in ${require('./config').paths().config} to a free port.`);
      process.exit(1);
    }
    throw e;
  }
  console.log(`\n  ${APP_NAME} is running. Keep this window open.\n  Open ${url} if your browser didn't open.\n`);
  if (!args.includes('--no-open')) platform.openUrl(url);
  const shutdown = () => app.stop().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e && e.message ? e.message : e);
  process.exit(1);
});
