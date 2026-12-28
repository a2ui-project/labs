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

// `Image` (see the `craft_building_blocks` blueprint, requirement 7).

import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../values.dart';
import '../shared.dart';

const Map<String, BoxFit> _fits = <String, BoxFit>{
  'contain': BoxFit.contain,
  'cover': BoxFit.cover,
  'fill': BoxFit.fill,
  'none': BoxFit.none,
  'scaleDown': BoxFit.scaleDown,
};

/// The color of an image's box while it has no picture.
const Color imagePlaceholderColor = Color(0x1F000000);

/// Whether [url] is one `Image` loads: an absolute `http` or `https` URL with
/// a host. Others would resolve against the app's origin or read local or
/// inline data, which a template from an agent must not choose. A url with
/// whitespace around it is refused, not trimmed, as a2ui_flutter's `Image`
/// does.
bool _isImageUrl(String url) {
  if (url.trim() != url) return false;
  final Uri? uri = Uri.tryParse(url);
  return uri != null &&
      (uri.isScheme('http') || uri.isScheme('https')) &&
      uri.host.isNotEmpty;
}

/// Builds `Image`.
Widget buildImage(BuildContext context, BlockArgs args) {
  final Extent width = decodeExtent(args['width']) ?? const Fill();
  final double? height = decodeLength(args['height']);
  final double ratio = switch (decodeNumber(args['aspectRatio'])) {
    final double r when r > 0 => r,
    _ => 1,
  };
  final String url = decodeString(args['url']) ?? '';
  const Widget placeholder = ColoredBox(color: imagePlaceholderColor);
  Widget image = !_isImageUrl(url)
      ? placeholder
      : Image.network(
          url,
          fit: decodeName(args['fit'], _fits) ?? BoxFit.cover,
          width: double.infinity,
          height: double.infinity,
          frameBuilder:
              (BuildContext context, Widget child, int? frame, bool sync) =>
                  frame == null && !sync ? placeholder : child,
          errorBuilder: (BuildContext context, Object error, StackTrace? _) =>
              placeholder,
        );
  if (height == null) image = AspectRatio(aspectRatio: ratio, child: image);
  image = SizedBlock(
    width: width,
    height: height == null ? const Hug() : Fixed(height),
    natural: const Size(fallbackExtent, fallbackExtent),
    child: image,
  );
  return rowWidth(width, switch (decodeString(args['label'])) {
    final String label => Semantics(image: true, label: label, child: image),
    null => ExcludeSemantics(child: image),
  });
}
