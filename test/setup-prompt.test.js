'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { render, out } = require('../scripts/gen-templates');
const { setupPrompt, REPO_PLACEHOLDER } = require('../src/setup-prompt');
const TEMPLATE_FILES = require('../src/template-files');

test('src/template-files.js matches templates/extensions-repo (run: node scripts/gen-templates.js)', () => {
  assert.strictEqual(fs.readFileSync(out, 'utf8'), render());
});

test('setup message carries every template file and the repo placeholder', () => {
  const p = setupPrompt();
  for (const f of TEMPLATE_FILES) {
    assert.ok(p.includes(`===== FILE: ${f.path} =====\n${f.content}`), f.path);
  }
  assert.ok(TEMPLATE_FILES.some((f) => f.path === 'README.md' && f.content.includes(REPO_PLACEHOLDER)));
  assert.ok(TEMPLATE_FILES.some((f) => f.path === 'uploader-test/manifest.json'));
});

test('setup message never tells Claude to open the Extensions page for the user', () => {
  assert.doesNotMatch(setupPrompt(), /Chrome's Extensions page\s+will open/);
});

test('UI embeds the setup message safely', () => {
  const { renderUi } = require('../src/ui');
  const html = renderUi({ token: 't', port: 1, platform: 'darwin', mcp: { command: 'x', args: [] }, version: '0' });
  assert.ok(html.includes('id="copySetup"'));
  const boot = html.match(/const BOOT = (.*);\n/)[1];
  assert.strictEqual(JSON.parse(boot).setupPrompt, setupPrompt());
  assert.ok(!boot.includes('</script'));
});
