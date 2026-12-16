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

import '../models/notebook_models.dart';

/// Descriptor for a bundled stage-safe sample photo in `CaptureSheet`.
@immutable
final class SamplePhotoOption {
  const SamplePhotoOption({
    required this.id,
    required this.label,
    required this.subtitle,
    required this.assetPath,
  });

  final String id;
  final String label;
  final String subtitle;
  final String assetPath;
}

/// Four pre-seeded keynote notebooks plus stage-safe sample capture beats.
abstract final class KeynoteNotebooks {
  static const List<SamplePhotoOption> samplePhotos = [
    SamplePhotoOption(
      id: 'hardware_receipt',
      label: 'Hardware Store Receipt (\$342.80)',
      subtitle: 'Deck screws, joist hangers, and cedar stain',
      assetPath: 'assets/samples/hardware_receipt.png',
    ),
    SamplePhotoOption(
      id: 'conference_schedule',
      label: 'Conference Schedule Board',
      subtitle: 'On-Device GenAI Workshop (10:30) + A2UI Deep Dive (14:00)',
      assetPath: 'assets/samples/conference_schedule.png',
    ),
  ];

  static const List<String> sampleVoiceScripts = [
    'Sam just texted that he is gluten-free and let us keep total spend under \$150.',
    'Paid \$85 for extra burgers and drinks at the grocery store.',
    'Rain forecast for Saturday evening: remember to pack rain jackets.',
  ];

  static List<Notebook> buildSeeds() => [
    _backyardDeckDiy(),
    _conferenceTrip(),
    _saturdayPotluck(),
    _weekendCamping(),
  ];

  static Notebook _backyardDeckDiy() => Notebook(
    id: 'deck_diy',
    title: 'Backyard Deck DIY',
    subtitle: 'Quotes, lumber spend, and permit measurements',
    iconName: 'home',
    notes: [
      NoteEntry(
        id: 'deck_1',
        kind: NoteKind.text,
        rawText:
            'Keeping total deck budget under \$4,000. Ordered cedar boards for \$2,450 and concrete footings for \$890.',
        createdAt: DateTime.utc(2026, 12, 10, 9, 0),
        facts: const ExtractedFacts(
          amounts: [
            AmountFact(label: 'Deck budget', cost: 4000, isBudgetCap: true),
            AmountFact(
              label: 'Cedar decking boards',
              cost: 2450,
              category: 'Lumber',
            ),
            AmountFact(
              label: 'Concrete footings & posts',
              cost: 890,
              category: 'Foundation',
            ),
          ],
        ),
      ),
      NoteEntry(
        id: 'deck_2',
        kind: NoteKind.voice,
        rawText:
            'Compared three local framing bids: CedarCraft \$1,850 (2 days), RidgeLine \$1,520 (4 days), DIY weekend crew \$420 tool rental.',
        createdAt: DateTime.utc(2026, 12, 11, 14, 30),
        facts: const ExtractedFacts(
          options: [
            OptionFact(
              name: 'CedarCraft Framing',
              attributes: {
                'Quote': '\$1,850',
                'Timeline': '2 days',
                'Warranty': '5 yr',
              },
              badge: 'Fastest',
              badgeTone: 'info',
            ),
            OptionFact(
              name: 'RidgeLine Builders',
              attributes: {
                'Quote': '\$1,520',
                'Timeline': '4 days',
                'Warranty': '3 yr',
              },
              badge: 'Balanced',
              badgeTone: 'success',
            ),
            OptionFact(
              name: 'DIY + Tool Rental',
              attributes: {
                'Quote': '\$420',
                'Timeline': '2 weekends',
                'Warranty': 'Self',
              },
              badge: 'Lowest Cost',
              badgeTone: 'warning',
            ),
          ],
        ),
      ),
      NoteEntry(
        id: 'deck_3',
        kind: NoteKind.text,
        rawText:
            'Still need stair stringer height, HOA setback clearance, and ledger flashing check.',
        createdAt: DateTime.utc(2026, 12, 12, 18, 0),
        facts: const ExtractedFacts(
          tasks: [
            TaskFact(
              id: 'deck_t1',
              label: 'Measure stair stringer drop height',
              owner: 'Alex',
            ),
            TaskFact(
              id: 'deck_t2',
              label: 'Confirm 5 ft HOA side-yard setback',
              owner: 'Alex',
              done: true,
            ),
            TaskFact(
              id: 'deck_t3',
              label: 'Pick up galvanized ledger flashing',
              owner: 'Jordan',
            ),
          ],
        ),
      ),
    ],
  );

