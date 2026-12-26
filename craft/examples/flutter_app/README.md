# Craft example app

A Flutter app that renders Craft templates on A2UI surfaces, driven by a
scripted agent. It is the companion of
[getting-started.md](../../docs/getting-started.md): the same wiring, with
three realistic screens.

| Screen   | Template                                                                           | What it shows                                                                                                                                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Flight   | `FlightCard` in [`travel.craft`](assets/templates/travel.craft)                    | A status pill whose label and color come from a `switch` on the status; details that expand in local state; the agent's "change flight" action; airports side by side from medium width up (`media.width`)                                                                        |
| Settings | `SettingsPage` and its rows in [`settings.craft`](assets/templates/settings.craft) | A page the agent composes from sections and rows; toggles, selects and fields two-way bound to the data model; the agent's `@checks`; a delete step confirmed by typing a word (`event.value` into local state)                                                                   |
| Request  | `AccessRequestForm` in [`forms.craft`](assets/templates/forms.craft)               | Cross-field rules: one change that writes several fields (a handler list that locks and clears the tier); fields shown only in one mode, and required only then; owners split at commas and checked with a regex; a count checked with `toInt`; dates compared with `daysBetween` |

[`ui.craft`](assets/templates/ui.craft) holds the pieces the others share
(`ui::Card`, `ui::Badge`, ...).

## How it works

- [`craft_host.dart`](lib/src/craft_host.dart) registers the building blocks
  and the libraries in a `TemplateRegistry`, makes a template catalog for
  each library the agent uses, and creates the `MessageProcessor`.
- `ui`, `travel` and `settings` are text sources in the assets, parsed when
  the app starts. `forms` arrives as bytes in Craft's binary format, as if
  downloaded: [`template_server.dart`](lib/src/template_server.dart) stands
  in for a server that compiles libraries with `encodeLibraryBlob`, and the
  host decodes them with `decodeLibraryBlob`.
- [`fake_agent.dart`](lib/src/fake_agent.dart) sends the A2UI messages that
  create the three surfaces and answers their actions by updating the data
  model.
- [`app.dart`](lib/src/app.dart) shows a surface per screen, or why the
  libraries failed to load.

## Run it

In a browser:

```sh
flutter run -d chrome
```

On Android or iOS, create the platform folders for your Flutter version
first (`flutter create` leaves the existing files alone), then pick a device:

```sh
flutter create --platforms=android,ios .
flutter run
```

## Test it

```sh
flutter test
dart analyze --fatal-infos
```

The tests run headless:

- `flight_card_test.dart`, `settings_page_test.dart` and
  `access_request_form_test.dart` drive each screen as a user would and
  check what renders, what the data model holds and what reaches the agent;
- `templates_test.dart` checks that every library parses, registers with
  the building blocks, names only widgets and functions that exist with
  arguments the blocks take, survives the binary round trip, and offers the
  components and properties the agent uses;
- `widget_test.dart` runs the whole app, also with a corrupt download and a
  library beyond the limits;
- `getting_started_test.dart` and `docs_test.dart` run the snippets of
  Craft's docs, and `getting_started_app_test.dart` builds the app of the
  getting-started guide from the doc alone, with this repository as a git
  dependency at its current commit (it needs git and network access for
  pub).
