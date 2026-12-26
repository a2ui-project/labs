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

/// Maps of names for the packages built on the engine (its Flutter adapter,
/// building blocks and A2UI renderer): template content chooses names, so a
/// map keyed by them must not use the language's own string hash, which
/// chosen names can make collide (see the `craft_limits` blueprint,
/// requirement 10). [NameMap] hashes each key once with a key chosen at
/// random for each process, and its copies keep the hashes.
library;

export 'src/name_map.dart'
    show NameMap, eachWithHash, lookupWithHash, pathHashes;
