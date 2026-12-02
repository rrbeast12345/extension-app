const test = require('node:test');
const assert = require('node:assert');
const { APP_VERSION } = require('../src/config');
const pkg = require('../package.json');

// The built app reports APP_VERSION; the release and the Windows .exe use package.json.
// If they differ, a new download can look "not newer" and leave the old app running.
test('APP_VERSION matches package.json version', () => {
  assert.strictEqual(APP_VERSION, pkg.version);
});
