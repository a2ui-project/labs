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
import 'package:json_schema_builder/json_schema_builder.dart';

/// Canonical A2UI v1.0 catalog URI for JotBoard's custom Material 3 molecules.
const String jotBoardCatalogId =
    'https://a2ui.org/samples/jotboard/v1_0/catalog.json';

/// Action names dispatched from JotBoard A2UI surfaces to [SurfaceActionHandler].
abstract final class JotBoardActions {
  static const String toggleTask = 'toggle_task';
  static const String toggleAssignment = 'toggle_assignment';
  static const String openCapture = 'open_capture';
  static const String addExpense = 'add_expense';
  static const String addItem = 'add_item';
}

/// Pure-Dart [ComponentApi] schemas shared by the compiler and the Flutter
/// widget implementations.
abstract final class JotBoardComponentSchemas {
  static final Schema budgetBarSchema = S.object(
    properties: {
      'title': S.string(),
      'spent': S.number(),
      'cap': S.number(),
      'mode': S.string(enumValues: ['progress', 'over_alert']),
      'items': S.list(
        items: S.object(
          properties: {
            'label': S.string(),
            'cost': S.number(),
            'category': S.string(),
          },
          required: ['label', 'cost'],
        ),
      ),
      'action': S.object(
        properties: {
          'event': S.object(
            properties: {'name': S.string(), 'context': S.object()},
            required: ['name'],
          ),
        },
      ),
    },
    required: ['title', 'spent', 'cap'],
  );

  static final Schema timelineSchema = S.object(
    properties: {
      'title': S.string(),
      'mode': S.string(enumValues: ['chronological', 'conflict_grouped']),
      'events': S.list(
        items: S.object(
          properties: {
            'title': S.string(),
            'timeRange': S.string(),
            'location': S.string(),
            'hasConflict': S.boolean(),
          },
          required: ['title', 'timeRange'],
        ),
      ),
    },
    required: ['title', 'events'],
  );

  static final Schema comparisonTableSchema = S.object(
    properties: {
      'title': S.string(),
      'columns': S.list(items: S.string()),
      'rows': S.list(
        items: S.object(
          properties: {
            'name': S.string(),
            'values': S.list(items: S.string()),
            'badge': S.string(),
            'badgeTone': S.string(
              enumValues: ['info', 'success', 'warning', 'danger'],
            ),
          },
          required: ['name', 'values'],
        ),
      ),
    },
    required: ['title', 'columns', 'rows'],
  );

  static final Schema riskBannerSchema = S.object(
    properties: {
      'title': S.string(),
      'detail': S.string(),
      'tone': S.string(enumValues: ['info', 'warning', 'danger']),
    },
    required: ['title', 'detail', 'tone'],
  );

  static final Schema assignmentGridSchema = S.object(
    properties: {
      'title': S.string(),
      'density': S.string(enumValues: ['compact', 'cards']),
      'items': S.list(
        items: S.object(
          properties: {
            'id': S.string(),
            'person': S.string(),
            'item': S.string(),
            'done': S.boolean(),
            'dietaryTags': S.list(items: S.string()),
          },
          required: ['id', 'person', 'item', 'done'],
        ),
      ),
    },
    required: ['title', 'items'],
  );

  static final ComponentApi budgetBar = ComponentApi(
    name: 'BudgetBar',
    schema: budgetBarSchema,
  );

  static final ComponentApi timeline = ComponentApi(
    name: 'Timeline',
    schema: timelineSchema,
  );

  static final ComponentApi comparisonTable = ComponentApi(
    name: 'ComparisonTable',
    schema: comparisonTableSchema,
  );

  static final ComponentApi riskBanner = ComponentApi(
    name: 'RiskBanner',
    schema: riskBannerSchema,
  );

  static final ComponentApi assignmentGrid = ComponentApi(
    name: 'AssignmentGrid',
    schema: assignmentGridSchema,
  );

  static final List<ComponentApi> all = [
    budgetBar,
    timeline,
    comparisonTable,
    riskBanner,
    assignmentGrid,
  ];
}

/// Builds a pure-Dart schema catalog combining Basic v1.0 components
/// and JotBoard's 5 molecules for headless validation in tests.
Catalog<ComponentApi, FunctionImplementation> buildJotBoardSchemaCatalog() {
  final basic = BasicCatalog.v1_0();
  return Catalog<ComponentApi, FunctionImplementation>(
    id: jotBoardCatalogId,
    components: [...basic.components.values, ...JotBoardComponentSchemas.all],
    functions: basic.functions.values.toList(),
    protocolVersion: A2uiProtocolVersion.v1_0,
    definitions: basic.definitions,
  );
}
