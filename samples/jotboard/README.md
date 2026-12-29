# JotBoard

An on-device Flutter demo for Pixel 10 showing how a System 1 decision model
(**ML Kit GenAI Decisions API**) and capture-time extraction (**ML Kit GenAI
Prompt API + `@Generable` Structured Output**) compose bespoke A2UI v1.0
dashboards across personal notebooks in Airplane Mode.

## Overview

- **Combinatorial A2UI v1.0 Composition**: Evaluates a 21-question typed batch
  (`BooleanQuestion`, `ChoiceQuestion`, `ScoreQuestion`) over compact notebook
  facts and compiles A2UI v1.0 envelopes (`createSurface`, `updateComponents`,
  `updateDataModel`) into `A2uiSurface` with five Material 3 molecules
  (`BudgetBar`, `Timeline`, `ComparisonTable`, `RiskBanner`, `AssignmentGrid`).
- **Four Pre-Seeded Keynote Notebooks**: `Backyard Deck DIY`, `Conference Trip`,
  `Saturday Potluck`, and `Weekend Camping`, plus stage-safe sample receipts,
  conference schedules, and voice scripts.
- **Collapsible System 1 Inspector**: Tap the latency pill in the top bar to
  inspect batch latency, active backend, winning archetype, and per-block gate
  probabilities.

## Prerequisites

- Flutter `>= 3.47.0` / Dart `>= 3.13.0` (`stable` channel)
- Initialized `third_party/a2ui` git submodule (`git submodule update --init --remote third_party/a2ui`)
- An Android device or emulator (`minSdk = 26`) to run the app (`android/` is
  the only checked-in Flutter runner; `flutter test` runs headlessly on any
  host).
- For on-device Android AI execution: Pixel 10 with Android AICore. On first
  launch with network access, the app triggers the ML Kit GenAI Prompt model
  download (`promptClient.download()`), does not auto-download the Decisions
  model, and selects backends once at launch (restart after downloads complete).
  Otherwise it falls back to `RecordedDecisionBackend` and
  `HeuristicNoteExtractor`.
- Voice capture requests `RECORD_AUDIO` at runtime and prefers Android's
  on-device `SpeechRecognizer` (Android 12+) when available.

## Running & Testing

```bash
cd samples/jotboard
flutter pub get
flutter test
dart analyze
flutter run
```

## Demo Video

[`tool/demo_video/`](tool/demo_video/README.md) regenerates the narrated demo
video from a narration file and a storyboard of UI events. It needs a connected
Pixel 10 and a `GEMINI_API_KEY`.
