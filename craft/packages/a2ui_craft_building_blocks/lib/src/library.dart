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

import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:flutter/widgets.dart';

import 'block_args.dart';
import 'blocks/content/divider.dart';
import 'blocks/content/icon.dart';
import 'blocks/content/image.dart';
import 'blocks/content/text.dart';
import 'blocks/control/button.dart';
import 'blocks/control/checkbox.dart';
import 'blocks/control/date_picker.dart';
import 'blocks/control/radio.dart';
import 'blocks/control/select.dart';
import 'blocks/control/slider.dart';
import 'blocks/control/switch.dart';
import 'blocks/control/text_input.dart';
import 'blocks/layout/box.dart';
import 'blocks/layout/column.dart';
import 'blocks/layout/grid.dart';
import 'blocks/layout/lazy_list.dart';
import 'blocks/layout/row.dart';
import 'blocks/layout/scroll_view.dart';
import 'blocks/layout/stack.dart';

/// Builds one block from its arguments.
typedef BlockBuilder = Widget Function(BuildContext context, BlockArgs args);

/// One building block: its build function and the kind of each argument
/// (see the `craft_building_blocks` blueprint, requirement 1).
typedef BuildingBlock = ({BlockBuilder build, Map<String, String> args});

const Map<String, String> _size = <String, String>{
  'width': 'value',
  'height': 'value',
};

/// The building blocks, by name.
const Map<String, BuildingBlock> buildingBlocks = <String, BuildingBlock>{
  'Row': (build: buildRow, args: _flexArgs),
  'Column': (build: buildColumn, args: _flexArgs),
  'Stack': (
    build: buildStack,
    args: <String, String>{
      'children': 'widgets',
      'alignment': 'string',
      ..._size,
    },
  ),
  'Box': (
    build: buildBox,
    args: <String, String>{
      'child': 'widget',
      ..._size,
      'minWidth': 'number',
      'maxWidth': 'number',
      'minHeight': 'number',
      'maxHeight': 'number',
      'padding': 'value',
      'margin': 'value',
      'color': 'string',
      'cornerRadius': 'number',
      'border': 'value',
      'alignment': 'string',
      'clip': 'boolean',
      'flex': 'number',
      'opacity': 'number',
    },
  ),
  'ScrollView': (
    build: buildScrollView,
    args: <String, String>{'child': 'widget', 'direction': 'string'},
  ),
  'Grid': (
    build: buildGrid,
    args: <String, String>{
      'children': 'widgets',
      'minColumnWidth': 'number',
      'gap': 'number',
      'runGap': 'number',
    },
  ),
  'LazyList': (
    build: buildLazyList,
    args: <String, String>{
      'items': 'value',
      'builder': 'builder',
      'direction': 'string',
      'gap': 'number',
      ..._size,
    },
  ),
  'Text': (
    build: buildText,
    args: <String, String>{
      'text': 'string',
      'variant': 'string',
      'weight': 'string',
      'color': 'string',
      'align': 'string',
      'maxLines': 'number',
      'level': 'number',
    },
  ),
  'Image': (
    build: buildImage,
    args: <String, String>{
      'url': 'string',
      'label': 'string',
      'fit': 'string',
      'width': 'value',
      'height': 'number',
      'aspectRatio': 'number',
    },
  ),
  'Icon': (
    build: buildIcon,
    args: <String, String>{
      'name': 'string',
      'label': 'string',
      'size': 'number',
      'color': 'string',
    },
  ),
  'Divider': (
    build: buildDivider,
    args: <String, String>{
      'axis': 'string',
      'thickness': 'number',
      'color': 'string',
    },
  ),
  'Button': (
    build: buildButton,
    args: <String, String>{
      'child': 'widget',
      'onPressed': 'handler',
      'variant': 'string',
      'label': 'string',
    },
  ),
  'TextInput': (
    build: buildTextInput,
    args: <String, String>{
      'value': 'string',
      'onChanged': 'handler',
      'label': 'string',
      'placeholder': 'string',
      'type': 'string',
      'maxLength': 'number',
      'invalid': 'boolean',
    },
  ),
  'Checkbox': (build: buildCheckbox, args: _toggleArgs),
  'Switch': (build: buildSwitch, args: _toggleArgs),
  'Radio': (build: buildRadio, args: _toggleArgs),
  'Slider': (
    build: buildSlider,
    args: <String, String>{
      'value': 'number',
      'onChanged': 'handler',
      'label': 'string',
      'min': 'number',
      'max': 'number',
      'steps': 'number',
    },
  ),
  'Select': (
    build: buildSelect,
    args: <String, String>{
      'value': 'string',
      'onChanged': 'handler',
      'label': 'string',
      'options': 'value',
      'placeholder': 'string',
    },
  ),
  'DatePicker': (
    build: buildDatePicker,
    args: <String, String>{
      'value': 'string',
      'onChanged': 'handler',
      'label': 'string',
      'min': 'string',
      'max': 'string',
    },
  ),
};

const Map<String, String> _flexArgs = <String, String>{
  'children': 'widgets',
  'gap': 'number',
  'mainAxisAlignment': 'string',
  'crossAxisAlignment': 'string',
  ..._size,
};

const Map<String, String> _toggleArgs = <String, String>{
  'value': 'boolean',
  'onChanged': 'handler',
  'label': 'string',
};

/// The text arguments of the blocks that have them, which their metadata
/// lists under `text` (see the `craft_building_blocks` blueprint,
/// requirement 1, and the `craft_limits` blueprint, requirement 11).
const Map<String, List<String>> buildingBlockTextArguments =
    <String, List<String>>{
      'Text': <String>['text'],
      'Image': <String>['label'],
      'Icon': <String>['label'],
      'Button': <String>['label'],
      'TextInput': <String>['value', 'label', 'placeholder'],
      'Checkbox': <String>['label'],
      'Switch': <String>['label'],
      'Radio': <String>['label'],
      'Slider': <String>['label'],
      'Select': <String>['label', 'options', 'placeholder'],
      'DatePicker': <String>['label'],
    };

/// The building blocks as a library of Craft primitives, each with the
/// metadata `{args: {name: kind}}`, and `text: [name]` when it has text
/// arguments ([buildingBlockTextArguments]). Register it under `core`, in the
/// `TemplateRegistry` and in the libraries of `CraftView` or
/// `templateCatalog`.
PrimitiveWidgetLibrary craftBuildingBlocks() => PrimitiveWidgetLibrary(
  <String, PrimitiveWidget>{
    for (final MapEntry<String, BuildingBlock> block in buildingBlocks.entries)
      block.key: PrimitiveWidget(
        (BuildContext context, PrimitiveArguments arguments) =>
            block.value.build(context, CraftBlockArgs(arguments)),
        meta: <String, Object?>{
          'args': block.value.args,
          if (buildingBlockTextArguments[block.key]
              case final List<String> text)
            'text': text,
        },
      ),
  },
);
