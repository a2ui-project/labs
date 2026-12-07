/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {z} from 'zod';
import {
  Catalog,
  type ComponentApi,
  ChildSchema,
  DataBindingSchema,
  FunctionCallSchema,
  DynamicStringSchema,
  DynamicNumberSchema,
  DynamicBooleanSchema,
  DynamicStringListSchema,
  ActionSchema,
  AccessibilityAttributesSchema,
  registerUniversalElement,
  type WebComponentImplementation,
} from '@a2ui/web_core/v1_0';
import {A2uiBadgeElement, STATUS_TONES} from './a2ui-badge.js';
import {A2uiProgressBarElement} from './a2ui-progress-bar.js';
import {A2uiCollapsibleElement} from './a2ui-collapsible.js';
import {A2uiTableElement, TABLE_COLUMN_KINDS} from './a2ui-table.js';
import {A2uiStepperElement, STEPPER_ORIENTATIONS} from './a2ui-stepper.js';
import {
  A2uiChoiceCardsElement,
  CHOICE_CARDS_DIRECTIONS,
  CHOICE_CARDS_VARIANTS,
} from './a2ui-choice-cards.js';
import {A2uiCodeDiffElement} from './a2ui-code-diff.js';
import {A2uiCodeBlockElement} from './a2ui-code-block.js';
import {A2uiLogViewerElement} from './a2ui-log-viewer.js';
import {A2uiTreeViewElement} from './a2ui-tree-view.js';
import {A2uiKeyValueListElement} from './a2ui-key-value-list.js';
import {A2uiFilterBarElement} from './a2ui-filter-bar.js';

/** Canonical catalog URI for the A2UI v1.0 Sideshow Component Catalog. */
export const SIDESHOW_CATALOG_ID =
  'https://a2ui.org/specification/v1_0/catalogs/sideshow/catalog.json';

/** Zod schema for a static or data-bound semantic status tone. */
export const DynamicStatusToneSchema = z
  .union([z.enum(STATUS_TONES), DataBindingSchema, FunctionCallSchema])
  .describe(
    "REF:#/$defs/DynamicStatusTone|Semantic tone ('neutral' | 'info' | 'active' | 'success' | 'warning' | 'danger').",
  );

/** Zod schema for an explicit segment in `ProgressBar.segments`. */
export const ProgressSegmentSchema = z
  .object({
    value: DynamicNumberSchema.describe(
      'REF:common_types.json#/$defs/DynamicNumber|Numeric segment value.',
    ),
    tone: DynamicStatusToneSchema.optional(),
    label: DynamicStringSchema.describe(
      'REF:common_types.json#/$defs/DynamicString|Optional segment tooltip label.',
    ).optional(),
  })
  .strict();

/** Zod schema for a static array or dynamic binding to `ProgressSegment` items. */
export const DynamicProgressSegmentListSchema = z
  .union([z.array(ProgressSegmentSchema), DataBindingSchema, FunctionCallSchema])
  .describe(
    'REF:#/$defs/DynamicProgressSegmentList|Explicit array of {value, tone, label} segments.',
  );

/**
 * Zod schema for a status item in `ProgressBar.items`.
 * Uses `.passthrough()` so `progress_board` items (`{status, tone?, label, detail}`) validate cleanly.
 */
export const StatusItemSchema = z
  .object({
    tone: DynamicStatusToneSchema.optional(),
    status: DynamicStringSchema.optional(),
    label: DynamicStringSchema.optional(),
    detail: DynamicStringSchema.optional(),
  })
  .passthrough();

/** Zod schema for a static array or dynamic binding to `StatusItem` objects. */
export const DynamicStatusItemListSchema = z
  .union([z.array(StatusItemSchema), DataBindingSchema, FunctionCallSchema])
  .describe(
    'REF:#/$defs/DynamicStatusItemList|Array of status items tallied automatically by tone.',
  );

