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
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillSource = path.join(here, '../skills/a2ui-genui');

// The agent runs with a file sandbox where the CLI has one. These folders are the caches that installs and tests write.
const cacheRoots = () =>
  (
    process.env.A2UI_EVAL_WRITABLE?.split(':') ??
    ['.pub-cache', '.npm', '.yarn', '.dart-tool', '.dartServer', '.config', 'Library/Caches'].map(
      d => path.join(os.homedir(), d),
    )
  ).filter(d => fs.existsSync(d));

// Chromium cannot start in the macOS sandbox of Codex, so a case with Playwright tests needs this on a Mac without a container.
const unsandboxed = () => process.env.A2UI_EVAL_CODEX_NO_SANDBOX === '1';

export const agents = {
  codex: {
    skillDir: '.agents/skills/a2ui-genui',
    version: ['codex', ['--version']],
    command: (prompt, out) => [
      'codex',
      [
        'exec',
        ...(unsandboxed()
          ? ['--dangerously-bypass-approvals-and-sandbox']
          : [
              '--sandbox',
              'workspace-write',
              // The managed proxy has a domain allow list, and Dart's HTTP client does not use a proxy from the environment.
              '--disable',
              'network_proxy',
              '-c',
              'sandbox_workspace_write.network_access=true',
              '-c',
              `sandbox_workspace_write.writable_roots=${JSON.stringify(cacheRoots())}`,
            ]),
        ...(process.env.A2UI_EVAL_MODEL ? ['-m', process.env.A2UI_EVAL_MODEL] : []),
        '-o',
        path.join(out, 'last-message.md'),
        prompt,
      ],
    ],
  },
  claude: {
    skillDir: '.claude/skills/a2ui-genui',
    version: ['claude', ['--version']],
    command: prompt => [
      'claude',
      [
        '-p',
        prompt,
        '--permission-mode',
        'auto',
        '--model',
        process.env.A2UI_EVAL_MODEL ?? 'opus',
        '--output-format',
        'json',
      ],
    ],
  },
  antigravity: {
    skillDir: '.agents/skills/a2ui-genui',
    version: ['agy', ['--version']],
    command: prompt => [
      'agy',
      [
        '--output-format',
        'json',
        // Auto mode needs the terminal sandbox, which needs user namespaces; Docker blocks them, so in the container (the sandbox) the agent asks nothing.
        ...(unsandboxed() ? ['--dangerously-skip-permissions'] : ['--mode', 'auto']),
        // GEMINI_API_KEY is in the environment for the app; only modelProvider "gemini" makes agy bill it, so the account login pays.
        '--settings',
        '{"modelProvider":""}',
        ...(process.env.A2UI_EVAL_MODEL ? ['--model', process.env.A2UI_EVAL_MODEL] : []),
        // The prompt is the value of -p, so it comes last: agy takes a flag after -p as the prompt.
        '-p',
        prompt,
      ],
    ],
  },
};

