'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const APP_NAME = 'Claude Extension Uploader';
const APP_VERSION = '1.0.0';
const DEFAULT_PORT = 47615;

// Bridge extension has a fixed key so its Chrome ID is the same on every machine.
const BRIDGE_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0kbeyzv/IBuSCwbcUEQCJJE6BQdpBEg5wzEiRWJWwJE4tmC0ggaauJ/4nIJJ6CWXFgoN5laQxCPt5u4Xb8D/ZBIWexfEY2SRtC7+ey7B3HEpfFvjhTI6Q419ifKTL/BTuX2LLWLuIY7JyzSO3C5MaD1+l+V/IS2vd5T7cgZjVM2/Z0ZZI66AN4JUbj7QYjFbjDnlfnAGGEVo5jumeXncmIU7/1BCxWZvT0nVjOMB2tPH8M1iMI4gk4rAjogxXAmOPNLUEQfFrHS6waG8gftbTX1v7N1bOyvS2g8mQY5ZnZ7SfdTNAFr3k3LnP7qWH7gT2E0oOdAbphW+onaclT9SdQIDAQAB';
const BRIDGE_ID = 'icmkgjhgljmiajlmkhginkpfjkefgjpc';

function homeDir() {
  return process.env.EXT_UPLOADER_HOME || path.join(os.homedir(), 'ClaudeExtensions');
}

function paths() {
  const home = homeDir();
  return {
    home,
    extensions: path.join(home, 'extensions'),
    bridge: path.join(home, 'bridge'),
    state: path.join(home, '.uploader'),
    config: path.join(home, '.uploader', 'config.json'),
    registry: path.join(home, '.uploader', 'registry.json'),
    originals: path.join(home, '.uploader', 'originals'),
    tmp: path.join(home, '.uploader', 'tmp'),
  };
}

function ensureDirs() {
  const p = paths();
  for (const d of [p.home, p.extensions, p.bridge, p.state, p.originals, p.tmp]) {
    fs.mkdirSync(d, { recursive: true });
  }
  return p;
}

function defaultDownloadsDir() {
  return path.join(os.homedir(), 'Downloads');
}

function loadConfig() {
  const p = ensureDirs();
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(p.config, 'utf8'));
  } catch {}
  let changed = false;
  if (!cfg.token) { cfg.token = crypto.randomBytes(24).toString('hex'); changed = true; }
  if (!cfg.port) { cfg.port = Number(process.env.EXT_UPLOADER_PORT) || DEFAULT_PORT; changed = true; }
  if (cfg.watchDownloads === undefined) { cfg.watchDownloads = true; changed = true; }
  if (!cfg.downloadsDir) { cfg.downloadsDir = defaultDownloadsDir(); changed = true; }
  if (process.env.EXT_UPLOADER_PORT) cfg.port = Number(process.env.EXT_UPLOADER_PORT);
  if (changed) saveConfig(cfg);
  return cfg;
}

function saveConfig(cfg) {
  const p = ensureDirs();
  fs.writeFileSync(p.config, JSON.stringify(cfg, null, 2));
}

module.exports = {
  APP_NAME, APP_VERSION, DEFAULT_PORT, BRIDGE_KEY, BRIDGE_ID,
  paths, ensureDirs, loadConfig, saveConfig, homeDir,
};
