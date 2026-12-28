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

// Image (craft_building_blocks requirement 7).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Image', () {
    Rect imageRect(WidgetTester tester) => tester.getRect(
      find.byWidgetPredicate(
        (Widget w) => w is ColoredBox && w.color == const Color(0x1F000000),
      ),
    );

    testWidgets(
      'fills the width, square by default, placeholder until loaded',
      (WidgetTester tester) async {
        await render(
          tester,
          'widget root = Image(url: "https://example.com/a.png");',
        );
        await tester.pump();
        expect(imageRect(tester), const Rect.fromLTWH(0, 0, 400, 400));
      },
    );

    testWidgets('fixed width and height, or a height from the aspect ratio', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [
          Image(width: 120, height: 30),
          Image(width: 120, aspectRatio: 1.5),
          Image(aspectRatio: 2),
          Image(width: 40, aspectRatio: -1),
        ]);
      ''');
      final List<Rect> rects = <Rect>[
        for (final Element e
            in find
                .byWidgetPredicate(
                  (Widget w) =>
                      w is ColoredBox && w.color == const Color(0x1F000000),
                )
                .evaluate())
          rectOf(e),
      ];
      expect(rects, const <Rect>[
        Rect.fromLTWH(0, 0, 120, 30),
        Rect.fromLTWH(0, 30, 120, 80),
        Rect.fromLTWH(0, 110, 400, 200),
        Rect.fromLTWH(0, 310, 40, 40),
      ]);
    });

    testWidgets('without a maximum width, 200 wide', (
      WidgetTester tester,
    ) async {
      await render(tester, 'widget root = Row(children: [Image()]);');
      expect(imageRect(tester), const Rect.fromLTWH(0, 0, 200, 200));
    });

    testWidgets('loads its url with the fit', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(children: [Image(url: "https://example.com/a.png", fit: "contain", height: 10), Image(url: "https://example.com/b.png", height: 10)]);
      ''');
      final List<Image> images = tester
          .widgetList<Image>(find.byType(Image))
          .toList();
      expect(
        (images[0].image as NetworkImage).url,
        'https://example.com/a.png',
      );
      expect(images[0].fit, BoxFit.contain);
      expect(images[1].fit, BoxFit.cover);
    });

    testWidgets('loads only absolute http and https urls with a host', (
      WidgetTester tester,
    ) async {
      const List<String> loaded = <String>[
        'https://example.com/a.png',
        'http://example.com/b.png',
        'HTTPS://example.com/c.png',
      ];
      const List<String> refused = <String>[
        'a.png',
        '/images/a.png',
        '//example.com/a.png',
        'file:///etc/hosts',
        'data:image/png;base64,iVBORw0KGgo=',
        'ftp://example.com/a.png',
        'javascript:alert(1)',
        'https://',
        'https:///a.png',
        'http://[::1',
        ' https://example.com/a.png',
        'https://example.com/a.png ',
        'https://example.com/a.png\n',
      ];
      await render(
        tester,
        """
        widget root = Column(children: [
          ...for url in data.urls: Image(url: url, height: 10),
        ]);
      """,
        data: <String, Object?>{
          'urls': <String>[...loaded, ...refused],
        },
      );
      await tester.pump();
      expect(
        tester
            .widgetList<Image>(find.byType(Image))
            .map((Image i) => (i.image as NetworkImage).url),
        loaded,
      );
      expect(
        find.byWidgetPredicate(
          (Widget w) => w is ColoredBox && w.color == const Color(0x1F000000),
        ),
        findsAtLeastNWidgets(refused.length),
        reason: 'refused urls show the placeholder',
      );
    });

    testWidgets('label is its accessible name; without it, decorative', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [Image(height: 10, label: "A beach"), Image(height: 10)]);
      ''');
      expect(find.bySemanticsLabel('A beach'), findsOneWidget);
      expect(
        tester.getSemantics(find.bySemanticsLabel('A beach')),
        isSemantics(isImage: true),
      );
      final SemanticsNode root = tester.getSemantics(find.byType(Scaffold));
      int images = 0;
      void count(SemanticsNode n) {
        if (n.getSemanticsData().flagsCollection.isImage) images++;
        n.visitChildren((SemanticsNode c) {
          count(c);
          return true;
        });
      }

      count(root);
      expect(images, 1);
      handle.dispose();
    });
  });
}
