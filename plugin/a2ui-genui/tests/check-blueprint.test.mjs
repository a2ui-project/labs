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
import {fixtureProblems, mountProblems, replyText} from '../evals/check-blueprint.mjs';

const script = fileURLToPath(new URL('../evals/check-blueprint.mjs', import.meta.url));

// The test command exits with the codes of codes.json in turn.
const stepScript = `
import fs from 'node:fs';
const codes = JSON.parse(fs.readFileSync('codes.json', 'utf8'));
const n = fs.existsSync('n.txt') ? Number(fs.readFileSync('n.txt', 'utf8')) : 0;
fs.writeFileSync('n.txt', String(n + 1));
fs.appendFileSync('keys.txt', Object.keys(process.env).filter(name => name.endsWith('_KEY')).join(','));
process.exit(codes[n] ?? 0);
`;

function flow(id, overrides = {}) {
  return {
    id,
    kind: 'explore',
    placement: 'inline',
    trigger: {type: 'prompt', text: `Show ${id}`},
    expected_surface: ['Card'],
    test_command: `"${process.execPath}" step.mjs`,
    status: 'success',
    fixture: 'live',
    rounds_used: 0,
    ...overrides,
  };
}

function app(codes = [], blueprint = {}, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-blueprint-'));
  const flows = [
    flow('one'),
    flow('two', {
      kind: 'input',
      placement: 'sidebar',
      trigger: {type: 'context', text: 'Open two'},
    }),
    flow('three', {kind: 'act', placement: 'home'}),
  ];
  fs.writeFileSync(path.join(dir, 'step.mjs'), stepScript);
  fs.writeFileSync(path.join(dir, 'codes.json'), JSON.stringify(codes));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
    fs.writeFileSync(path.join(dir, file), text);
  }
  fs.writeFileSync(
    path.join(dir, 'a2ui.blueprint.json'),
    JSON.stringify({stack: 'web', sdk_versions: {'agent-sdk': '0.1.0'}, flows, ...blueprint}),
  );
  return dir;
}

function cli(dir, ...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: {...process.env, SECRET_KEY: 'secret-value'},
  });
}

test('a valid blueprint passes validation', () => {
  assert.equal(cli(app(), 'validate').status, 0);
});

test('a blueprint with two flows, a used id, a - in an id or an unknown status fails', () => {
  const two = cli(app([], {flows: [flow('one'), flow('two')]}), 'validate');
  assert.equal(two.status, 1);
  assert.match(two.stderr, /flows has 2 items/);
  assert.match(
    cli(app([], {flows: [flow('one'), flow('one'), flow('three')]}), 'validate').stderr,
    /used twice/,
  );
  assert.equal(
    cli(app([], {flows: [flow('one-a'), flow('two'), flow('three')]}), 'validate').status,
    1,
  );
  // The agent can keep its own notes in the blueprint. The harness reads only the fields that it knows.
  assert.equal(
    cli(
      app([], {
        notes: 'x',
        flows: [flow('one', {fixture_source: 'live'}), flow('two'), flow('three')],
      }),
      'validate',
    ).status,
    0,
  );
  assert.equal(
    cli(
      app([], {flows: [flow('one', {status: 'blocked'}), flow('two'), flow('three')]}),
      'validate',
    ).status,
    1,
  );
});

test('a failed flow with a cause is a valid blueprint', () => {
  assert.equal(
    cli(
      app([], {
        flows: [
          flow('one', {status: 'failed', cause: 'The SDK has no date input.', rounds_used: 5}),
          flow('two'),
          flow('three'),
        ],
      }),
      'validate',
    ).status,
    0,
  );
});

test('run passes when each flow passes three runs in a row, and no run gets a variable that ends in _KEY', () => {
  const dir = app();
  const result = cli(dir, 'run');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'n.txt'), 'utf8'), '9');
  assert.equal(fs.readFileSync(path.join(dir, 'keys.txt'), 'utf8'), '');
});

test('run fails when one run of one flow fails, also when the agent wrote success, and still runs the other flows', () => {
  const dir = app([0, 0, 1]);
  const result = cli(dir, 'run');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /one run 3 of 3: exit 1/);
  assert.match(result.stdout, /three run 3 of 3: exit 0/);
});

