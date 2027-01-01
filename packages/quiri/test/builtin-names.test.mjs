// builtin-names.ts lists the ui, space and bayes names apart from their tables (so the compiler core does not load
// the tables): they must stay the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as names from '../lib/builtin-names.js';
import { UI_BUILTINS } from '../lib/ui.js';
import { SPACE_BUILTINS } from '../lib/space.js';
import { BAYES_BUILTINS } from '../lib/bayes.js';
import { CEBRA_BUILTINS } from '../lib/cebra.js';

test('builtin-names.ts matches the ui, space and bayes tables', () => {
  assert.deepEqual(
    names.UI_NAMES,
    UI_BUILTINS.map(b => b[0].slice(3))
  );
  assert.deepEqual(
    names.SPACE_NAMES,
    SPACE_BUILTINS.map(b => b[0])
  );
  assert.deepEqual(names.BAYES_NAMES, [...BAYES_BUILTINS.map(b => b[0]), 'flip']);
  assert.deepEqual(
    names.CEBRA_NAMES,
    CEBRA_BUILTINS.map(b => b[0].slice(6))
  );
});
