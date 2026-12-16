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

import '../contracts/jotboard_catalog_schema.dart';
import '../data/local_notebook_repository.dart';
import '../models/notebook_models.dart';

/// Routes A2UI `onAction` events back into [LocalNotebookRepository] or UI callbacks.
final class SurfaceActionHandler {
  SurfaceActionHandler({
    required this.repository,
    required this.onNotebookMutated,
    required this.onOpenCapture,
  });

  final LocalNotebookRepository repository;
  final void Function(Notebook updatedNotebook) onNotebookMutated;
  final void Function(NoteKind preferredKind) onOpenCapture;

  Future<void> handleAction({
    required String notebookId,
    required String actionName,
    required Map<String, Object?> context,
  }) async {
    switch (actionName) {
      case JotBoardActions.toggleTask:
        final taskId = context['taskId'] as String?;
        final done = context['done'] as bool?;
        if (taskId != null && done != null) {
          final updated = await repository.updateTaskStatus(
            notebookId,
            taskId,
            done,
          );
          onNotebookMutated(updated);
        }

      case JotBoardActions.toggleAssignment:
        final assignmentId = context['assignmentId'] as String?;
        final done = context['done'] as bool?;
        if (assignmentId != null && done != null) {
          final updated = await repository.updateAssignmentStatus(
            notebookId,
            assignmentId,
            done,
          );
          onNotebookMutated(updated);
        }

      case JotBoardActions.addExpense:
        onOpenCapture(NoteKind.image);

      case JotBoardActions.addItem:
      case JotBoardActions.openCapture:
        onOpenCapture(NoteKind.text);
    }
  }
}