function withFirst(overrides) {
  return app([], {flows: [flow('one', overrides), flow('two'), flow('three')]});
}

test('run fails on a pending or failed flow whose test exits 0, and still runs the other flows', () => {
  for (const status of ['pending', 'failed']) {
    const dir = withFirst({status, fixture: undefined, cause: 'x'});
    const result = cli(dir, 'run');
    assert.equal(result.status, 1, status);
    assert.match(result.stdout, new RegExp(`^one: status is ${status}$`, 'm'));
    assert.doesNotMatch(result.stdout, /one run/);
    assert.match(result.stdout, /three run 3 of 3: exit 0/);
    assert.equal(fs.readFileSync(path.join(dir, 'n.txt'), 'utf8'), '6');
  }
});

test('a flow with no placement, an unknown placement, an unknown trigger type, an empty trigger text or only a prompt fails', () => {
  const {placement, trigger, ...old} = flow('one', {prompt: 'Show one'});
  for (const [blueprint, error] of [
    [withFirst({placement: undefined}), /has no "placement"/],
    [withFirst({placement: 'modal'}), /placement is "modal"/],
    [withFirst({trigger: {type: 'voice', text: 'x'}}), /trigger\.type is "voice"/],
    [withFirst({trigger: {type: 'prompt', text: ''}}), /trigger\.text is empty/],
    [app([], {flows: [old, flow('two'), flow('three')]}), /has no "trigger"/],
  ]) {
    const result = cli(blueprint, 'validate');
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
  }
});

test('extra unknown fields in a flow and in its trigger still pass', () => {
  assert.equal(
    cli(
      withFirst({notes: 'x', trigger: {type: 'context', text: 'Open one', screen: 'list'}}),
      'validate',
    ).status,
    0,
  );
});

test('record_rounds is optional, and passes from 0 to 3', () => {
  assert.equal(cli(withFirst({record_rounds: 3}), 'validate').status, 0);
  const result = cli(withFirst({record_rounds: 4}), 'validate');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /record_rounds is 4/);
});

test('placements passes on one flow of each placement, fails on two inline flows, and needs three known names', () => {
  assert.equal(cli(app(), 'placements', 'inline', 'sidebar', 'home').status, 0);
  const two = cli(
    app([], {flows: [flow('one'), flow('two'), flow('three', {placement: 'home'})]}),
    'placements',
    'inline',
    'sidebar',
    'home',
  );
  assert.equal(two.status, 1);
  assert.match(two.stderr, /They have home, inline, inline/);
  assert.equal(cli(app(), 'placements', 'inline', 'sidebar').status, 2);
  assert.equal(cli(app(), 'placements', 'inline', 'sidebar', 'modal').status, 2);
});

test('a success flow needs a fixture of live or hand, and a pending or failed flow does not', () => {
  const missing = cli(withFirst({fixture: undefined}), 'validate');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /flows\[0\] has the status success and no "fixture"/);
  assert.match(cli(withFirst({fixture: 'recorded'}), 'validate').stderr, /fixture is "recorded"/);
  assert.equal(cli(withFirst({fixture: 'hand'}), 'validate').status, 0);
  for (const status of ['pending', 'failed'])
    assert.equal(
      cli(withFirst({status, fixture: undefined, cause: 'x'}), 'validate').status,
      0,
      status,
    );
});

const event = (text, thought = false) => ({
  candidates: [{content: {parts: [{text, ...(thought && {thought})}], role: 'model'}}],
});

test('the reply text joins the chunks of each reply, in both fixture formats, and leaves out thoughts', () => {
  assert.equal(
    replyText({
      request: 'x',
      replies: [
        ['root = Ca', 'rd(c)'],
        ['b = Butt', 'on(t)'],
      ],
    }),
    'root = Card(c)\nb = Button(t)',
  );
  assert.equal(
    replyText({
      request: 'x',
      responses: [
        [{candidates: [{content: {parts: [{functionCall: {name: 'read'}}]}}]}],
        [event('Plan a Card(', true), event('root = Ca'), event('rd(c)')],
      ],
    }),
    '\nroot = Card(c)',
  );
});

