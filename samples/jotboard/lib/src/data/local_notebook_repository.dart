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

import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

import '../models/notebook_models.dart';

/// Persists JotBoard notebooks and per-note extracted facts locally as JSON.
final class LocalNotebookRepository {
  LocalNotebookRepository({
    Future<Directory> Function()? directoryProvider,
    this.seedNotebooks = const [],
    this.inMemoryOnly = false,
  }) : _directoryProvider =
           directoryProvider ?? getApplicationDocumentsDirectory;

  final Future<Directory> Function() _directoryProvider;
  final List<Notebook> seedNotebooks;
  final bool inMemoryOnly;

  List<Notebook>? _cache;

  Future<File> _storeFile() async {
    final dir = await _directoryProvider();
    return File('${dir.path}/jotboard_notebooks.json');
  }

  Future<List<Notebook>> loadNotebooks() async {
    if (_cache != null) return List.unmodifiable(_cache!);
    if (inMemoryOnly) {
      _cache = List<Notebook>.of(seedNotebooks);
      return List.unmodifiable(_cache!);
    }
    final file = await _storeFile();
    if (!await file.exists()) {
      _cache = List<Notebook>.of(seedNotebooks);
      await _writeAtomic(_cache!);
      return List.unmodifiable(_cache!);
    }
    try {
      final raw = await file.readAsString();
      final decoded = jsonDecode(raw) as List<Object?>;
      _cache = decoded
          .whereType<Map<String, Object?>>()
          .map(Notebook.fromJson)
          .toList();
    } on Object {
      _cache = List<Notebook>.of(seedNotebooks);
      await _writeAtomic(_cache!);
    }
    return List.unmodifiable(_cache!);
  }

  Future<Notebook> saveNotebook(Notebook notebook) async {
    final notebooks = List<Notebook>.of(await loadNotebooks());
    final idx = notebooks.indexWhere((n) => n.id == notebook.id);
    if (idx >= 0) {
      notebooks[idx] = notebook;
    } else {
      notebooks.add(notebook);
    }
    _cache = notebooks;
    await _writeAtomic(notebooks);
    return notebook;
  }

  Future<Notebook> appendNote(String notebookId, NoteEntry note) async {
    final notebooks = List<Notebook>.of(await loadNotebooks());
    final idx = notebooks.indexWhere((n) => n.id == notebookId);
    if (idx < 0) {
      throw StateError('Unknown notebook id: $notebookId');
    }
    final updated = notebooks[idx].copyWith(
      notes: [...notebooks[idx].notes, note],
    );
    notebooks[idx] = updated;
    _cache = notebooks;
    await _writeAtomic(notebooks);
    return updated;
  }

  Future<Notebook> updateNote(String notebookId, NoteEntry updatedNote) async {
    final notebooks = List<Notebook>.of(await loadNotebooks());
    final idx = notebooks.indexWhere((n) => n.id == notebookId);
    if (idx < 0) {
      throw StateError('Unknown notebook id: $notebookId');
    }
    final updatedNotes = notebooks[idx].notes
        .map((n) => n.id == updatedNote.id ? updatedNote : n)
        .toList();
    final updated = notebooks[idx].copyWith(notes: updatedNotes);
    notebooks[idx] = updated;
    _cache = notebooks;
    await _writeAtomic(notebooks);
    return updated;
  }

  Future<Notebook> deleteNote(String notebookId, String noteId) async {
    final notebooks = List<Notebook>.of(await loadNotebooks());
    final idx = notebooks.indexWhere((n) => n.id == notebookId);
    if (idx < 0) {
      throw StateError('Unknown notebook id: $notebookId');
    }
    final updatedNotes = notebooks[idx].notes
        .where((n) => n.id != noteId)
        .toList();
    final updated = notebooks[idx].copyWith(notes: updatedNotes);
    notebooks[idx] = updated;
    _cache = notebooks;
    await _writeAtomic(notebooks);
    return updated;
  }

  Future<Notebook> updateTaskStatus(
    String notebookId,
    String taskId,
    bool done,
  ) async {
    final notebooks = List<Notebook>.of(await loadNotebooks());
    final idx = notebooks.indexWhere((n) => n.id == notebookId);
    if (idx < 0) {
      throw StateError('Unknown notebook id: $notebookId');
    }
    final updatedNotes = notebooks[idx].notes.map((note) {
      var changed = false;
      final tasks = note.facts.tasks.map((t) {
        if (t.id == taskId) {
          changed = true;
          return t.copyWith(done: done);
        }
        return t;
      }).toList();
      if (!changed) return note;
      return note.copyWith(
        facts: ExtractedFacts(
          amounts: note.facts.amounts,
          events: note.facts.events,
          options: note.facts.options,
          tasks: tasks,
          assignments: note.facts.assignments,
          constraints: note.facts.constraints,
        ),
      );
    }).toList();
    final updated = notebooks[idx].copyWith(notes: updatedNotes);
    notebooks[idx] = updated;
    _cache = notebooks;
    await _writeAtomic(notebooks);
    return updated;
  }

  Future<Notebook> updateAssignmentStatus(
    String notebookId,
    String assignmentId,
    bool done,
  ) async {
    final notebooks = List<Notebook>.of(await loadNotebooks());
    final idx = notebooks.indexWhere((n) => n.id == notebookId);
    if (idx < 0) {
      throw StateError('Unknown notebook id: $notebookId');
    }
    final updatedNotes = notebooks[idx].notes.map((note) {
      var changed = false;
      final assignments = note.facts.assignments.map((a) {
        if (a.id == assignmentId) {
          changed = true;
          return a.copyWith(done: done);
        }
        return a;
      }).toList();
      if (!changed) return note;
      return note.copyWith(
        facts: ExtractedFacts(
          amounts: note.facts.amounts,
          events: note.facts.events,
          options: note.facts.options,
          tasks: note.facts.tasks,
          assignments: assignments,
          constraints: note.facts.constraints,
        ),
      );
    }).toList();
    final updated = notebooks[idx].copyWith(notes: updatedNotes);
    notebooks[idx] = updated;
    _cache = notebooks;
    await _writeAtomic(notebooks);
    return updated;
  }

  Future<void> resetToSeeds() async {
    _cache = List<Notebook>.of(seedNotebooks);
    await _writeAtomic(_cache!);
  }

  Future<void> _writeAtomic(List<Notebook> notebooks) async {
    if (inMemoryOnly) return;
    final file = await _storeFile();
    await file.parent.create(recursive: true);
    final tmp = File('${file.path}.tmp');
    final encoded = jsonEncode(notebooks.map((n) => n.toJson()).toList());
    await tmp.writeAsString(encoded, flush: true);
    await tmp.rename(file.path);
  }
}
