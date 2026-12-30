#!/usr/bin/env node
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
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const BLUEPRINT = 'a2ui.blueprint.json';
const RUNS = 3;
const schema = JSON.parse(
  fs.readFileSync(new URL('./blueprint.schema.json', import.meta.url), 'utf8'),
);

function stop(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function typeOf(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function check(value, rule, at, errors) {
  if (rule.$ref) rule = schema.$defs[rule.$ref.split('/').pop()];
  const name = at || BLUEPRINT;
  if (rule.enum && !rule.enum.includes(value)) {
    errors.push(`${name} is ${JSON.stringify(value)}. Use one of: ${rule.enum.join(', ')}.`);
    return;
  }
  const type = typeOf(value);
  if (rule.type && rule.type !== type) {
    errors.push(`${name} must be of type ${rule.type}, not ${type}.`);
    return;
  }
  if (type === 'string') {
    if (value.length < (rule.minLength ?? 0)) errors.push(`${name} is empty.`);
    else if (rule.pattern && !new RegExp(rule.pattern).test(value)) {
      errors.push(`${name} is ${JSON.stringify(value)}, which does not match ${rule.pattern}.`);
    }
  }
  if (
    type === 'integer' &&
    (value < (rule.minimum ?? -Infinity) || value > (rule.maximum ?? Infinity))
  ) {
    errors.push(`${name} is ${value}. It must be from ${rule.minimum} to ${rule.maximum}.`);
  }
  if (type === 'array') {
    if (value.length < (rule.minItems ?? 0) || value.length > (rule.maxItems ?? Infinity)) {
      errors.push(
        `${name} has ${value.length} items. It must have ${rule.minItems ?? 0} to ${rule.maxItems ?? 'any number of'}.`,
      );
    }
    if (rule.items) value.forEach((item, i) => check(item, rule.items, `${name}[${i}]`, errors));
  }
  if (type === 'object') {
    for (const key of rule.required ?? []) {
      if (!(key in value)) errors.push(`${name} has no "${key}".`);
    }
    if (Object.keys(value).length < (rule.minProperties ?? 0)) errors.push(`${name} is empty.`);
    for (const [key, item] of Object.entries(value)) {
      const path = at ? `${at}.${key}` : key;
      if (rule.properties?.[key]) check(item, rule.properties[key], path, errors);
      else if (rule.additionalProperties === false)
        errors.push(`${name} has an unknown field "${key}".`);
      else if (rule.additionalProperties) check(item, rule.additionalProperties, path, errors);
    }
  }
}

function load() {
  if (!fs.existsSync(BLUEPRINT))
    stop(`No ${BLUEPRINT} in this folder. Run this from the app root.`);
  let blueprint;
  try {
    blueprint = JSON.parse(fs.readFileSync(BLUEPRINT, 'utf8'));
  } catch (error) {
    stop(`${BLUEPRINT} is not valid JSON: ${error.message}`);
  }
  const errors = [];
  check(blueprint, schema, '', errors);
  if (errors.length === 0) {
    const ids = blueprint.flows.map(flow => flow.id);
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i)))
      errors.push(`The flow id ${id} is used twice.`);
    blueprint.flows.forEach((flow, i) => {
      if (flow.status === 'success' && !('fixture' in flow))
        errors.push(`flows[${i}] has the status success and no "fixture" (live or hand).`);
    });
  }
  if (errors.length > 0) stop(`${BLUEPRINT} is not valid:\n- ${errors.join('\n- ')}`);
  return blueprint;
}

function tailOf(output) {
  return output
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .filter(line => line.trim())
    .slice(-30)
    .join('\n');
}

// A success status does not count by itself. Each flow passes only when its status is success and its test passes three runs in a row here.
function run() {
  const blueprint = load();
  // A test run must never reach a model with the user's key.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.endsWith('_KEY')),
  );
  const timeout = Number(process.env.A2UI_EVAL_FLOW_TIMEOUT_MIN ?? 30) * 60_000;
  let failed = 0;
  for (const flow of blueprint.flows) {
    if (flow.status !== 'success') {
      console.log(`${flow.id}: status is ${flow.status}`);
      failed++;
      continue;
    }
    for (let i = 1; i <= RUNS; i++) {
      const result = spawnSync(flow.test_command, {
        shell: true,
        env,
        encoding: 'utf8',
        maxBuffer: 1 << 28,
        timeout,
      });
      const exitCode = result.status ?? 1;
      console.log(`${flow.id} run ${i} of ${RUNS}: exit ${exitCode}`);
      if (exitCode !== 0) {
        console.log(
          tailOf(`${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error?.message ?? ''}`),
        );
        failed++;
        break;
      }
    }
  }
  process.exit(failed === 0 ? 0 : 1);
}

