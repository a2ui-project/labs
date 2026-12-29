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

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../models/decision_models.dart';
import '../models/notebook_models.dart';

/// Displays the compiled A2UI smart dashboard, empty state, or explicit error.
class SmartDashboardView extends StatelessWidget {
  const SmartDashboardView({
    super.key,
    required this.notebook,
    required this.isLoading,
    required this.surface,
    required this.error,
    required this.onRetry,
    required this.onOpenCapture,
  });

  final Notebook notebook;
  final bool isLoading;
  final SurfaceModel<ComponentImplementation>? surface;
  final DecisionBackendException? error;
  final VoidCallback onRetry;
  final void Function(NoteKind preferredKind) onOpenCapture;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    if (error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Card(
            color: scheme.errorContainer,
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.error_outline,
                    size: 40,
                    color: scheme.onErrorContainer,
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'System 1 Decision Model Unavailable',
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: scheme.onErrorContainer,
                      fontWeight: FontWeight.bold,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    error!.message,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: scheme.onErrorContainer,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: onRetry,
                    icon: const Icon(Icons.refresh),
                    label: const Text('Retry'),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    if (notebook.notes.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.auto_awesome_outlined,
                size: 48,
                color: scheme.primary,
              ),
              const SizedBox(height: 12),
              Text(
                'No notes in ${notebook.title} yet',
                style: theme.textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Text(
                'Add a note, voice memo, or photo to compose an on-device dashboard.',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                children: [
                  FilledButton.icon(
                    onPressed: () => onOpenCapture(NoteKind.text),
                    icon: const Icon(Icons.edit_note),
                    label: const Text('Add note'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => onOpenCapture(NoteKind.image),
                    icon: const Icon(Icons.photo_camera_outlined),
                    label: const Text('Snap photo'),
                  ),
                ],
              ),
            ],
          ),
        ),
      );
    }

    if (isLoading && surface == null) {
      return const Center(child: CircularProgressIndicator());
    }

    if (surface == null) {
      return const SizedBox.shrink();
    }

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
      child: A2uiSurface(surface: surface!),
    );
  }
}
