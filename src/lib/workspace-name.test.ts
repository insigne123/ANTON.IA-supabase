import assert from 'node:assert/strict';
import test from 'node:test';

import { workspaceName } from './workspace-name';

test('the workspace a sign-up created says it is personal, and a company\'s keeps its name', () => {
  assert.equal(workspaceName({ name: 'Ana Soto\'s Organization', memberCount: 1 }), 'Espacio personal');
  assert.equal(workspaceName({ name: 'ana.soto’s Organization ', memberCount: 1 }), 'Espacio personal');
  assert.equal(workspaceName({ name: 'Ana Soto\'s Organization', memberCount: 4 }), 'Ana Soto\'s Organization', 'a team works there: it is not personal any more');
  assert.equal(workspaceName({ name: 'Brigadas del Sur', memberCount: 1 }), 'Brigadas del Sur', 'a company of one person, or one they named themselves');
});