/** ComponentApi definition for `Badge` in the A2UI v1.0 Sideshow Catalog. */
export const BadgeApi = {
  name: 'Badge',
  schema: z
    .object({
      text: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Label text displayed inside the badge pill.',
      ),
      tone: DynamicStatusToneSchema.optional(),
      icon: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Optional icon name rendered before the badge text.',
      ).optional(),
      pulse: DynamicBooleanSchema.describe(
        'REF:common_types.json#/$defs/DynamicBoolean|When true, renders a pulsing indicator dot.',
      ).optional(),
      weight: z
        .number()
        .describe('The relative weight of this component within a Row or Column.')
        .optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** ComponentApi definition for `ProgressBar` in the A2UI v1.0 Sideshow Catalog. */
export const ProgressBarApi = {
  name: 'ProgressBar',
  schema: z
    .object({
      value: DynamicNumberSchema.describe(
        'REF:common_types.json#/$defs/DynamicNumber|Completed numeric value in single-bar mode.',
      ).optional(),
      max: DynamicNumberSchema.describe(
        'REF:common_types.json#/$defs/DynamicNumber|Maximum numeric value in single-bar mode (defaults to 100).',
      ).optional(),
      segments: DynamicProgressSegmentListSchema.optional(),
      items: DynamicStatusItemListSchema.optional(),
      label: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Optional heading label above the progress track.',
      ).optional(),
      summary: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Optional summary text above the right end of the track.',
      ).optional(),
      indeterminate: DynamicBooleanSchema.describe(
        'REF:common_types.json#/$defs/DynamicBoolean|When true, renders an animated indeterminate shimmer.',
      ).optional(),
      weight: z
        .number()
        .describe('The relative weight of this component within a Row or Column.')
        .optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** ComponentApi definition for `Collapsible` in the A2UI v1.0 Sideshow Catalog. */
export const CollapsibleApi = {
  name: 'Collapsible',
  schema: z
    .object({
      title: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Header title text for the collapsible section.',
      ),
      child: ChildSchema.describe(
        'REF:common_types.json#/$defs/ComponentId|The ID of the child component rendered inside the collapsible body.',
      ),
      summary: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Optional muted summary text displayed in the header row.',
      ).optional(),
      badge: ChildSchema.describe(
        'REF:common_types.json#/$defs/ComponentId|Optional ID of a Badge or Text component rendered in the header.',
      ).optional(),
      open: DynamicBooleanSchema.describe(
        'REF:common_types.json#/$defs/DynamicBoolean|Whether the section is expanded (supports two-way DataBinding).',
      ).optional(),
      weight: z
        .number()
        .describe('The relative weight of this component within a Row or Column.')
        .optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Zod schema for a static column definition in `Table.columns`. */
export const TableColumnSchema = z
  .object({
    key: z.string().describe('Row property read for this column.'),
    label: z.string().describe('Header text.'),
    kind: z
      .enum(TABLE_COLUMN_KINDS)
      .describe("How cell values render (defaults to 'text').")
      .optional(),
    align: z
      .enum(['start', 'center', 'end'])
      .describe("Horizontal cell alignment (number columns default to 'end').")
      .optional(),
    width: z.string().describe("Optional CSS width for the column, such as '12ch'.").optional(),
  })
  .strict();

/** Zod schema for a static array or dynamic binding to row objects in `Table.rows`. */
export const DynamicTableRowListSchema = z
  .union([z.array(z.object({}).passthrough()), DataBindingSchema, FunctionCallSchema])
  .describe(
    'REF:#/$defs/DynamicTableRowList|Array of row objects keyed by column key, usually $/rows.',
  );

/** ComponentApi definition for `Table` in the A2UI v1.0 Sideshow Catalog. */
export const TableApi = {
  name: 'Table',
  schema: z
    .object({
      columns: z
        .array(TableColumnSchema)
        .describe('REF:#/$defs/TableColumn|Static column definitions in display order.'),
      rows: DynamicTableRowListSchema,
      caption: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Optional caption rendered above the grid.',
      ).optional(),
      sortable: DynamicBooleanSchema.describe(
        'REF:common_types.json#/$defs/DynamicBoolean|When true, clicking a header sorts rows client-side.',
      ).optional(),
      dense: DynamicBooleanSchema.describe(
        'REF:common_types.json#/$defs/DynamicBoolean|When true, uses compact 4px cell padding.',
      ).optional(),
      selected: DynamicNumberSchema.describe(
        'REF:common_types.json#/$defs/DynamicNumber|Zero-based index of the selected row (two-way DataBinding).',
      ).optional(),
      action: ActionSchema.describe(
        'REF:common_types.json#/$defs/Action|Action dispatched when the user activates a row.',
      ).optional(),
      filterQuery: DynamicStringSchema.describe(
        'REF:common_types.json#/$defs/DynamicString|Substring filter matched client-side against row text.',
      ).optional(),
      filterTones: DynamicStringListSchema.describe(
        'REF:common_types.json#/$defs/DynamicStringList|Allowed semantic tones for client-side row filtering.',
      ).optional(),
      weight: z
        .number()
        .describe('The relative weight of this component within a Row or Column.')
        .optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Zod schema for a single step in `Stepper.steps`. */
export const StepperStepSchema = z
  .object({
    label: DynamicStringSchema.describe(
      'REF:common_types.json#/$defs/DynamicString|Step label rendered next to the dot.',
    ),
    detail: DynamicStringSchema.describe(
      'REF:common_types.json#/$defs/DynamicString|Optional detail text rendered as a hover tooltip.',
    ).optional(),
  })
  .strict();

/** Zod schema for a static array or dynamic binding to `StepperStep` entries. */
export const DynamicStepperStepListSchema = z
  .union([z.array(StepperStepSchema), DataBindingSchema, FunctionCallSchema])
  .describe(
    'REF:#/$defs/DynamicStepperStepList|Ordered array of {label, detail} steps, usually $/steps.',
  );

/** ComponentApi definition for `Stepper` in the A2UI v1.0 Sideshow Catalog. */
export const StepperApi = {
  name: 'Stepper',
  schema: z
    .object({
      steps: DynamicStepperStepListSchema,
      current: DynamicNumberSchema.describe(
        'REF:common_types.json#/$defs/DynamicNumber|Zero-based index of the current step (values past the end clamp).',
      ),
      tone: DynamicStatusToneSchema.optional(),
      orientation: z
        .enum(STEPPER_ORIENTATIONS)
        .describe("Layout direction of the steps (defaults to 'horizontal').")
        .optional(),
      weight: z
        .number()
        .describe('The relative weight of this component within a Row or Column.')
        .optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Zod schema for a single option in `ChoiceCards.options`. */
export const ChoiceCardOptionSchema = z
  .object({
    value: z.string().describe('Stable value written to the selection when this option is chosen.'),
    label: DynamicStringSchema.describe(
      'REF:common_types.json#/$defs/DynamicString|Bold option name shown at the top of the card.',
    ),
    description: DynamicStringSchema.describe(
      'REF:common_types.json#/$defs/DynamicString|Optional Markdown text under the label, such as the consequence of choosing this option.',
    ).optional(),
    badge: DynamicStringSchema.describe(
      "REF:common_types.json#/$defs/DynamicString|Optional badge text shown on the card, such as 'Recommended'.",
    ).optional(),
    tone: DynamicStatusToneSchema.optional(),
    quiet: z
      .boolean()
      .describe(
        'When true, renders the option as a small text toggle after the cards instead of a card.',
      )
      .optional(),
  })
  .strict();

/** Zod schema for a static array or dynamic binding to `ChoiceCardOption` entries. */
export const DynamicChoiceCardListSchema = z
  .union([z.array(ChoiceCardOptionSchema), DataBindingSchema, FunctionCallSchema])
  .describe(
    'REF:#/$defs/DynamicChoiceCardList|Array of {value, label, description, badge, tone, quiet} options, usually $/q1/options.',
  );

/** ComponentApi definition for `ChoiceCards` in the A2UI v1.0 Sideshow Catalog. */
export const ChoiceCardsApi = {
  name: 'ChoiceCards',
  schema: z
    .object({
      options: DynamicChoiceCardListSchema,
      value: DynamicStringListSchema.describe(
        'REF:common_types.json#/$defs/DynamicStringList|Selected option values (two-way DataBinding to a string array).',
      ),
      variant: z
        .enum(CHOICE_CARDS_VARIANTS)
        .describe("Selection behavior (defaults to 'mutuallyExclusive').")
        .optional(),
      direction: z
        .enum(CHOICE_CARDS_DIRECTIONS)
        .describe("Layout direction of the cards (defaults to 'vertical').")
        .optional(),
      weight: z
        .number()
        .describe('The relative weight of this component within a Row or Column.')
        .optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Zod schema for a single diff line inside a `CodeDiff` hunk. */
export const DiffLineSchema = z
  .object({
    kind: z.enum(['context', 'add', 'del']),
    oldLine: z.number().optional(),
    newLine: z.number().optional(),
    text: z.string(),
  })
  .strict();

/** Zod schema for a diff hunk inside `CodeDiff.hunks`. */
export const DiffHunkSchema = z
  .object({
    header: z.string(),
    lines: z.array(DiffLineSchema),
  })
  .strict();

/** Zod schema for a static array or dynamic binding to `DiffHunk` items. */
export const DynamicDiffHunkListSchema = z
  .union([z.array(DiffHunkSchema), DataBindingSchema, FunctionCallSchema])
  .describe('REF:#/$defs/DynamicDiffHunkList|Structured diff hunks.');

/** ComponentApi definition for `CodeDiff` in the A2UI v1.0 Sideshow Catalog. */
export const CodeDiffApi = {
  name: 'CodeDiff',
  schema: z
    .object({
      path: DynamicStringSchema,
      hunks: DynamicDiffHunkListSchema.optional(),
      unified: DynamicStringSchema.optional(),
      language: DynamicStringSchema.optional(),
      view: z.enum(['unified', 'split']).optional(),
      maxHeight: DynamicNumberSchema.optional(),
      selectedHunks: DynamicStringListSchema.optional(),
      action: ActionSchema.optional(),
      weight: z.number().optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** ComponentApi definition for `CodeBlock` in the A2UI v1.0 Sideshow Catalog. */
export const CodeBlockApi = {
  name: 'CodeBlock',
  schema: z
    .object({
      code: DynamicStringSchema,
      language: DynamicStringSchema.optional(),
      title: DynamicStringSchema.optional(),
      showLineNumbers: DynamicBooleanSchema.optional(),
      copyable: DynamicBooleanSchema.optional(),
      maxHeight: DynamicNumberSchema.optional(),
      weight: z.number().optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Zod schema for a single log entry inside `LogViewer.entries`. */
export const LogEntrySchema = z
  .object({
    timestamp: DynamicStringSchema.optional(),
    level: DynamicStringSchema.optional(),
    tone: DynamicStatusToneSchema.optional(),
    message: DynamicStringSchema,
    detail: DynamicStringSchema.optional(),
  })
  .strict();

/** Zod schema for a static array or dynamic binding to `LogEntry` items. */
export const DynamicLogEntryListSchema = z
  .union([z.array(LogEntrySchema), DataBindingSchema, FunctionCallSchema])
  .describe('REF:#/$defs/DynamicLogEntryList|Log entries.');

/** ComponentApi definition for `LogViewer` in the A2UI v1.0 Sideshow Catalog. */
export const LogViewerApi = {
  name: 'LogViewer',
  schema: z
    .object({
      entries: DynamicLogEntryListSchema,
      filterQuery: DynamicStringSchema.optional(),
      filterTones: DynamicStringListSchema.optional(),
      searchable: DynamicBooleanSchema.optional(),
      maxHeight: DynamicNumberSchema.optional(),
      emptyText: DynamicStringSchema.optional(),
      weight: z.number().optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Zod schema for a recursive node inside `TreeView.nodes`. */
export const TreeNodeSchema: z.ZodType<any> = z.lazy(() =>
  z
    .object({
      id: z.string(),
      label: DynamicStringSchema,
      icon: DynamicStringSchema.optional(),
      badge: DynamicStringSchema.optional(),
      tone: DynamicStatusToneSchema.optional(),
      meta: DynamicStringSchema.optional(),
      children: z.array(TreeNodeSchema).optional(),
    })
    .strict(),
);

/** Zod schema for a static array or dynamic binding to `TreeNode` items. */
export const DynamicTreeNodeListSchema = z
  .union([z.array(TreeNodeSchema), DataBindingSchema, FunctionCallSchema])
  .describe('REF:#/$defs/DynamicTreeNodeList|Tree nodes.');

/** ComponentApi definition for `TreeView` in the A2UI v1.0 Sideshow Catalog. */
export const TreeViewApi = {
  name: 'TreeView',
  schema: z
    .object({
      nodes: DynamicTreeNodeListSchema,
      selectable: DynamicBooleanSchema.optional(),
      selected: DynamicStringListSchema.optional(),
      expanded: DynamicStringListSchema.optional(),
      maxDepth: DynamicNumberSchema.optional(),
      weight: z.number().optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Zod schema for a single metadata or KPI item inside `KeyValueList.items`. */
export const KeyValueItemSchema = z
  .object({
    label: DynamicStringSchema,
    value: DynamicStringSchema,
    delta: DynamicStringSchema.optional(),
    tone: DynamicStatusToneSchema.optional(),
    icon: DynamicStringSchema.optional(),
  })
  .strict();

/** Zod schema for a static array or dynamic binding to `KeyValueItem` entries. */
export const DynamicKeyValueListSchema = z
  .union([z.array(KeyValueItemSchema), DataBindingSchema, FunctionCallSchema])
  .describe('REF:#/$defs/DynamicKeyValueList|Key-value items.');

/** ComponentApi definition for `KeyValueList` in the A2UI v1.0 Sideshow Catalog. */
export const KeyValueListApi = {
  name: 'KeyValueList',
  schema: z
    .object({
      items: DynamicKeyValueListSchema,
      layout: z.enum(['grid', 'strip', 'stacked']).optional(),
      columns: DynamicNumberSchema.optional(),
      weight: z.number().optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** ComponentApi definition for `FilterBar` in the A2UI v1.0 Sideshow Catalog. */
export const FilterBarApi = {
  name: 'FilterBar',
  schema: z
    .object({
      query: DynamicStringSchema,
      activeTones: DynamicStringListSchema.optional(),
      placeholder: DynamicStringSchema.optional(),
      tones: z.array(z.enum(STATUS_TONES)).optional(),
      weight: z.number().optional(),
      accessibility: AccessibilityAttributesSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi;

/** Web Component implementation pairing `A2uiBadgeElement` (`<a2ui-badge>`) with `BadgeApi`. */
export const A2uiBadge: WebComponentImplementation<typeof BadgeApi.schema> = {
  ...BadgeApi,
  tagName: A2uiBadgeElement.tagName,
  element: A2uiBadgeElement,
};

/** Web Component implementation pairing `A2uiProgressBarElement` (`<a2ui-progress-bar>`) with `ProgressBarApi`. */
export const A2uiProgressBar: WebComponentImplementation<typeof ProgressBarApi.schema> = {
  ...ProgressBarApi,
  tagName: A2uiProgressBarElement.tagName,
  element: A2uiProgressBarElement,
};

/** Web Component implementation pairing `A2uiCollapsibleElement` (`<a2ui-collapsible>`) with `CollapsibleApi`. */
export const A2uiCollapsible: WebComponentImplementation<typeof CollapsibleApi.schema> = {
  ...CollapsibleApi,
  tagName: A2uiCollapsibleElement.tagName,
  element: A2uiCollapsibleElement,
};

/** Web Component implementation pairing `A2uiTableElement` (`<a2ui-table>`) with `TableApi`. */
export const A2uiTable: WebComponentImplementation<typeof TableApi.schema> = {
  ...TableApi,
  tagName: A2uiTableElement.tagName,
  element: A2uiTableElement,
};

/** Web Component implementation pairing `A2uiStepperElement` (`<a2ui-stepper>`) with `StepperApi`. */
export const A2uiStepper: WebComponentImplementation<typeof StepperApi.schema> = {
  ...StepperApi,
  tagName: A2uiStepperElement.tagName,
  element: A2uiStepperElement,
};

/** Web Component implementation pairing `A2uiChoiceCardsElement` (`<a2ui-choice-cards>`) with `ChoiceCardsApi`. */
export const A2uiChoiceCards: WebComponentImplementation<typeof ChoiceCardsApi.schema> = {
  ...ChoiceCardsApi,
  tagName: A2uiChoiceCardsElement.tagName,
  element: A2uiChoiceCardsElement,
};

/** Web Component implementation pairing `A2uiCodeDiffElement` (`<a2ui-code-diff>`) with `CodeDiffApi`. */
export const A2uiCodeDiff: WebComponentImplementation<typeof CodeDiffApi.schema> = {
  ...CodeDiffApi,
  tagName: A2uiCodeDiffElement.tagName,
  element: A2uiCodeDiffElement,
};

/** Web Component implementation pairing `A2uiCodeBlockElement` (`<a2ui-code-block>`) with `CodeBlockApi`. */
export const A2uiCodeBlock: WebComponentImplementation<typeof CodeBlockApi.schema> = {
  ...CodeBlockApi,
  tagName: A2uiCodeBlockElement.tagName,
  element: A2uiCodeBlockElement,
};

/** Web Component implementation pairing `A2uiLogViewerElement` (`<a2ui-log-viewer>`) with `LogViewerApi`. */
export const A2uiLogViewer: WebComponentImplementation<typeof LogViewerApi.schema> = {
  ...LogViewerApi,
  tagName: A2uiLogViewerElement.tagName,
  element: A2uiLogViewerElement,
};

/** Web Component implementation pairing `A2uiTreeViewElement` (`<a2ui-tree-view>`) with `TreeViewApi`. */
export const A2uiTreeView: WebComponentImplementation<typeof TreeViewApi.schema> = {
  ...TreeViewApi,
  tagName: A2uiTreeViewElement.tagName,
  element: A2uiTreeViewElement,
};

/** Web Component implementation pairing `A2uiKeyValueListElement` (`<a2ui-key-value-list>`) with `KeyValueListApi`. */
export const A2uiKeyValueList: WebComponentImplementation<typeof KeyValueListApi.schema> = {
  ...KeyValueListApi,
  tagName: A2uiKeyValueListElement.tagName,
  element: A2uiKeyValueListElement,
};

/** Web Component implementation pairing `A2uiFilterBarElement` (`<a2ui-filter-bar>`) with `FilterBarApi`. */
export const A2uiFilterBar: WebComponentImplementation<typeof FilterBarApi.schema> = {
  ...FilterBarApi,
  tagName: A2uiFilterBarElement.tagName,
  element: A2uiFilterBarElement,
};

registerUniversalElement(A2uiBadge);
registerUniversalElement(A2uiProgressBar);
registerUniversalElement(A2uiCollapsible);
registerUniversalElement(A2uiTable);
registerUniversalElement(A2uiStepper);
registerUniversalElement(A2uiChoiceCards);
registerUniversalElement(A2uiCodeDiff);
registerUniversalElement(A2uiCodeBlock);
registerUniversalElement(A2uiLogViewer);
registerUniversalElement(A2uiTreeView);
registerUniversalElement(A2uiKeyValueList);
registerUniversalElement(A2uiFilterBar);

/**
 * Client-side A2UI v1.0 Sideshow Catalog.
 */
export const sideshowCatalog = new Catalog(
  SIDESHOW_CATALOG_ID,
  '1.0',
  [
    A2uiBadge,
    A2uiProgressBar,
    A2uiCollapsible,
    A2uiTable,
    A2uiStepper,
    A2uiChoiceCards,
    A2uiCodeDiff,
    A2uiCodeBlock,
    A2uiLogViewer,
    A2uiTreeView,
    A2uiKeyValueList,
    A2uiFilterBar,
  ],
  [],
);

/** Headless schema-only Sideshow Catalog for server-side validation. */
export const sideshowSchemaCatalog = new Catalog(
  SIDESHOW_CATALOG_ID,
  '1.0',
  [
    BadgeApi,
    ProgressBarApi,
    CollapsibleApi,
    TableApi,
    StepperApi,
    ChoiceCardsApi,
    CodeDiffApi,
    CodeBlockApi,
    LogViewerApi,
    TreeViewApi,
    KeyValueListApi,
    FilterBarApi,
  ],
  [],
);
