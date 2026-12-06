import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { THEME_CSS, themeCss } from '../tools/companion-theme.mjs';

test('companion theme.css matches the app tokens', async () => {
  const onDisk = (await readFile(THEME_CSS, 'utf8')).replace(/\r\n/g, '\n');
  assert.equal(onDisk, themeCss(), 'Run `node tools/companion-theme.mjs` after changing src/ui/tokens.ts');
});
