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

import 'package:flutter/foundation.dart';

/// How a note entry was captured inside JotBoard.
enum NoteKind { text, voice, image }

/// Lifecycle state of capture-time fact extraction for a single note.
enum ExtractionStatus { indexed, extracting, failed }

/// Severity level for an extracted constraint or warning.
enum ConstraintSeverity { info, warning, danger }

/// An extracted currency amount or budget cap.
@immutable
final class AmountFact {
  const AmountFact({
    required this.label,
    required this.cost,
    this.isBudgetCap = false,
    this.category,
  });

  final String label;
  final double cost;
  final bool isBudgetCap;
  final String? category;

  Map<String, Object?> toJson() => {
    'label': label,
    'cost': cost,
    'isBudgetCap': isBudgetCap,
    if (category != null) 'category': category,
  };

  factory AmountFact.fromJson(Map<String, Object?> json) => AmountFact(
    label: json['label'] as String? ?? '',
    cost: (json['cost'] as num?)?.toDouble() ?? 0.0,
    isBudgetCap: json['isBudgetCap'] as bool? ?? false,
    category: json['category'] as String?,
  );
}

/// An extracted dated or timed event.
@immutable
final class EventFact {
  const EventFact({
    required this.title,
    required this.start,
    required this.end,
    this.location,
  });

  final String title;
  final DateTime start;
  final DateTime end;
  final String? location;

  Map<String, Object?> toJson() => {
    'title': title,
    'start': start.toUtc().toIso8601String(),
    'end': end.toUtc().toIso8601String(),
    if (location != null) 'location': location,
  };

  factory EventFact.fromJson(Map<String, Object?> json) {
    final start =
        DateTime.tryParse('${json['start'] ?? ''}') ?? DateTime.now().toUtc();
    final end =
        DateTime.tryParse('${json['end'] ?? ''}') ??
        start.add(const Duration(hours: 1));
    return EventFact(
      title: json['title'] as String? ?? '',
      start: start,
      end: end,
      location: json['location'] as String?,
    );
  }
}

/// A comparable option (contractor quote, hotel, trail, etc.).
@immutable
final class OptionFact {
  const OptionFact({
    required this.name,
    required this.attributes,
    this.badge,
    this.badgeTone,
  });

  final String name;
  final Map<String, String> attributes;
  final String? badge;
  final String? badgeTone;

  Map<String, Object?> toJson() => {
    'name': name,
    'attributes': attributes,
    if (badge != null) 'badge': badge,
    if (badgeTone != null) 'badgeTone': badgeTone,
  };

  factory OptionFact.fromJson(Map<String, Object?> json) {
    final rawAttrs = json['attributes'] as Map<String, Object?>? ?? const {};
    return OptionFact(
      name: json['name'] as String? ?? '',
      attributes: rawAttrs.map((k, v) => MapEntry(k, '$v')),
      badge: json['badge'] as String?,
      badgeTone: json['badgeTone'] as String?,
    );
  }
}

/// An actionable checklist task extracted from a note.
@immutable
final class TaskFact {
  const TaskFact({
    required this.id,
    required this.label,
    this.done = false,
    this.owner,
  });

  final String id;
  final String label;
  final bool done;
  final String? owner;

  TaskFact copyWith({bool? done}) =>
      TaskFact(id: id, label: label, done: done ?? this.done, owner: owner);

  Map<String, Object?> toJson() => {
    'id': id,
    'label': label,
    'done': done,
    if (owner != null) 'owner': owner,
  };

  factory TaskFact.fromJson(Map<String, Object?> json) => TaskFact(
    id: json['id'] as String? ?? '',
    label: json['label'] as String? ?? '',
    done: json['done'] as bool? ?? false,
    owner: json['owner'] as String?,
  );
}

/// A person-to-item assignment (e.g. potluck dish or camping gear).
@immutable
final class AssignmentFact {
  const AssignmentFact({
    required this.id,
    required this.person,
    required this.item,
    this.done = false,
    this.dietaryTags = const [],
  });

  final String id;
  final String person;
  final String item;
  final bool done;
  final List<String> dietaryTags;

  AssignmentFact copyWith({bool? done}) => AssignmentFact(
    id: id,
    person: person,
    item: item,
    done: done ?? this.done,
    dietaryTags: dietaryTags,
  );

  Map<String, Object?> toJson() => {
    'id': id,
    'person': person,
    'item': item,
    'done': done,
    'dietaryTags': dietaryTags,
  };

