import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('the version on the screen and the saved copy of the app go together', () => {
  const shown = read('js/app.js').match(/const VERSION = '0\.(\d+)'/)?.[1], saved = read('sw.js').match(/const V = 'deepseek-tsuzuki-(\d+)'/)?.[1];
  assert.ok(shown); assert.equal(shown, saved);
});
