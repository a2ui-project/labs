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
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {markdown, metrics} from '../evals/report.mjs';
import {agents, runConditions, skillVersion, trialPrompt} from '../evals/run-trial.mjs';

const trial = (agent, c, started, pass) => ({
  agent,
  case: c,
  started,
  pass,
  minutes: 20,
  agent_version: 'v',
  model: 'm',
  conditions: [{id: 'flows_pass_three_runs', exit: pass ? 0 : 1}],
});

test('pass@1 counts each trial, and pass^3 needs the first three trials to pass', () => {
  const rows = metrics([
    trial('codex', 'compass', '3', false),
    trial('codex', 'compass', '1', true),
    trial('codex', 'compass', '2', true),
    trial('codex', 'actual-budget', '1', true),
    trial('claude', 'compass', '1', true),
    trial('claude', 'compass', '2', true),
    trial('claude', 'compass', '3', true),
    {...trial('claude', 'compass', '0', false), invalid: 'the agent exited with code 1'},
    {...trial('claude', 'compass', '4', false), skill_version: '9.9.9'},
  ]);
  const row = (agent, c) => rows.find(r => r.agent === agent && r.case === c && !r.skill_version);
  assert.equal(row('codex', 'compass').pass_at_1, 2 / 3);
  assert.equal(row('codex', 'compass').pass_3, 0);
  assert.deepEqual(row('codex', 'compass').failed, ['trial 3: flows_pass_three_runs']);
  assert.equal(row('codex', 'actual-budget').pass_3, null);
  assert.equal(row('claude', 'compass').pass_3, 1);
  assert.match(markdown(rows), /pass\^3 of claude: 1 of 1 cases\./);
  assert.equal(rows.find(r => r.skill_version === '9.9.9').trials, 1);
});

test('the trial prompt holds the case prompt and each standing answer, and no agent command holds the key', t => {
  const testCase = JSON.parse(
    fs.readFileSync(new URL('../evals/compass.json', import.meta.url), 'utf8'),
  );
  const prompt = trialPrompt(testCase);
  assert.ok(prompt.startsWith(testCase.prompt));
  for (const {answer} of testCase.standing_answers) assert.ok(prompt.includes(answer));
  const key = process.env.GEMINI_API_KEY;
  t.after(() =>
    key === undefined ? delete process.env.GEMINI_API_KEY : (process.env.GEMINI_API_KEY = key),
  );
  process.env.GEMINI_API_KEY = 'test-key-value';
  for (const agent of Object.values(agents)) {
    const [, args] = agent.command(prompt, '/out');
    assert.ok(!args.join(' ').includes('test-key-value'));
  }
});

test('the skill version is read from SKILL.md with any quoting', () => {
  const skillMd = fs.readFileSync(
    new URL('../skills/a2ui-genui/SKILL.md', import.meta.url),
    'utf8',
  );
  assert.match(skillVersion(skillMd), /^\d+\.\d+\.\d+$/);
  for (const line of ["version: '1.2.3'", 'version: "1.2.3"', 'version: 1.2.3'])
    assert.equal(skillVersion(`---\nmetadata:\n  ${line}\n---\n`), '1.2.3');
});

test('only the key check gets the key', t => {
  const key = process.env.GEMINI_API_KEY;
  t.after(() =>
    key === undefined ? delete process.env.GEMINI_API_KEY : (process.env.GEMINI_API_KEY = key),
  );
  process.env.GEMINI_API_KEY = 'test-key-value';
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'run-conditions-'));
  t.after(() => fs.rmSync(out, {recursive: true}));
  const command = 'test "$GEMINI_API_KEY" = test-key-value';
  const testCase = {
    shell: 'bash',
    pass_conditions: [
      {id: 'key_check', command},
      {id: 'flows_pass_three_runs', command},
    ],
  };
  assert.deepEqual(
    runConditions(testCase, out, out).map(({id, exit}) => [id, exit]),
    [
      ['key_check', 0],
      ['flows_pass_three_runs', 1],
    ],
  );
});

test('a missing agent CLI stops the runner before it clones the app', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'run-trial-'));
  t.after(() => fs.rmSync(out, {recursive: true}));
  const run = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('../evals/run-trial.mjs', import.meta.url)),
      fileURLToPath(new URL('../evals/compass.json', import.meta.url)),
      'claude',
      out,
    ],
    {encoding: 'utf8', env: {GEMINI_API_KEY: 'test-key-value', PATH: ''}},
  );
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /ENOENT/);
  assert.ok(!fs.existsSync(path.join(out, 'clone')));
});