test('fixtures passes when the fixture of each success flow holds its expected_surface, split over chunks', () => {
  const flutter = JSON.stringify({request: 'Show one', replies: [['root = Ca', 'rd(col)\n']]});
  const react = JSON.stringify({
    request: 'Open two',
    responses: [[event('x = Ca'), event('rd(y)')]],
  });
  const dir = app(
    [],
    {
      flows: [
        flow('one'),
        flow('two'),
        flow('three', {status: 'failed', cause: 'x', fixture: undefined}),
      ],
    },
    {'test/fixtures/one.json': flutter, 'tests/a2ui/fixtures/two.json': react},
  );
  const result = cli(dir, 'fixtures');
  assert.equal(result.status, 0, result.stderr);
});

test('fixtures fails on a missing fixture, on a component only in a thought or in the request, and on a file that is not a fixture', () => {
  const dir = app(
    [],
    {flows: [flow('one'), flow('two'), flow('three', {expected_surface: ['Card', 'Button']})]},
    {
      'test/fixtures/two.json': JSON.stringify({
        request: 'Card(',
        responses: [[event('Card(', true)]],
      }),
      'test/fixtures/three.json': JSON.stringify({request: 'x', replies: [['a = Card(b)']]}),
      'node_modules/fixtures/one.json': JSON.stringify({replies: [['Card(']]}),
    },
  );
  const result = cli(dir, 'fixtures');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /one: no file one\.json/);
  assert.match(result.stderr, /two: test\/fixtures\/two\.json: no reply holds Card\./);
  assert.match(result.stderr, /three: test\/fixtures\/three\.json: no reply holds Button\./);
  assert.deepEqual(
    fixtureProblems([flow('one')], ['fixtures/one.json'], () => '{"request": "x"}'),
    [
      "one: fixtures/one.json is not a fixture: Cannot read properties of undefined (reading 'map')",
    ],
  );
});

test('fixtures finds <flow id>.json in any folder outside the ignored folders, and fails when one file of that name lacks the surface', () => {
  const card = JSON.stringify({request: 'x', replies: [['a = Card(b)']]});
  const empty = JSON.stringify({request: 'x', replies: [['a = Text(b)']]});
  const failed = {status: 'failed', cause: 'x', fixture: undefined};
  const flows = {flows: [flow('one'), flow('two', failed), flow('three', failed)]};
  const pass = app([], flows, {
    'e2e/a2ui-fixtures/one.json': card,
    'e2e/a2ui-fixtures/core.json': empty,
    'build/one.json': empty,
    'dist/one.json': empty,
  });
  const passed = cli(pass, 'fixtures');
  assert.equal(passed.status, 0, passed.stderr);
  const twice = app([], flows, {'e2e/a2ui-fixtures/one.json': card, 'public/one.json': empty});
  const result = cli(twice, 'fixtures');
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), '- one: public/one.json: no reply holds Card.');
  assert.match(
    cli(app([], flows, {'e2e/a2ui-fixtures/core.json': card}), 'fixtures').stderr,
    /one: no file one\.json/,
  );
});

const flutterApp = {
  'lib/main.dart': "import 'package:app/ui/home.dart';",
  'lib/ui/home.dart': "import 'package:app/ui/assistant/host.dart';",
  'lib/ui/assistant/host.dart': "import 'panel.dart';",
  'lib/ui/assistant/panel.dart': "import 'package:a2ui_flutter/a2ui_flutter.dart';",
  'test/one_test.dart': "import 'package:a2ui_flutter/a2ui_flutter.dart';",
  'test/record_one_test.dart': '',
  'testing/app.dart': "import 'package:app/ui/assistant/host.dart';",
};
const mount = (
  files,
  changed,
  added,
  flows = [flow('one', {test_command: 'flutter test --timeout 60s test/one_test.dart'})],
) => mountProblems(flows, changed, added, file => files[file]);

