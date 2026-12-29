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
import 'package:a2ui_flutter/basic_catalog.dart';

import '../contracts/jotboard_catalog_schema.dart';
import 'molecules/assignment_grid.dart';
import 'molecules/budget_bar.dart';
import 'molecules/comparison_table.dart';
import 'molecules/risk_banner.dart';
import 'molecules/timeline.dart';

/// Builds JotBoard's Flutter [CatalogImplementation] combining A2UI v1.0 Basic
/// components with the 5 custom Material 3 molecules.
CatalogImplementation buildJotBoardCatalog() {
  final basic = basicCatalog();
  return CatalogImplementation(
    id: jotBoardCatalogId,
    components: [
      ...basic.components.values,
      ComponentImplementation(
        name: 'BudgetBar',
        schema: JotBoardComponentSchemas.budgetBarSchema,
        builder: buildBudgetBar,
      ),
      ComponentImplementation(
        name: 'Timeline',
        schema: JotBoardComponentSchemas.timelineSchema,
        builder: buildTimeline,
      ),
      ComponentImplementation(
        name: 'ComparisonTable',
        schema: JotBoardComponentSchemas.comparisonTableSchema,
        builder: buildComparisonTable,
      ),
      ComponentImplementation(
        name: 'RiskBanner',
        schema: JotBoardComponentSchemas.riskBannerSchema,
        builder: buildRiskBanner,
      ),
      ComponentImplementation(
        name: 'AssignmentGrid',
        schema: JotBoardComponentSchemas.assignmentGridSchema,
        builder: buildAssignmentGrid,
      ),
    ],
    functions: basic.functions.values.toList(),
    protocolVersion: A2uiProtocolVersion.v1_0,
    definitions: basic.definitions,
  );
}