  static Notebook _conferenceTrip() => Notebook(
    id: 'conf_trip',
    title: 'Conference Trip',
    subtitle: 'Sessions, hotel tradeoffs, and travel schedule',
    iconName: 'event',
    notes: [
      NoteEntry(
        id: 'conf_1',
        kind: NoteKind.text,
        rawText:
            'Booked Flutter & AI Keynote 10:00-11:00 at Main Hall and Lunch Mixer 12:00-13:00 at Courtyard.',
        createdAt: DateTime.utc(2026, 12, 12, 8, 0),
        facts: ExtractedFacts(
          events: [
            EventFact(
              title: 'Flutter & AI Keynote',
              start: DateTime.utc(2026, 5, 20, 10, 0),
              end: DateTime.utc(2026, 5, 20, 11, 0),
              location: 'Main Hall',
            ),
            EventFact(
              title: 'Community Lunch Mixer',
              start: DateTime.utc(2026, 5, 20, 12, 0),
              end: DateTime.utc(2026, 5, 20, 13, 0),
              location: 'Courtyard',
            ),
          ],
        ),
      ),
      NoteEntry(
        id: 'conf_2',
        kind: NoteKind.text,
        rawText:
            'Comparing two hotels near the venue: Bayview Inn (\$219/night, 8 min walk) vs Civic Plaza (\$175/night, 18 min transit).',
        createdAt: DateTime.utc(2026, 12, 12, 11, 0),
        facts: const ExtractedFacts(
          options: [
            OptionFact(
              name: 'Bayview Inn',
              attributes: {
                'Rate': '\$219/nt',
                'Commute': '8 min walk',
                'Cancel': 'Free',
              },
              badge: 'Closest',
              badgeTone: 'success',
            ),
            OptionFact(
              name: 'Civic Plaza Hotel',
              attributes: {
                'Rate': '\$175/nt',
                'Commute': '18 min rail',
                'Cancel': '48h',
              },
              badge: 'Value',
              badgeTone: 'info',
            ),
          ],
        ),
      ),
    ],
  );

  static Notebook _saturdayPotluck() => Notebook(
    id: 'potluck',
    title: 'Saturday Potluck',
    subtitle: 'Dish assignments, dietary needs, and shopping',
    iconName: 'person',
    notes: [
      NoteEntry(
        id: 'pot_1',
        kind: NoteKind.text,
        rawText:
            'Maya is bringing baked ziti (vegetarian), Chris has sourdough garlic bread, Priya is bringing mango lassi.',
        createdAt: DateTime.utc(2026, 12, 13, 12, 0),
        facts: const ExtractedFacts(
          assignments: [
            AssignmentFact(
              id: 'pot_a1',
              person: 'Maya',
              item: 'Baked Ziti',
              done: true,
              dietaryTags: ['vegetarian'],
            ),
            AssignmentFact(
              id: 'pot_a2',
              person: 'Chris',
              item: 'Sourdough Garlic Bread',
              dietaryTags: ['vegetarian'],
            ),
            AssignmentFact(
              id: 'pot_a3',
              person: 'Priya',
              item: 'Mango Lassi',
              done: true,
              dietaryTags: ['vegetarian'],
            ),
          ],
        ),
      ),
      NoteEntry(
        id: 'pot_2',
        kind: NoteKind.text,
        rawText:
            'Need to grab ice, compostable plates, and sparkling water (\$42 so far).',
        createdAt: DateTime.utc(2026, 12, 13, 16, 0),
        facts: const ExtractedFacts(
          amounts: [
            AmountFact(
              label: 'Drinks & plates',
              cost: 42,
              category: 'Supplies',
            ),
          ],
          tasks: [
            TaskFact(id: 'pot_t1', label: 'Pick up 2 bags of ice'),
            TaskFact(id: 'pot_t2', label: 'Set up backyard string lights'),
          ],
        ),
      ),
    ],
  );

  static Notebook _weekendCamping() => Notebook(
    id: 'camping',
    title: 'Weekend Camping',
    subtitle: 'Offline trail choices, weather alert, and gear',
    iconName: 'locationOn',
    notes: [
      NoteEntry(
        id: 'camp_1',
        kind: NoteKind.text,
        rawText:
            'Cold front dropping to 38F overnight; bring thermal liners. Comparing Pine Ridge (6.2 mi, dog-friendly) vs Meadow Loop (3.4 mi, easy).',
        createdAt: DateTime.utc(2026, 12, 14, 10, 0),
        facts: const ExtractedFacts(
          constraints: [
            ConstraintFact(
              label: 'Overnight low 38F: thermal bag liners required',
              severity: ConstraintSeverity.warning,
            ),
          ],
          options: [
            OptionFact(
              name: 'Pine Ridge Trail',
              attributes: {
                'Distance': '6.2 mi',
                'Gain': '1,150 ft',
                'Dogs': 'Leashed',
              },
              badge: 'Scenic',
              badgeTone: 'info',
            ),
            OptionFact(
              name: 'Meadow Creek Loop',
              attributes: {
                'Distance': '3.4 mi',
                'Gain': '320 ft',
                'Dogs': 'Leashed',
              },
              badge: 'Easy',
              badgeTone: 'success',
            ),
          ],
        ),
      ),
      NoteEntry(
        id: 'camp_2',
        kind: NoteKind.text,
        rawText:
            'Packing list: 3-person tent (Sam), camp stove + fuel (Taylor), headlamp batteries (Sam), bear canister (Taylor).',
        createdAt: DateTime.utc(2026, 12, 14, 15, 0),
        facts: const ExtractedFacts(
          tasks: [
            TaskFact(
              id: 'camp_t1',
              label: '3-person tent & footprint',
              owner: 'Sam',
              done: true,
            ),
            TaskFact(
              id: 'camp_t2',
              label: 'Camp stove + 2 fuel canisters',
              owner: 'Taylor',
            ),
            TaskFact(
              id: 'camp_t3',
              label: 'Headlamp spare batteries',
              owner: 'Sam',
            ),
            TaskFact(id: 'camp_t4', label: 'Bear canister', owner: 'Taylor'),
          ],
        ),
      ),
    ],
  );
}