  factory AssignmentFact.fromJson(Map<String, Object?> json) => AssignmentFact(
    id: json['id'] as String? ?? '',
    person: json['person'] as String? ?? '',
    item: json['item'] as String? ?? '',
    done: json['done'] as bool? ?? false,
    dietaryTags: (json['dietaryTags'] as List<Object?>? ?? const [])
        .map((e) => '$e')
        .toList(),
  );
}

/// A dietary, weather, safety, or deadline constraint.
@immutable
final class ConstraintFact {
  const ConstraintFact({
    required this.label,
    required this.severity,
    this.requiredTag,
  });

  final String label;
  final ConstraintSeverity severity;
  final String? requiredTag;

  Map<String, Object?> toJson() => {
    'label': label,
    'severity': severity.name,
    if (requiredTag != null) 'requiredTag': requiredTag,
  };

  factory ConstraintFact.fromJson(Map<String, Object?> json) {
    final raw = (json['severity'] as String? ?? 'warning').toLowerCase();
    final severity = switch (raw) {
      'danger' || 'high' || 'critical' => ConstraintSeverity.danger,
      'info' || 'low' => ConstraintSeverity.info,
      _ => ConstraintSeverity.warning,
    };
    return ConstraintFact(
      label: json['label'] as String? ?? '',
      severity: severity,
      requiredTag: json['requiredTag'] as String?,
    );
  }
}

/// Structured facts extracted from a single note or image at capture time.
@immutable
final class ExtractedFacts {
  const ExtractedFacts({
    this.title,
    this.amounts = const [],
    this.events = const [],
    this.options = const [],
    this.tasks = const [],
    this.assignments = const [],
    this.constraints = const [],
  });

  static const ExtractedFacts empty = ExtractedFacts();

  final String? title;
  final List<AmountFact> amounts;
  final List<EventFact> events;
  final List<OptionFact> options;
  final List<TaskFact> tasks;
  final List<AssignmentFact> assignments;
  final List<ConstraintFact> constraints;

  ExtractedFacts copyWith({
    String? title,
    List<AmountFact>? amounts,
    List<EventFact>? events,
    List<OptionFact>? options,
    List<TaskFact>? tasks,
    List<AssignmentFact>? assignments,
    List<ConstraintFact>? constraints,
  }) => ExtractedFacts(
    title: title ?? this.title,
    amounts: amounts ?? this.amounts,
    events: events ?? this.events,
    options: options ?? this.options,
    tasks: tasks ?? this.tasks,
    assignments: assignments ?? this.assignments,
    constraints: constraints ?? this.constraints,
  );

  bool get isEmpty =>
      amounts.isEmpty &&
      events.isEmpty &&
      options.isEmpty &&
      tasks.isEmpty &&
      assignments.isEmpty &&
      constraints.isEmpty;

  Map<String, Object?> toJson() => {
    if (title != null) 'title': title,
    'amounts': amounts.map((e) => e.toJson()).toList(),
    'events': events.map((e) => e.toJson()).toList(),
    'options': options.map((e) => e.toJson()).toList(),
    'tasks': tasks.map((e) => e.toJson()).toList(),
    'assignments': assignments.map((e) => e.toJson()).toList(),
    'constraints': constraints.map((e) => e.toJson()).toList(),
  };

  factory ExtractedFacts.fromJson(Map<String, Object?> json) {
    List<T> parseList<T>(String key, T Function(Map<String, Object?>) parse) {
      final raw = json[key] as List<Object?>? ?? const [];
      return raw.whereType<Map<String, Object?>>().map(parse).toList();
    }

    final rawTitle = (json['title'] as String?)?.trim();
    return ExtractedFacts(
      title: rawTitle != null && rawTitle.isNotEmpty ? rawTitle : null,
      amounts: parseList('amounts', AmountFact.fromJson),
      events: parseList('events', EventFact.fromJson),
      options: parseList('options', OptionFact.fromJson),
      tasks: parseList('tasks', TaskFact.fromJson),
      assignments: parseList('assignments', AssignmentFact.fromJson),
      constraints: parseList('constraints', ConstraintFact.fromJson),
    );
  }
}

/// A single text, voice, or photo note inside a [Notebook].
@immutable
final class NoteEntry {
  const NoteEntry({
    required this.id,
    required this.kind,
    required this.rawText,
    required this.createdAt,
    this.imagePath,
    this.extractionStatus = ExtractionStatus.indexed,
    this.facts = ExtractedFacts.empty,
  });

  final String id;
  final NoteKind kind;
  final String rawText;
  final DateTime createdAt;
  final String? imagePath;
  final ExtractionStatus extractionStatus;
  final ExtractedFacts facts;