// The React format keeps the streamed events of the model endpoint, the Flutter format the text chunks. Chunks split words, so the chunks of a reply are joined before a search.
export const replyText = fixture =>
  (fixture.replies ?? fixture.responses)
    .map(reply =>
      reply
        .map(chunk =>
          typeof chunk === 'string'
            ? chunk
            : (chunk.candidates?.[0]?.content?.parts ?? [])
                .filter(part => !part.thought)
                .map(part => part.text ?? '')
                .join(''),
        )
        .join(''),
    )
    .join('\n');

export function fixtureProblems(flows, files, read) {
  return flows
    .filter(flow => flow.status === 'success')
    .flatMap(flow => {
      const found = files.filter(f => path.basename(f) === `${flow.id}.json`);
      if (found.length === 0) return [`${flow.id}: no file ${flow.id}.json.`];
      const missing = found.map(file => {
        let text;
        try {
          text = replyText(JSON.parse(read(file)));
        } catch (error) {
          return `${file} is not a fixture: ${error.message}`;
        }
        // An Express reply writes a component as `name = Component(...)`.
        const absent = flow.expected_surface.filter(
          name => !new RegExp(`\\b${name}\\(`).test(text),
        );
        return absent.length && `${file}: no reply holds ${absent.join(', ')}.`;
      });
      // Each file of that name must hold the surface, so a stale copy cannot pass in place of the fixture.
      const bad = missing.filter(Boolean);
      return bad.length ? [`${flow.id}: ${bad.join(' ')}`] : [];
    });
}

