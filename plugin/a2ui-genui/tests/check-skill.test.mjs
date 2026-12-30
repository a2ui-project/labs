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

const plugin = fileURLToPath(new URL('../', import.meta.url));

function checkDescription(t, change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-skill-'));
  t.after(() => fs.rmSync(dir, {recursive: true}));
  fs.cpSync(path.join(plugin, 'skills'), path.join(dir, 'skills'), {recursive: true});
  fs.mkdirSync(path.join(dir, 'tests'));
  fs.copyFileSync(path.join(plugin, 'tests/check-skill.mjs'), path.join(dir, 'tests/check.mjs'));
  const file = path.join(dir, 'skills/a2ui-genui/SKILL.md');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(
    file,
    text.replace(/^description: (.*)$/m, (_, value) => `description: ${change(value)}`),
  );
  return spawnSync(process.execPath, [path.join(dir, 'tests/check.mjs')], {encoding: 'utf8'});
}

test('check-skill passes the current description and closed quoted ones', t => {
  for (const change of [
    v => v,
    () => "'It''s a: b #c'",
    () => '"Say \\"a: b\\""',
    () => 'a:b c#d',
  ]) {
    const result = checkDescription(t, change);
    assert.equal(result.status, 0, result.stderr);
  }
});

test('check-skill names the line of a description that is not valid YAML', t => {
  for (const value of [
    'Do not use it to build a server-side agent: the a2ui skill covers those.',
    'a #b',
    'a:',
    ...[...'[]{}>|*&!%@`'].map(sign => `${sign}a`),
    "'a",
    '"a',
    "'a'b'",
    '"a" b',
  ]) {
    const result = checkDescription(t, () => value);
    assert.equal(result.status, 1, value);
    assert.match(result.stderr, /SKILL\.md:3: the frontmatter line is not valid YAML/, value);
  }
});
