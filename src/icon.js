'use strict';
// The app icon (same artwork as the design canvas). PNGs for the bridge extension live in icon-png.js.
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">` +
  `<rect x="100" y="100" width="824" height="824" rx="186" fill="#C96442"/>` +
  `<g fill="#FFFFFF"><rect x="318" y="346" width="360" height="360" rx="40"/>` +
  `<circle cx="498" cy="316" r="62"/><circle cx="708" cy="526" r="62"/></g>` +
  `<g fill="none" stroke="#C96442" stroke-width="54" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M498 616 V 436"/><path d="M424 510 L498 436 L572 510"/></g></svg>`;

// Small sizes: crop the transparent margin so the tile fills the space.
const ICON_SVG_TIGHT = ICON_SVG.replace('viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"');

const iconDataUri = (svg = ICON_SVG) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');

module.exports = { ICON_SVG, ICON_SVG_TIGHT, iconDataUri };