const SOURCE = /\.(dart|[cm]?[jt]sx?)$/;
const TEST = /(^|\/)(test|tests|testing|e2e|integration_test|__tests__)\/|[._](spec|test)\.[^/]+$/;
const RENDERER = /package:a2ui_flutter\/|['"]@a2ui\/react['"/]/;

// Node resolves a # specifier through the imports map of package.json: an exact key first, then the * pattern with the longest prefix.
function aliasTargets(text, aliases) {
  return [...text.matchAll(/['"](#[^'"\s]+)['"]/g)].flatMap(([, spec]) => {
    const key =
      spec in aliases
        ? spec
        : Object.keys(aliases)
            .filter(k => k.includes('*'))
            .sort((a, b) => b.indexOf('*') - a.indexOf('*'))
            .find(k => {
              const [prefix, suffix] = k.split('*');
              return spec.startsWith(prefix) && spec.endsWith(suffix);
            });
    if (!key) return [];
    const [prefix, suffix] = key.split('*');
    const star = spec.slice(prefix.length, spec.length - (suffix?.length ?? 0));
    const target = aliases[key];
    return (typeof target === 'string' ? [target] : Object.values(target ?? {}))
      .filter(t => typeof t === 'string')
      .map(t => path.normalize(t.replace('*', star)));
  });
}

function importsOf(from, text, files, aliases) {
  const targets = aliasTargets(text, aliases);
  const reachesRoot = [...text.matchAll(/['"](\.[^'"\s]*)['"]/g)].some(([, spec]) =>
    /^(\.\/?|index(\.\w+)?)$/.test(path.join(path.dirname(from), spec)),
  );
  return files.filter(file => {
    const parts = file.replace(/\.[^./]+$/, '').split('/');
    const isIndex = parts.at(-1) === 'index';
    // The app root has no folder name to search for, so the import path itself must resolve to the root.
    if (isIndex && parts.length === 1) return targets.includes(file) || reachesRoot;
    const stem = (isIndex ? parts.at(-2) : parts.at(-1)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A path import ends in /<stem> or /<folder>/index, and a Dart import of the same folder is '<stem>.dart'.
    return (
      targets.includes(file) ||
      new RegExp(
        `['"]([^'"\\s]*/${stem}${isIndex ? '(/index)?' : ''}(\\.\\w+)?|${stem}\\.\\w+)['"]`,
      ).test(text)
    );
  });
}

export function mountProblems(flows, changed, added, read) {
  const problems = [];
  const aliases = JSON.parse(read('package.json') ?? '{}').imports ?? {};
  const appChanged = changed.filter(f => SOURCE.test(f) && !TEST.test(f) && read(f) !== undefined);
  const appAdded = added.filter(f => SOURCE.test(f) && !TEST.test(f) && read(f) !== undefined);
  if (![...appChanged, ...appAdded].some(f => RENDERER.test(read(f)))) {
    problems.push(
      'No app source outside the test folders imports the A2UI renderer (@a2ui/react or package:a2ui_flutter).',
    );
  } else {
    const reached = new Set(appChanged);
    for (const file of reached)
      for (const next of importsOf(file, read(file), appAdded, aliases)) reached.add(next);
    if (![...reached].some(f => RENDERER.test(read(f))))
      problems.push(
        `No file that the app had before the trial reaches the A2UI renderer through its imports. Changed app files: ${appChanged.join(', ') || 'none'}.`,
      );
  }
  const files = [...changed, ...added];
  for (const flow of flows.filter(flow => flow.status === 'success')) {
    // A script of a workspace runs in the app root also after a cd, so a path can be relative to either folder.
    const folder = flow.test_command.match(/^\s*cd\s+(['"]?)([^'"\s]+)\1\s*&&/)?.[2] ?? '.';
    const tests = (flow.test_command.match(/[\w@./-]+\.(?:dart|[cm]?[jt]sx?)\b/g) ?? []).filter(
      f =>
        path.basename(f).includes(flow.id) &&
        // A flow id can hold the word record, as in record_expense.
        !path.basename(f).replace(flow.id, '').includes('record') &&
        (read(path.join(folder, f)) !== undefined ||
          read(path.normalize(f)) !== undefined ||
          // A bare file name is a filter of the test runner, so a file of that name in any folder counts.
          (!f.includes('/') &&
            files.some(file => path.basename(file) === f && read(file) !== undefined))),
    );
    if (tests.length === 0)
      problems.push(
        `${flow.id}: the test_command names no test file of the flow that exists: ${flow.test_command}`,
      );
  }
  return problems;
}

function readFile(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function walk(dir, prefix = '') {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const rel = prefix + entry.name;
    if (!entry.isDirectory()) return [rel];
    return ['node_modules', '.git', '.dart_tool', 'build', 'dist'].includes(entry.name)
      ? []
      : walk(path.join(dir, entry.name), `${rel}/`);
  });
}

function git(...args) {
  const result = spawnSync('git', args, {encoding: 'utf8', maxBuffer: 1 << 28});
  if (result.status !== 0) stop(`git ${args.join(' ')} failed:\n${result.stderr}`);
  return result.stdout.split('\n').filter(Boolean);
}

function report(problems, ok) {
  if (problems.length > 0) stop(`- ${problems.join('\n- ')}`);
  console.log(ok);
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  const placements = schema.$defs.flow.properties.placement.enum;
  if (command === 'fixtures') {
    report(
      fixtureProblems(load().flows, walk('.'), readFile),
      'The fixture of each success flow holds its expected_surface.',
    );
  } else if (command === 'mounted') {
    const flows = load().flows;
    // The runner clones with depth 1, so the root commit is the commit of the case, also after the agent commits.
    const base = git('rev-list', '--max-parents=0', 'HEAD').at(-1);
    const diff = filter =>
      git('diff', '--name-only', '--relative', `--diff-filter=${filter}`, base);
    const added = [...diff('A'), ...git('ls-files', '--others', '--exclude-standard')];
    report(
      mountProblems(flows, diff('M'), added, readFile),
      'The app reaches the A2UI renderer, and each success flow has its test file.',
    );
  } else if (command === 'placements') {
    if (args.length !== 3 || !args.every(p => placements.includes(p)))
      stop(
        `Usage: node check-blueprint.mjs placements <p1> <p2> <p3>\nUse: ${placements.join(', ')}.`,
        2,
      );
    const found = load()
      .flows.map(flow => flow.placement)
      .sort();
    if (found.join() !== [...args].sort().join())
      stop(`The flows must have the placements ${args.join(', ')}. They have ${found.join(', ')}.`);
    console.log(`The placements match: ${found.join(', ')}.`);
  } else if (command === 'validate') {
    load();
    console.log(`${BLUEPRINT} is valid.`);
  } else if (command === 'run') {
    run();
  } else {
    stop(
      'Usage: node check-blueprint.mjs validate | run | fixtures | mounted | placements <p1> <p2> <p3>\nRun it from the app root.',
      2,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