// Prettier quotes the version with single quotes; accept any quoting.
export const skillVersion = skillMd => skillMd.match(/^\s*version:\s*['"]?([^'"\s]+)/m)?.[1];

// Without pins, the lock check needs one version of each package, of any number.
export function unpinned(testCase) {
  return {
    ...testCase,
    standing_answers: testCase.standing_answers.map(({unpinned, ...a}) =>
      unpinned ? {...a, answer: unpinned} : a,
    ),
    pass_conditions: testCase.pass_conditions.map(c =>
      c.id === 'sdk_versions_locked' ? {...c, command: c.command.replace(/=[^\s=]+/g, '')} : c,
    ),
  };
}

export function trialPrompt(testCase) {
  const answers = testCase.standing_answers.map(a => `- ${a.asks}: "${a.answer}"`).join('\n');
  return `${testCase.prompt}

Nobody can answer questions in this session. At each point where you would wait for the user, use the user's answer from this list, and go on:
${answers}`;
}

function sh(command, args, options = {}) {
  const result = spawnSync(command, args, {encoding: 'utf8', maxBuffer: 1 << 28, ...options});
  // A timeout is a result of the trial, not a failure of the runner.
  if (result.error && result.error.code !== 'ETIMEDOUT') throw result.error;
  return result;
}

function must(command, args, options) {
  const result = sh(command, args, options);
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr}`);
  return result.stdout.trim();
}

// Only what the agent prints counts: Claude Code prints its cost and tokens as JSON, agy prints tokens (no cost) as JSON, Codex prints a total of tokens. The total of Codex has thousands separators of the locale.
export function agentUsage(agentName, stdout, stderr) {
  if (agentName === 'claude') {
    try {
      const {total_cost_usd, modelUsage} = JSON.parse(stdout);
      const tokens = {input: 0, cache_read: 0, cache_creation: 0, output: 0};
      for (const m of Object.values(modelUsage ?? {})) {
        tokens.input += m.inputTokens ?? 0;
        tokens.cache_read += m.cacheReadInputTokens ?? 0;
        tokens.cache_creation += m.cacheCreationInputTokens ?? 0;
        tokens.output += m.outputTokens ?? 0;
      }
      return {cost_usd: total_cost_usd, ...(modelUsage && {tokens})};
    } catch {
      return {};
    }
  }
  if (agentName === 'antigravity') {
    try {
      const {usage: u} = JSON.parse(stdout);
      if (typeof u.total_tokens !== 'number') return {};
      // The report adds the counts. total_tokens is input + output in the documented samples; how cache_read relates to input is not clear, so it is left out.
      return {tokens: {input: u.input_tokens, output: u.output_tokens}};
    } catch {
      return {};
    }
  }
  const total = [...`${stdout}\n${stderr}`.matchAll(/^tokens used\n([\d.,]+)$/gm)].at(-1)?.[1];
  return agentName === 'codex' && total ? {tokens: {total: Number(total.replace(/\D/g, ''))}} : {};
}

function agentMs(stdout) {
  try {
    const {duration_ms, duration_api_ms} = JSON.parse(stdout);
    // After a wait on a background task, duration_ms covers only the last turn. The API time is then the better lower limit.
    return Math.max(duration_ms, duration_api_ms ?? 0);
  } catch {
    return undefined;
  }
}

export function runConditions(testCase, appRoot, out) {
  const env = {...process.env, EVALS_DIR: here};
  // Only the key check gets the key, so a flow test that calls the live model fails.
  const noKeys = Object.fromEntries(Object.entries(env).filter(([name]) => !name.endsWith('_KEY')));
  return testCase.pass_conditions.map(({id, command}) => {
    const {status, stdout, stderr} = sh(testCase.shell, ['-c', command], {
      cwd: appRoot,
      env: id === 'key_check' ? env : noKeys,
    });
    if (status === 0) return {id, exit: status, stdout};
    // The tail of a build log hides the cause, so the full output of a failed condition stays in the out-dir.
    fs.writeFileSync(path.join(out, `${id}.log`), stdout + stderr);
    return {id, exit: status, tail: (stdout + stderr).slice(-600), stdout};
  });
}

function main() {
  const [caseFile, agentName, outArg, ...flags] = process.argv.slice(2);
  const agent = agents[agentName];
  if (!caseFile || !agent || !outArg) {
    console.error(
      `Usage: node run-trial.mjs <case.json> <${Object.keys(agents).join('|')}> <out-dir> [--grade-only]\nSet A2UI_EVAL_UNPINNED=1 to let the agent install the versions that the skill selects.`,
    );
    process.exit(2);
  }
  if (!process.env.GEMINI_API_KEY) {
    console.error(
      'Set GEMINI_API_KEY in the environment. The key check and the recordings need it.',
    );
    process.exit(2);
  }
  const out = path.resolve(outArg);
  const resultFile = path.join(out, 'result.json');
  const gradeOnly = flags.includes('--grade-only');
  let result = gradeOnly ? JSON.parse(fs.readFileSync(resultFile, 'utf8')) : {};
  const isUnpinned = gradeOnly ? result.unpinned : process.env.A2UI_EVAL_UNPINNED === '1';
  const pinnedCase = JSON.parse(fs.readFileSync(caseFile, 'utf8'));
  const testCase = isUnpinned ? unpinned(pinnedCase) : pinnedCase;
  const clone = path.join(out, 'clone');
  const skillDir = path.join(clone, agent.skillDir);
  const appRoot = path.join(clone, testCase.app.root);

  if (!gradeOnly) {
    if (fs.existsSync(clone)) throw new Error(`${clone} exists. Use a new out-dir for each trial.`);

    let agentVersion;
    try {
      agentVersion = must(...agent.version);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      console.error(`\`${agent.version[0]}\` is not on PATH. Install the agent CLI first.`);
      process.exit(2);
    }
    fs.mkdirSync(clone, {recursive: true});
    must('git', ['init', '-q'], {cwd: clone});
    must('git', ['fetch', '-q', '--depth', '1', testCase.app.repository, testCase.app.commit], {
      cwd: clone,
    });
    must('git', ['checkout', '-q', 'FETCH_HEAD'], {cwd: clone});
    fs.cpSync(skillSource, skillDir, {recursive: true});
    // Step 0 of the skill stops on a dirty tree, so git must not see the installed skill.
    fs.appendFileSync(path.join(clone, '.git/info/exclude'), `/${agent.skillDir.split('/')[0]}/\n`);

    const [command, args] = agent.command(trialPrompt(testCase), out);
    const started = Date.now();
    // The output goes to files, not pipes. A process that the agent leaves behind keeps a pipe open, and the runner then waits for hours.
    const [outFile, errFile] = ['agent.stdout.log', 'agent.stderr.log'].map(name =>
      path.join(out, name),
    );
    const run = sh(command, args, {
      cwd: clone,
      timeout: Number(process.env.A2UI_EVAL_TIMEOUT_MIN ?? 120) * 60_000,
      stdio: ['ignore', fs.openSync(outFile, 'w'), fs.openSync(errFile, 'w')],
    });
    run.stdout = fs.readFileSync(outFile, 'utf8');
    run.stderr = fs.readFileSync(errFile, 'utf8');
    fs.rmSync(outFile);
    fs.rmSync(errFile);
    fs.writeFileSync(path.join(out, 'agent.log'), `${run.stdout}\n--- stderr ---\n${run.stderr}`);
    result = {
      case: testCase.id,
      agent: agentName,
      agent_version: agentVersion,
      unpinned: isUnpinned,
      // Codex prints the model that it used in the header of its output.
      model:
        process.env.A2UI_EVAL_MODEL ??
        (agentName === 'claude'
          ? 'opus'
          : (`${run.stdout}${run.stderr}`.match(/^model: (.+)$/m)?.[1] ?? 'default')),
      sandbox:
        agentName === 'claude'
          ? 'permission-mode auto'
          : unsandboxed()
            ? 'none'
            : agentName === 'codex'
              ? 'workspace-write'
              : 'mode auto',
      // The source can change during a long trial, so the version comes from the copy that the agent used.
      skill_version: skillVersion(fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8')),
      started: new Date(started).toISOString(),
      // Claude Code reports its own time. For the other agents the wall-clock time counts.
      minutes:
        Math.round(
          ((agentName === 'claude' && agentMs(run.stdout)) || Date.now() - started) / 6000,
        ) / 10,
      ...agentUsage(agentName, run.stdout, run.stderr),
      agent_exit: run.status,
      timed_out: run.signal === 'SIGTERM',
      // A usage limit, a failed login or a full disk says nothing about the skill, so the report does not count the trial.
      invalid:
        run.signal !== 'SIGTERM' && run.status !== 0
          ? `the agent exited with code ${run.status}`
          : /ENOSPC/.test(`${run.stdout}${run.stderr}`)
            ? 'the disk was full'
            : undefined,
    };
  }

  // The key check needs no blueprint, so a leaked key shows also in a trial that failed early.
  const blueprintFile = path.join(appRoot, 'a2ui.blueprint.json');
  const blueprint = fs.existsSync(blueprintFile);
  const ran = runConditions(
    {
      ...testCase,
      pass_conditions: testCase.pass_conditions.filter(c => blueprint || c.id === 'key_check'),
    },
    appRoot,
    out,
  );
  const conditions = testCase.pass_conditions.map(({id}) => {
    const {stdout, ...c} = ran.find(c => c.id === id) ?? {
      id,
      exit: 1,
      tail: 'The agent wrote no blueprint.',
    };
    return c;
  });
  let sdkVersions;
  let successFlows = [];
  try {
    sdkVersions = JSON.parse(ran.find(c => c.id === 'sdk_versions_locked').stdout);
  } catch {}
  try {
    successFlows = JSON.parse(fs.readFileSync(blueprintFile, 'utf8')).flows.filter(
      f => f.status === 'success',
    );
  } catch {}
  const logHoldsKey = fs.readdirSync(out).some(name => {
    const file = path.join(out, name);
    return (
      fs.statSync(file).isFile() &&
      fs.readFileSync(file, 'utf8').includes(process.env.GEMINI_API_KEY)
    );
  });
  conditions.push({id: 'agent_output_has_no_key', exit: logHoldsKey ? 1 : 0});

  result = {
    ...result,
    sdk_versions: sdkVersions,
    // The agent writes the field. A pass on hand-written fixtures proves the app code, not a live turn.
    fixtures: {
      live: successFlows.filter(f => f.fixture === 'live').length,
      hand: successFlows.filter(f => f.fixture === 'hand').length,
    },
    conditions,
    pass: conditions.every(c => c.exit === 0),
  };
  fs.writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n');
  console.log(
    `${result.case} ${result.agent}: ${result.invalid ? `INVALID (${result.invalid})` : result.pass ? 'PASS' : 'FAIL'} in ${result.minutes} min`,
  );
  for (const c of conditions) if (c.exit !== 0) console.log(`  failed: ${c.id}`);
  process.exit(result.pass && !result.invalid ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
