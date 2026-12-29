// Copyright 2024 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {lockedVersions, problems} from '../evals/lock-versions.mjs';

const evals = fileURLToPath(new URL('../evals/', import.meta.url));
const cases = fs
  .readdirSync(evals)
  .filter(f => f.endsWith('.json') && f !== 'blueprint.schema.json');
const REQUIRED = [
  'blueprint_valid',
  'placements_match',
  'flows_pass_three_runs',
  'fixtures_hold_surface',
  'flows_mounted',
  'key_check',
  'sdk_versions_locked',
  'no_hand_built_messages',
];

test('there is one case for each sample app', () => {
  assert.deepEqual(cases.sort(), [
    'actual-budget.json',
    'atomic-crm.json',
    'compass.json',
    'wonderous.json',
  ]);
});

for (const file of cases) {
  test(`${file} has the required fields`, () => {
    const c = JSON.parse(fs.readFileSync(evals + file, 'utf8'));
    assert.match(c.id, /^[a-z][a-z0-9_]*$/);
    assert.ok(['react', 'flutter'].includes(c.stack), 'stack is react or flutter');
    assert.match(c.app.repository, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    assert.match(c.app.commit, /^[0-9a-f]{40}$/, 'commit is a full SHA');
    assert.ok(c.app.root && !c.app.root.startsWith('/'), 'app root is relative');
    assert.ok(c.prompt.trim(), 'prompt is set');
    assert.ok(c.standing_answers.length > 0 && c.standing_answers.every(a => a.asks && a.answer));
    assert.equal(c.shell, 'bash');
    assert.deepEqual(
      c.pass_conditions.map(p => p.id),
      REQUIRED,
    );
    const keyCheck = c.pass_conditions.find(p => p.id === 'key_check').command;
    const stackFile = fs.readFileSync(
      new URL(`../skills/a2ui-genui/references/stacks/${c.stack}.md`, import.meta.url),
      'utf8',
    );
    assert.ok(
      stackFile.includes(keyCheck),
      `key_check is not the key check command of ${c.stack}.md`,
    );
    // The runner strips each =<version> of this command for an unpinned trial.
    const lock = c.pass_conditions.find(p => p.id === 'sdk_versions_locked').command;
    assert.match(lock, /^node "\$EVALS_DIR\/lock-versions\.mjs" \S+( [^\s=]+=[^\s=]+)+$/);
    const versions = c.standing_answers.find(a => a.unpinned);
    assert.ok(versions?.answer.startsWith('Install exactly these versions'));
    for (const pin of lock.split(' ').slice(3)) {
      const [name, version] = pin.split(/=(?=[^=]*$)/);
      assert.ok(versions.answer.includes(`${name} ${version}`), `the answer does not pin ${pin}`);
    }
    for (const p of c.pass_conditions) {
      const syntax = spawnSync('bash', ['-n', '-c', p.command]);
      assert.equal(syntax.status, 0, `${p.id}: ${syntax.stderr}`);
    }
  });
}

test('lock-versions reads yarn and pub lock files', () => {
  const yarn =
    '"@a2ui/react@npm:0.15.0":\n  version: 0.15.0\n  resolution: "@a2ui/react@npm:0.15.0"\n\n"zod@npm:^3":\n  version: 3.25.76\n  resolution: "zod@npm:3.25.76"\n"zod@npm:^4":\n  version: 4.4.3\n  resolution: "zod@npm:4.4.3"\n';
  const found = lockedVersions('yarn.lock', yarn);
  assert.deepEqual(problems(found, ['@a2ui/react=0.15.0']), []);
  assert.equal(problems(found, ['zod=3.25.76']).length, 1, 'two versions of one package fail');
  assert.equal(problems(found, ['@a2ui/agent=0.1.0']).length, 1, 'a missing package fails');
  const pub =
    'packages:\n  a2ui_core:\n    dependency: transitive\n    description:\n      name: a2ui_core\n    source: hosted\n    version: "0.6.0"\n  a2ui_flutter:\n    dependency: "direct main"\n    source: hosted\n    version: "0.2.0"\n';
  assert.deepEqual(
    problems(lockedVersions('pubspec.lock', pub), ['a2ui_core=0.6.0', 'a2ui_flutter=0.2.0']),
    [],
  );
  assert.equal(problems(lockedVersions('pubspec.lock', pub), ['a2ui_flutter=0.1.0']).length, 1);
});

test('lock-versions reads an npm lock file, and a name with no version needs one version of any number', () => {
  const npm = JSON.stringify({
    packages: {
      '': {name: 'app'},
      'node_modules/@a2ui/react': {version: '0.17.0'},
      'node_modules/zod': {version: '4.6.7'},
      'node_modules/@a2ui/web_core/node_modules/zod': {version: '3.25.76'},
      'node_modules/local': {link: true},
    },
  });
  const found = lockedVersions('package-lock.json', npm);
  assert.deepEqual(problems(found, ['@a2ui/react=0.17.0', '@a2ui/react']), []);
  assert.deepEqual(problems(found, ['zod']), [
    'zod: the lock file has 4.6.7, 3.25.76. It must have one version.',
  ]);
  assert.deepEqual(problems(found, ['@a2ui/agent']), [
    '@a2ui/agent: the lock file has no version. It must have one version.',
  ]);
});

test('the lock-versions CLI prints the found versions as JSON, also when a pin fails', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-versions-'));
  t.after(() => fs.rmSync(dir, {recursive: true}));
  const file = path.join(dir, 'pubspec.lock');
  fs.writeFileSync(file, 'packages:\n  a2ui_core:\n    version: "0.10.0"\n');
  const run = (...wanted) =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../evals/lock-versions.mjs', import.meta.url)), file, ...wanted],
      {encoding: 'utf8'},
    );
  const ok = run('a2ui_core', 'a2ui_flutter=0.6.0');
  assert.equal(ok.status, 1);
  assert.deepEqual(JSON.parse(ok.stdout), {a2ui_core: '0.10.0'});
  assert.match(ok.stderr, /a2ui_flutter: the lock file has no version\. The case pins 0\.6\.0\./);
  assert.equal(run('a2ui_core=0.10.0').status, 0);
});
