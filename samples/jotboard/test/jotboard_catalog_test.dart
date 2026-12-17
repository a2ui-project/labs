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
import 'package:flutter_test/flutter_test.dart';
import 'package:jotboard/src/catalog/jotboard_catalog.dart';
import 'package:jotboard/src/contracts/jotboard_catalog_schema.dart';

void main() {
  testWidgets(
    'renders all 5 custom molecules and dispatches toggle_assignment',
    (tester) async {
      A2uiRendererAction? receivedAction;
      final processor = MessageProcessor<ComponentImplementation>(
        catalogs: [buildJotBoardCatalog()],
        validationConfig: const ValidationConfig(allowOrphanComponents: true),
        onAction: (action) => receivedAction = action,
      );

      processor.processMessages([
        {
          'version': '1.0',
          'createSurface': {
            'surfaceId': 'test_surface',
            'catalogId': jotBoardCatalogId,
          },
        },
        {
          'version': '1.0',
          'updateComponents': {
            'surfaceId': 'test_surface',
            'components': [
              {
                'id': 'b_risk',
                'component': 'RiskBanner',
                'title': 'Over budget by \$200',
                'detail': 'Spent \$4200 against \$4000 cap.',
                'tone': 'danger',
              },
              {
                'id': 'b_budget',
                'component': 'BudgetBar',
                'title': 'Budget & Spend',
                'spent': 4200,
                'cap': 4000,
                'mode': 'over_alert',
                'items': [
                  {'label': 'Lumber', 'cost': 2450},
                ],
              },
              {
                'id': 'b_time',
                'component': 'Timeline',
                'title': 'Schedule',
                'mode': 'conflict_grouped',
                'events': [
                  {
                    'title': 'Flutter Keynote',
                    'timeRange': '10:00 - 11:00',
                    'location': 'Main Hall',
                    'hasConflict': true,
                  },
                ],
              },
              {
                'id': 'b_comp',
                'component': 'ComparisonTable',
                'title': 'Options',
                'columns': ['Quote'],
                'rows': [
                  {
                    'name': 'CedarCraft',
                    'values': ['\$1,850'],
                    'badge': 'Fastest',
                    'badgeTone': 'info',
                  },
                ],
              },
              {
                'id': 'b_assign',
                'component': 'AssignmentGrid',
                'title': 'Assignments',
                'items': [
                  {
                    'id': 'a1',
                    'person': 'Chris',
                    'item': 'Garlic Bread',
                    'done': false,
                    'dietaryTags': ['vegetarian'],
                  },
                ],
              },
              {
                'id': 'root',
                'component': 'Column',
                'children': [
                  'b_risk',
                  'b_budget',
                  'b_time',
                  'b_comp',
                  'b_assign',
                ],
              },
            ],
          },
        },
      ]);

      final surface = processor.model.getSurface('test_surface')!;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(child: A2uiSurface(surface: surface)),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Over budget by \$200'), findsOneWidget);
      expect(find.text('\$4200 spent'), findsOneWidget);
      expect(find.text('Overlap'), findsOneWidget);
      expect(find.text('CedarCraft'), findsOneWidget);
      expect(find.text('Chris · Garlic Bread'), findsOneWidget);

      await tester.ensureVisible(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(Checkbox));
      await tester.pump();

      expect(receivedAction, isNotNull);
      expect(receivedAction!.name, JotBoardActions.toggleAssignment);
      expect(receivedAction!.context['assignmentId'], 'a1');
      expect(receivedAction!.context['done'], isTrue);
    },
  );

  testWidgets('ComparisonTable pads rows with fewer values than columns', (
    tester,
  ) async {
    final processor = MessageProcessor<ComponentImplementation>(
      catalogs: [buildJotBoardCatalog()],
    );
    processor.processMessages([
      {
        'version': '1.0',
        'createSurface': {
          'surfaceId': 'cmp_pad',
          'catalogId': jotBoardCatalogId,
        },
      },
      {
        'version': '1.0',
        'updateComponents': {
          'surfaceId': 'cmp_pad',
          'components': [
            {
              'id': 'root',
              'component': 'ComparisonTable',
              'title': 'Quotes',
              'columns': ['Price', 'Delivery'],
              'rows': [
                {
                  'name': 'Vendor A',
                  'values': [r'$390'],
                },
              ],
            },
          ],
        },
      },
    ]);

    final surface = processor.model.getSurface('cmp_pad')!;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: A2uiSurface(surface: surface)),
      ),
    );
    expect(find.text('Vendor A'), findsOneWidget);
    expect(find.text('-'), findsOneWidget);
  });
}