test('mounted passes when a changed app file reaches the renderer through new files, and each success flow names its test file', () => {
  assert.deepEqual(
    mount(
      flutterApp,
      ['lib/ui/home.dart'],
      ['lib/ui/assistant/host.dart', 'lib/ui/assistant/panel.dart', 'test/one_test.dart'],
    ),
    [],
  );
  const react = {
    'src/components/App.tsx': "const Assistant = lazy(() => import('@desktop-client/a2ui'));",
    'src/a2ui/index.tsx': "import {A2uiSurface} from '@a2ui/react';",
    'tests/a2ui/two.spec.ts': '',
  };
  assert.deepEqual(
    mountProblems(
      [
        flow('two', {
          test_command:
            'cd ../.. && node .yarn/releases/yarn-4.17.1.cjs workspace @actual-app/web test:a2ui tests/a2ui/two.spec.ts',
        }),
      ],
      ['src/components/App.tsx'],
      ['src/a2ui/index.tsx', 'tests/a2ui/two.spec.ts'],
      file => react[file],
    ),
    [],
  );
});

test('mounted fails when only tests use the renderer, when no changed app file outside the test folders reaches it, and when a flow names no test file of its own', () => {
  assert.match(
    mount(flutterApp, [], ['test/one_test.dart']).join(),
    /No app source outside the test folders imports the A2UI renderer/,
  );
  assert.match(
    mount(
      flutterApp,
      ['lib/main.dart'],
      ['lib/ui/assistant/host.dart', 'lib/ui/assistant/panel.dart', 'test/one_test.dart'],
    ).join(),
    /No file that the app had before the trial reaches the A2UI renderer.*lib\/main\.dart/,
  );
  assert.match(
    mount(
      flutterApp,
      ['testing/app.dart'],
      ['lib/ui/assistant/host.dart', 'lib/ui/assistant/panel.dart'],
    ).join(),
    /Changed app files: none\./,
  );
  const changed = ['lib/ui/home.dart'];
  const added = ['lib/ui/assistant/host.dart', 'lib/ui/assistant/panel.dart'];
  for (const test_command of [
    'flutter test test/record_one_test.dart',
    'flutter test test/two_test.dart',
    'flutter test',
  ])
    assert.deepEqual(mount(flutterApp, changed, added, [flow('one', {test_command})]), [
      `one: the test_command names no test file of the flow that exists: ${test_command}`,
    ]);
  assert.deepEqual(
    mount(flutterApp, changed, added, [flow('one', {status: 'failed', test_command: 'x'})]),
    [],
  );
});

test('mounted follows a # alias of the imports map of package.json and an import of a folder index, and still fails a changed file that reaches neither', () => {
  const app = {
    'package.json': JSON.stringify({
      imports: {'#a2ui': './src/a2ui/index.ts', '#a2ui/*': './src/a2ui/*.ts'},
    }),
    'src/components/App.tsx': "import {Today} from './a2ui/Today';",
    'src/components/Other.tsx': "import {key} from '#a2ui/key';",
    'src/a2ui/index.ts': "export {A2uiSurface} from '@a2ui/react';",
    'src/a2ui/key.ts': '',
  };
  const added = ['src/components/a2ui/Today.tsx', 'src/a2ui/index.ts', 'src/a2ui/key.ts'];
  for (const specifier of [
    "import('#a2ui')",
    "import('#a2ui/index')",
    "import('../../a2ui/index')",
  ])
    assert.deepEqual(
      mount(
        {...app, 'src/components/a2ui/Today.tsx': `const a2ui = ${specifier};`},
        ['src/components/App.tsx'],
        added,
        [],
      ),
      [],
      specifier,
    );
  assert.match(
    mount(
      {...app, 'src/components/a2ui/Today.tsx': "import('#a2ui');"},
      ['src/components/Other.tsx'],
      added,
      [],
    ).join(),
    /No file that the app had before the trial reaches the A2UI renderer.*src\/components\/Other\.tsx/,
  );
});

