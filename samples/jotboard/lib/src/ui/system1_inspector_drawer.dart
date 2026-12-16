// Copyright 2026 Google LLC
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

import 'package:material_ui/material_ui.dart';

import '../contracts/decision_backend.dart';
import '../models/decision_models.dart';

/// Collapsible System 1 Inspector drawer showing latency, evaluated block gates,
/// salience scores, and active backend diagnostics for live keynote proof.
class System1InspectorDrawer extends StatelessWidget {
  const System1InspectorDrawer({
    super.key,
    required this.trace,
    required this.deviceSignals,
    required this.componentCount,
  });

  final DecisionTrace? trace;
  final DeviceSignals deviceSignals;
  final int componentCount;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.65,
      maxChildSize: 0.9,
      minChildSize: 0.35,
      builder: (context, scrollController) {
        return ListView(
          controller: scrollController,
          padding: const EdgeInsets.all(20),
          children: [
            Row(
              children: [
                Icon(Icons.psychology_alt_outlined, color: scheme.primary),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'System 1 Inspector',
                    style: theme.textTheme.titleLarge,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                const SizedBox(width: 8),
                Chip(
                  visualDensity: VisualDensity.compact,
                  label: Text(
                    deviceSignals.airplaneMode ? 'Airplane Mode' : 'Local',
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            if (trace == null)
              const Text(
                'Open Smart View on a non-empty notebook to inspect System 1.',
              )
            else ...[
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  Chip(label: Text('Latency: ${trace!.latencyMs} ms')),
                  Chip(label: Text('Archetype: ${trace!.archetype}')),
                  Chip(label: Text('Components: $componentCount')),
                  if (trace!.cacheHit)
                    const Chip(label: Text('Plan Cache Hit')),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                'Backend: ${trace!.backendName} (${trace!.modelId})',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
              Text(
                'ML Kit Decisions: ${deviceSignals.decisionApiStatus} · '
                '@Generable: ${deviceSignals.structuredOutputAvailable ? 'Ready' : 'Fallback'}',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
              const Divider(height: 24),
              Text(
                'Block Gate Decisions (21-Q Batch)',
                style: theme.textTheme.titleSmall,
              ),
              const SizedBox(height: 8),
              for (final rec in trace!.blockRecords)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(
                    rec.included ? Icons.check_circle : Icons.cancel_outlined,
                    color: rec.included ? scheme.primary : scheme.outline,
                    size: 20,
                  ),
                  title: Text(rec.block.name),
                  subtitle: Text(
                    rec.included
                        ? 'p=${rec.gateProbability.toStringAsFixed(2)} >= ${rec.threshold.toStringAsFixed(2)} · salience=${rec.salienceScore.toStringAsFixed(0)}/5'
                        : rec.exclusionReason ?? 'Pruned',
                  ),
                ),
            ],
          ],
        );
      },
    );
  }
}
