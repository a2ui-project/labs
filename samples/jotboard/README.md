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
- For on-device Android AI execution: Pixel 10 running Android AICore (`minSdk = 26`)

## Running & Testing

```bash
cd samples/jotboard
flutter pub get
flutter test
dart analyze
flutter run
```