test('mounted follows an import that resolves to a new index file at the app root, and no import of another index file', () => {
  const reaches = (from, specifier) =>
    mount(
      {[from]: `import {A} from '${specifier}';`, 'index.ts': "export * from '@a2ui/react';"},
      [from],
      ['index.ts'],
      [],
    ).length === 0;
  for (const [from, specifier] of [
    ['App.tsx', './index'],
    ['App.tsx', '.'],
    ['src/App.tsx', '..'],
    ['src/App.tsx', '../index.js'],
    ['src/ui/App.tsx', '../../'],
  ])
    assert.ok(reaches(from, specifier), `${from}: ${specifier}`);
  for (const [from, specifier] of [
    ['src/App.tsx', './index'],
    ['App.tsx', './a2ui/index'],
    ['App.tsx', 'react'],
  ])
    assert.ok(!reaches(from, specifier), `${from}: ${specifier}`);
});

test('mounted takes a test file by its name alone when a changed or new file has that name, and still fails a missing name or a record test', () => {
  const changed = ['lib/ui/home.dart'];
  const added = ['lib/ui/assistant/host.dart', 'lib/ui/assistant/panel.dart', 'test/one_test.dart'];
  assert.deepEqual(
    mount(flutterApp, changed, added, [
      flow('one', {test_command: 'npm run test -- one_test.dart'}),
    ]),
    [],
  );
  for (const test_command of [
    'npm run test -- one_x_test.dart',
    'npm run test -- record_one_test.dart',
  ])
    assert.deepEqual(
      mount(
        flutterApp,
        changed,
        [...added, 'test/record_one_test.dart'],
        [flow('one', {test_command})],
      ),
      [`one: the test_command names no test file of the flow that exists: ${test_command}`],
    );
});

test('mounted takes the test file of a flow whose id holds record, and still drops its record test', () => {
  const files = {
    ...flutterApp,
    'a2ui-e2e/record_expense.spec.ts': '',
    'a2ui-e2e/record_expense.record.spec.ts': '',
    'test/record_expense_test.dart': '',
    'test/record_record_expense_test.dart': '',
  };
  const changed = ['lib/ui/home.dart'];
  const added = [
    'lib/ui/assistant/host.dart',
    'lib/ui/assistant/panel.dart',
    ...Object.keys(files),
  ];
  for (const test_command of [
    'node ../../.yarn/releases/yarn-4.17.1.cjs run test:a2ui a2ui-e2e/record_expense.spec.ts',
    'flutter test test/record_expense_test.dart',
  ])
    assert.deepEqual(mount(files, changed, added, [flow('record_expense', {test_command})]), []);
  for (const test_command of [
    'npx playwright test a2ui-e2e/record_expense.record.spec.ts',
    'flutter test test/record_record_expense_test.dart',
  ])
    assert.deepEqual(mount(files, changed, added, [flow('record_expense', {test_command})]), [
      `record_expense: the test_command names no test file of the flow that exists: ${test_command}`,
    ]);
});

test('mounted takes a test path relative to the folder of a leading cd, also one above the app root', () => {
  const changed = ['lib/ui/home.dart'];
  const added = ['lib/ui/assistant/host.dart', 'lib/ui/assistant/panel.dart'];
  const files = {...flutterApp, 'e2e/tests/one_flow.spec.ts': '', 'a2ui-e2e/one.spec.ts': ''};
  assert.deepEqual(
    mount(files, changed, added, [
      flow('one', {test_command: 'cd e2e && npx playwright test tests/one_flow.spec.ts'}),
    ]),
    [],
  );
  const test_command = 'cd e2e && npx playwright test tests/one_x_flow.spec.ts';
  assert.deepEqual(mount(files, changed, added, [flow('one', {test_command})]), [
    `one: the test_command names no test file of the flow that exists: ${test_command}`,
  ]);
  const root = '/repo/packages/web';
  // The check runs in the app root, so the file system resolves ../.. from there.
  const read = file => files[path.relative(root, path.resolve(root, file))];
  assert.deepEqual(
    mountProblems(
      [
        flow('one', {
          test_command:
            'cd ../.. && node .yarn/releases/yarn-4.17.1.cjs playwright test packages/web/a2ui-e2e/one.spec.ts',
        }),
      ],
      changed,
      added,
      read,
    ),
    [],
  );
});

test('mounted outside a git clone fails with the git error', () => {
  const result = cli(app(), 'mounted');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /git rev-list --max-parents=0 HEAD failed/);
});
