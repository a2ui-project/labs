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
import {
  agentUsage,
  agents,
  runConditions,
  skillVersion,
  trialPrompt,
  unpinned,
} from '../evals/run-trial.mjs';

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

test('pass@1 counts each trial, and pass^3 of three trials is 1 only when all three pass', () => {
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
  assert.match(markdown(rows), /pass\^3 of claude is 1 in 1 of 1 cases\./);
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

for (const agent of ['claude', 'antigravity'])
  test(`a missing agent CLI stops the runner before it clones the app (${agent})`, t => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'run-trial-'));
    t.after(() => fs.rmSync(out, {recursive: true}));
    const run = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('../evals/run-trial.mjs', import.meta.url)),
        fileURLToPath(new URL('../evals/compass.json', import.meta.url)),
        agent,
        out,
      ],
      {encoding: 'utf8', env: {GEMINI_API_KEY: 'test-key-value', PATH: ''}},
    );
    assert.equal(run.status, 2);
    assert.equal(
      run.stderr,
      `\`${agents[agent].version[0]}\` is not on PATH. Install the agent CLI first.\n`,
    );
    assert.ok(!fs.existsSync(path.join(out, 'clone')));
  });

test('antigravity runs agy in print mode with JSON output, the account login, the prompt as the value of -p, and the skill in .agents/skills', t => {
  const saved = ['A2UI_EVAL_MODEL', 'A2UI_EVAL_CODEX_NO_SANDBOX'].map(k => [k, process.env[k]]);
  t.after(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
  process.env.A2UI_EVAL_MODEL = 'gemini-4-neon-medium';
  delete process.env.A2UI_EVAL_CODEX_NO_SANDBOX;
  const login = ['--settings', '{"modelProvider":""}', '--model', 'gemini-4-neon-medium'];
  assert.equal(agents.antigravity.skillDir, '.agents/skills/a2ui-genui');
  assert.deepEqual(agents.antigravity.command('do it', '/out'), [
    'agy',
    ['--output-format', 'json', '--mode', 'auto', ...login, '-p', 'do it'],
  ]);
  // The container has no user namespaces, so agy has no terminal sandbox there and auto mode is not offered.
  process.env.A2UI_EVAL_CODEX_NO_SANDBOX = '1';
  assert.deepEqual(agents.antigravity.command('do it', '/out'), [
    'agy',
    ['--output-format', 'json', '--dangerously-skip-permissions', ...login, '-p', 'do it'],
  ]);
});

test('pass@1 and pass^3 of a cell with 5 valid trials and 1 invalid trial', () => {
  const results = [true, false, true, true, true].map((pass, i) => ({
    ...trial('claude', 'compass', String(i), pass),
    cost_usd: 8.29473,
    tokens: {input: 1, cache_read: 2, cache_creation: 3, output: 4},
    fixtures: {live: 2, hand: 1},
    sdk_versions: {a2ui_flutter: '0.6.0'},
  }));
  results.push({...trial('claude', 'compass', '9', false), invalid: 'the disk was full'});
  const [row] = metrics(results);
  assert.equal(row.trials, 5);
  assert.equal(row.invalid, 1);
  assert.equal(row.pass_at_1, 4 / 5);
  // C(4, 3) / C(5, 3): 4 of the 10 sets of 3 trials pass.
  assert.equal(row.pass_3, 0.4);
  assert.deepEqual(row.failed, ['trial 2: flows_pass_three_runs']);
  const table = markdown([row]);
  assert.match(
    table,
    /\| compass \| 5 \(1 invalid\) \| 4\/5 \| 0\.40 \| 20, 20, 20, 20, 20 \| 8\.29, 8\.29, 8\.29, 8\.29, 8\.29 \| 10, 10, 10, 10, 10 \| 2\/1, 2\/1, 2\/1, 2\/1, 2\/1 \| a2ui_flutter 0\.6\.0 \|/,
  );
  assert.match(table, /pass\^3 of claude is 1 in 0 of 1 cases\./);
  assert.equal(metrics(results.map(r => ({...r, pass: true})))[0].pass_3, 1);
});

test('an unpinned trial is a cell of its own', () => {
  const rows = metrics([
    trial('codex', 'compass', '1', true),
    {...trial('codex', 'compass', '2', true), unpinned: true},
  ]);
  assert.equal(rows.length, 2);
  assert.match(markdown(rows), /\| compass \(unpinned\) \|/);
});

test('an unpinned case gives the unpinned answer, and its lock check keeps the package names without versions', () => {
  for (const file of ['compass.json', 'actual-budget.json']) {
    const pinned = JSON.parse(
      fs.readFileSync(new URL(`../evals/${file}`, import.meta.url), 'utf8'),
    );
    const c = unpinned(pinned);
    const prompt = trialPrompt(c);
    assert.ok(prompt.includes('I have no preference. Install the versions that the skill gives.'));
    assert.ok(!prompt.includes('Install exactly'));
    assert.ok(trialPrompt(pinned).includes('Install exactly'));
    const lock = c.pass_conditions.find(p => p.id === 'sdk_versions_locked').command;
    assert.ok(!lock.includes('='), lock);
    assert.match(
      lock,
      /lock-versions\.mjs" \.\.\/\.\.\/(pubspec|yarn)\.lock (a2ui_flutter|@a2ui\/agent) /,
    );
    assert.deepEqual(
      c.pass_conditions.filter(p => p.id !== 'sdk_versions_locked'),
      pinned.pass_conditions.filter(p => p.id !== 'sdk_versions_locked'),
    );
  }
});

test('the usage comes from what the agent prints, and is empty when it prints none', () => {
  const claude = JSON.stringify({
    total_cost_usd: 8.29,
    usage: {input_tokens: 208, output_tokens: 108300},
    modelUsage: {
      'claude-opus-5-5': {
        inputTokens: 208,
        outputTokens: 108300,
        cacheReadInputTokens: 19588153,
        cacheCreationInputTokens: 274203,
      },
      'claude-haiku-5-5': {
        inputTokens: 18094,
        outputTokens: 14989,
        cacheReadInputTokens: 3911,
        cacheCreationInputTokens: 58435,
      },
    },
  });
  assert.deepEqual(agentUsage('claude', claude, ''), {
    cost_usd: 8.29,
    tokens: {input: 18302, cache_read: 19592064, cache_creation: 332638, output: 123289},
  });
  assert.deepEqual(agentUsage('claude', 'not json', ''), {});
  assert.deepEqual(agentUsage('claude', '{"total_cost_usd": 8.29}', ''), {cost_usd: 8.29});
  assert.deepEqual(
    agentUsage('claude', '{"total_cost_usd": 1, "modelUsage": {"m": {"inputTokens": 5}}}', ''),
    {cost_usd: 1, tokens: {input: 5, cache_read: 0, cache_creation: 0, output: 0}},
  );
  const codex = 'codex\nDone.\ntokens used\n12.345\ncodex\nMore.\ntokens used\n154.519\n';
  assert.deepEqual(agentUsage('codex', 'Done.', codex), {tokens: {total: 154519}});
  assert.deepEqual(agentUsage('codex', '', 'tokens used\n1,234,567\n'), {tokens: {total: 1234567}});
  assert.deepEqual(agentUsage('codex', 'no total', ''), {});
  assert.deepEqual(agentUsage('antigravity', claude, 'tokens used\n5\n'), {});
  // The JSON envelope of agy -p --output-format json, from antigravity.google/docs/cli/headless.
  const agy = JSON.stringify({
    conversation_id: '055a398f-db14-4c5f-abbb-1bf03f8120a7',
    status: 'SUCCESS',
    response: 'Done.\n',
    duration_seconds: 7.16,
    num_turns: 1,
    usage: {
      input_tokens: 10415,
      output_tokens: 657,
      thinking_tokens: 616,
      cache_read_tokens: 8113,
      total_tokens: 11072,
    },
  });
  assert.deepEqual(agentUsage('antigravity', agy, ''), {
    tokens: {input: 10415, output: 657},
  });
  assert.deepEqual(agentUsage('antigravity', 'Error: not signed in', ''), {});
});

test('--grade-only records the SDK versions of the lock file and the fixture kinds of the success flows', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'grade-only-'));
  t.after(() => fs.rmSync(out, {recursive: true}));
  const appRoot = path.join(out, 'clone/app');
  fs.mkdirSync(appRoot, {recursive: true});
  const flows = [
    {id: 'one', status: 'success', fixture: 'live'},
    {id: 'two', status: 'success', fixture: 'hand'},
    {id: 'three', status: 'failed', fixture: 'live'},
  ];
  fs.writeFileSync(path.join(appRoot, 'a2ui.blueprint.json'), JSON.stringify({flows}));
  fs.writeFileSync(
    path.join(appRoot, 'package-lock.json'),
    JSON.stringify({packages: {'node_modules/@a2ui/react': {version: '0.17.0'}}}),
  );
  const lock = 'node "$EVALS_DIR/lock-versions.mjs" package-lock.json @a2ui/react=0.15.0';
  const caseFile = path.join(out, 'case.json');
  fs.writeFileSync(
    caseFile,
    JSON.stringify({
      id: 'c',
      app: {root: 'app'},
      shell: 'bash',
      standing_answers: [],
      pass_conditions: [{id: 'sdk_versions_locked', command: lock}],
    }),
  );
  const grade = unpinnedTrial => {
    fs.writeFileSync(
      path.join(out, 'result.json'),
      JSON.stringify({case: 'c', agent: 'claude', unpinned: unpinnedTrial, minutes: 1}),
    );
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('../evals/run-trial.mjs', import.meta.url)),
        caseFile,
        'claude',
        out,
        '--grade-only',
      ],
      {encoding: 'utf8', env: {...process.env, GEMINI_API_KEY: 'test-key-value'}},
    );
    return JSON.parse(fs.readFileSync(path.join(out, 'result.json'), 'utf8'));
  };
  const pinned = grade(false);
  assert.deepEqual(pinned.sdk_versions, {'@a2ui/react': '0.17.0'});
  assert.deepEqual(pinned.fixtures, {live: 1, hand: 1});
  assert.deepEqual(
    pinned.conditions.map(({id, exit}) => [id, exit]),
    [
      ['sdk_versions_locked', 1],
      ['agent_output_has_no_key', 0],
    ],
  );
  assert.ok(!('stdout' in pinned.conditions[0]));
  const free = grade(true);
  assert.equal(free.conditions[0].exit, 0);
  assert.deepEqual(free.sdk_versions, {'@a2ui/react': '0.17.0'});
});