  NoteEntry copyWith({
    String? rawText,
    ExtractionStatus? extractionStatus,
    ExtractedFacts? facts,
  }) => NoteEntry(
    id: id,
    kind: kind,
    rawText: rawText ?? this.rawText,
    createdAt: createdAt,
    imagePath: imagePath,
    extractionStatus: extractionStatus ?? this.extractionStatus,
    facts: facts ?? this.facts,
  );

  Map<String, Object?> toJson() => {
    'id': id,
    'kind': kind.name,
    'rawText': rawText,
    'createdAt': createdAt.toUtc().toIso8601String(),
    if (imagePath != null) 'imagePath': imagePath,
    'extractionStatus': extractionStatus.name,
    'facts': facts.toJson(),
  };

  factory NoteEntry.fromJson(Map<String, Object?> json) => NoteEntry(
    id: json['id'] as String,
    kind: NoteKind.values.byName(json['kind'] as String? ?? 'text'),
    rawText: json['rawText'] as String? ?? '',
    createdAt: DateTime.parse(json['createdAt'] as String),
    imagePath: json['imagePath'] as String?,
    extractionStatus: ExtractionStatus.values.byName(
      json['extractionStatus'] as String? ?? 'indexed',
    ),
    facts: json['facts'] is Map<String, Object?>
        ? ExtractedFacts.fromJson(json['facts'] as Map<String, Object?>)
        : ExtractedFacts.empty,
  );
}

/// A personal notebook holding mixed text, voice, and photo notes.
@immutable
final class Notebook {
  const Notebook({
    required this.id,
    required this.title,
    required this.subtitle,
    required this.iconName,
    required this.notes,
  });

  final String id;
  final String title;
  final String subtitle;
  final String iconName;
  final List<NoteEntry> notes;

  Notebook copyWith({List<NoteEntry>? notes}) => Notebook(
    id: id,
    title: title,
    subtitle: subtitle,
    iconName: iconName,
    notes: notes ?? this.notes,
  );

  Map<String, Object?> toJson() => {
    'id': id,
    'title': title,
    'subtitle': subtitle,
    'iconName': iconName,
    'notes': notes.map((n) => n.toJson()).toList(),
  };

  factory Notebook.fromJson(Map<String, Object?> json) => Notebook(
    id: json['id'] as String,
    title: json['title'] as String,
    subtitle: json['subtitle'] as String? ?? '',
    iconName: json['iconName'] as String? ?? 'folder',
    notes: (json['notes'] as List<Object?>? ?? const [])
        .whereType<Map<String, Object?>>()
        .map(NoteEntry.fromJson)
        .toList(),
  );
}

/// Detected risk or conflict synthesized by [NotebookFactReducer].
@immutable
final class RiskAlert {
  const RiskAlert({
    required this.title,
    required this.detail,
    required this.severity,
  });

  final String title;
  final String detail;
  final ConstraintSeverity severity;
}

/// Deterministic merged view of all indexed notes in a [Notebook].
@immutable
final class NotebookSummary {
  const NotebookSummary({
    required this.notebookId,
    required this.notebookTitle,
    required this.factHash,
    required this.noteCount,
    required this.indexedNoteCount,
    required this.failedNoteCount,
    required this.expenses,
    required this.totalSpent,
    required this.budgetCap,
    required this.events,
    required this.overlappingEventTitles,
    required this.options,
    required this.tasks,
    required this.assignments,
    required this.risks,
    required this.photoPaths,
    required this.recentSnippets,
  });

  final String notebookId;
  final String notebookTitle;
  final String factHash;
  final int noteCount;
  final int indexedNoteCount;
  final int failedNoteCount;
  final List<AmountFact> expenses;
  final double totalSpent;
  final double? budgetCap;
  final List<EventFact> events;
  final Set<String> overlappingEventTitles;
  final List<OptionFact> options;
  final List<TaskFact> tasks;
  final List<AssignmentFact> assignments;
  final List<RiskAlert> risks;
  final List<String> photoPaths;
  final List<String> recentSnippets;

  bool get isOverBudget => budgetCap != null && totalSpent > budgetCap!;
  bool get isNearBudget =>
      budgetCap != null && budgetCap! > 0 && (totalSpent / budgetCap!) >= 0.85;
  bool get hasAnyFacts =>
      expenses.isNotEmpty ||
      budgetCap != null ||
      events.isNotEmpty ||
      options.isNotEmpty ||
      tasks.isNotEmpty ||
      assignments.isNotEmpty ||
      risks.isNotEmpty;
}
