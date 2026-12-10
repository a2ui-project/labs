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

/// The core building blocks of Craft as Flutter widgets: layout (`Row`,
/// `Column`, `Stack`, `Box`, `ScrollView`, `Grid`, `LazyList`), content
/// (`Text`, `Image`, `Icon`, `Divider`) and controls (`Button`, `TextInput`,
/// `Checkbox`, `Switch`, `Radio`, `Slider`, `Select`, `DatePicker`).
///
/// Experimental: the API will change.
library;

export 'src/block_args.dart' show BlockArgs, CraftBlockArgs;
export 'src/library.dart'
    show
        BlockBuilder,
        BuildingBlock,
        buildingBlockTextArguments,
        buildingBlocks,
        craftBuildingBlocks;
