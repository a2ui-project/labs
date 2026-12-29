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

import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// pass^3 is the chance that 3 trials, picked from the valid trials of a cell, all pass: C(passed, 3) / C(trials, 3). With 3 trials it is 1 only when all 3 pass. With fewer than 3 trials it has no value.
const choose3 = n => (n * (n - 1) * (n - 2)) / 6;

export function metrics(results) {
  const groups = new Map();
  for (const r of [...results].sort((a, b) => a.started.localeCompare(b.started))) {
    const key = [r.agent, r.model, r.skill_version, r.case, Boolean(r.unpinned)].join('\u0000');
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()]
    .map(all => [all, all.filter(r => !r.invalid)])
    .filter(([, trials]) => trials.length > 0)
    .map(([all, trials]) => {
      const passed = trials.filter(t => t.pass).length;
      return {
        agent: trials[0].agent,
        case: trials[0].case,
        unpinned: Boolean(trials[0].unpinned),
        agent_version: trials[0].agent_version,
        model: trials[0].model,
        skill_version: trials[0].skill_version,
        trials: trials.length,
        invalid: all.length - trials.length,
        passed,
        pass_at_1: passed / trials.length,
        pass_3: trials.length < 3 ? null : choose3(passed) / choose3(trials.length),
        minutes: trials.map(t => t.minutes),
        cost_usd: trials.map(t => t.cost_usd?.toFixed(2) ?? 'n/a'),
        tokens: trials.map(t =>
          t.tokens ? Object.values(t.tokens).reduce((sum, n) => sum + n, 0) : 'n/a',
        ),
        fixtures: trials.map(t => (t.fixtures ? `${t.fixtures.live}/${t.fixtures.hand}` : 'n/a')),
        sdk_versions: [
          ...new Set(
            trials
              .filter(t => t.sdk_versions)
              .map(t =>
                Object.entries(t.sdk_versions)
                  .map(([name, version]) => `${name} ${version}`)
                  .join(', '),
              ),
          ),
        ],
        failed: trials.flatMap((t, i) =>
          t.conditions.filter(c => c.exit !== 0).map(c => `trial ${i + 1}: ${c.id}`),
        ),
      };
    });
}

export function markdown(rows) {
  const lines = [
    '| Agent | Model | Skill | Case | Valid trials | pass@1 | pass^3 | Minutes | Cost (USD) | Tokens | Fixtures live/hand | SDK versions | Failed conditions |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(
      r =>
        `| ${r.agent} (${r.agent_version}) | ${r.model} | ${r.skill_version} | ${r.case}${r.unpinned ? ' (unpinned)' : ''} | ${r.trials}${r.invalid ? ` (${r.invalid} invalid)` : ''} | ${r.passed}/${r.trials} | ${r.pass_3?.toFixed(2) ?? 'n/a'} | ${r.minutes.join(', ')} | ${r.cost_usd.join(', ')} | ${r.tokens.join(', ')} | ${r.fixtures.join(', ')} | ${r.sdk_versions.join(' / ') || 'n/a'} | ${r.failed.join('; ') || 'none'} |`,
    ),
  ];
  for (const agent of new Set(rows.map(r => r.agent))) {
    const cases = rows.filter(r => r.agent === agent && r.pass_3 !== null);
    if (cases.length)
      lines.push(
        '',
        `pass^3 of ${agent} is 1 in ${cases.filter(r => r.pass_3 === 1).length} of ${cases.length} cases.`,
      );
  }
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2];
  if (!root) {
    console.error('Usage: node report.mjs <dir with one folder per trial>');
    process.exit(2);
  }
  const results = fs
    .readdirSync(root)
    .map(name => path.join(root, name, 'result.json'))
    .filter(file => fs.existsSync(file))
    .map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  console.log(markdown(metrics(results)));
  for (const r of results.filter(r => r.invalid))
    console.log(`\nNot counted: ${r.agent} on ${r.case}, ${r.minutes} min: ${r.invalid}.`);
}
