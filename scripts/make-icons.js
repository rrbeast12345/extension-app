#!/usr/bin/env node
'use strict';
// Packs PNG renders of the app icon (icon-<size>.png in a folder) into assets/icon.ico (Windows)
// and assets/AppIcon.icns (macOS). Usage: node scripts/make-icons.js <folder-with-pngs>
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: make-icons.js <png-folder>'); process.exit(1); }
const png = (s) => fs.readFileSync(path.join(dir, `icon-${s}.png`));
const out = path.join(__dirname, '..', 'assets');
fs.mkdirSync(out, { recursive: true });

// ICO with PNG-compressed entries (supported since Windows Vista).
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const images = icoSizes.map(png);
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
const entries = [];
let offset = 6 + 16 * images.length;
icoSizes.forEach((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s >= 256 ? 0 : s, 0);
  e.writeUInt8(s >= 256 ? 0 : s, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(images[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += images[i].length;
  entries.push(e);
});
fs.writeFileSync(path.join(out, 'icon.ico'), Buffer.concat([header, ...entries, ...images]));

// ICNS with PNG entries.
const icns = [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic08', 256], ['ic13', 256], ['ic09', 512], ['ic14', 512], ['ic10', 1024]];
const chunks = icns.map(([type, s]) => {
  const data = png(s);
  const h = Buffer.alloc(8);
  h.write(type, 0, 'ascii');
  h.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([h, data]);
});
const body = Buffer.concat(chunks);
const ih = Buffer.alloc(8);
ih.write('icns', 0, 'ascii');
ih.writeUInt32BE(body.length + 8, 4);
fs.writeFileSync(path.join(out, 'AppIcon.icns'), Buffer.concat([ih, body]));
fs.copyFileSync(path.join(dir, 'icon-1024.png'), path.join(out, 'icon-1024.png'));
console.log('wrote assets/icon.ico, assets/AppIcon.icns, assets/icon-1024.png');
