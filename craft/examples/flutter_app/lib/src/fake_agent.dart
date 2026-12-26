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

import 'dart:async';

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';

import 'craft_host.dart';

/// The surfaces the agent creates, one per screen of the app.
abstract final class Surfaces {
  static const String flight = 'flight';
  static const String settings = 'settings';
  static const String form = 'form';
}

/// A scripted agent: it sends the A2UI messages a real agent would send to
/// show each screen, and answers the actions the screens send back.
///
/// Every screen is a template component from a Craft catalog next to a
/// basic-catalog `Text` that shows the agent's last reply (`/notice`).
class FakeAgent {
  FakeAgent(
    this.processor, {
    this.latency = const Duration(milliseconds: 300),
  }) {
    processor.model.onAction.subscribe(_onAction);
  }

  final MessageProcessor<ComponentImplementation> processor;

  /// How long the agent takes to answer an action.
  final Duration latency;

  /// The actions the agent received, in order.
  final List<A2uiRendererAction> received = <A2uiRendererAction>[];

  int _requests = 1000;

  /// Creates the three surfaces.
  void start() {
    _show(Surfaces.flight, travelLibrary, _flightComponents, <String, Object?>{
      'flight': _flightUa523,
    });
    _show(
      Surfaces.settings,
      settingsLibrary,
      _settingsComponents,
      <String, Object?>{'settings': _settings},
    );
    _show(Surfaces.form, formsLibrary, _formComponents, <String, Object?>{
      'request': _request,
    });
  }

  void _onAction(A2uiRendererAction action) {
    received.add(action);
    unawaited(Future<void>.delayed(latency, () => _answer(action)));
  }

  void _answer(A2uiRendererAction action) {
    switch (action.name) {
      case 'changeFlight':
        _update(action.surfaceId, '/flight', _flightUa525);
        _notify(action.surfaceId, 'Moved you to UA 525, departing 09:40.');
      case 'saveSettings':
        final Object? settings = action.context['settings'];
        final Object? digest = settings is Map ? settings['digest'] : null;
        _notify(action.surfaceId, 'Saved. Email digest: $digest.');
      case 'deleteAccount':
        _notify(action.surfaceId, 'Your account will be deleted in 30 days.');
      case 'submitForm':
        final Object? request = action.context['request'];
        final Object? count = request is Map ? request['count'] : null;
        _notify(
          action.surfaceId,
          'Request REQ-${++_requests} submitted for $count seats.',
        );
    }
  }

  void _show(
    String surfaceId,
    LibraryName library,
    List<Map<String, Object?>> components,
    Map<String, Object?> data,
  ) {
    _send(surfaceId, 'createSurface', <String, Object?>{
      'catalogId': catalogIds[library],
      'dataModel': <String, Object?>{...data, 'notice': ''},
    });
    _send(surfaceId, 'updateComponents', <String, Object?>{
      'components': <Map<String, Object?>>[
        <String, Object?>{
          'id': 'root',
          '@catalogId': BasicCatalog.v1_0Id,
          'component': 'Column',
          'children': <String>['main', 'notice'],
        },
        <String, Object?>{
          'id': 'notice',
          '@catalogId': BasicCatalog.v1_0Id,
          'component': 'Text',
          'text': _bind('/notice'),
        },
        ...components,
      ],
    });
  }

  void _update(String surfaceId, String path, Object? value) => _send(
    surfaceId,
    'updateDataModel',
    <String, Object?>{'path': path, 'value': value},
  );

  void _notify(String surfaceId, String text) =>
      _update(surfaceId, '/notice', text);

  void _send(String surfaceId, String kind, Map<String, Object?> body) =>
      processor.processMessages(<Map<String, Object?>>[
        <String, Object?>{
          'version': '1.0',
          kind: <String, Object?>{'surfaceId': surfaceId, ...body},
        },
      ]);
}

Map<String, Object?> _bind(String path) => <String, Object?>{'@path': path};

Map<String, Object?> _action(String name, Map<String, Object?> context) =>
    <String, Object?>{
      'event': <String, Object?>{'name': name, 'context': context},
    };

const Map<String, Object?> _flightUa523 = <String, Object?>{
  'airline': 'United',
  'number': 'UA 523',
  'status': 'delayed',
  'from': <String, Object?>{'code': 'SFO', 'city': 'San Francisco'},
  'to': <String, Object?>{'code': 'JFK', 'city': 'New York'},
  'departs': '08:15',
  'arrives': '16:47',
  'terminal': '3',
  'gate': 'F12',
  'seat': '14C',
  'delayMinutes': 35,
};

const Map<String, Object?> _flightUa525 = <String, Object?>{
  'airline': 'United',
  'number': 'UA 525',
  'status': 'onTime',
  'from': <String, Object?>{'code': 'SFO', 'city': 'San Francisco'},
  'to': <String, Object?>{'code': 'JFK', 'city': 'New York'},
  'departs': '09:40',
  'arrives': '18:05',
  'terminal': '3',
  'gate': 'F7',
  'seat': '21A',
};

final List<Map<String, Object?>> _flightComponents = <Map<String, Object?>>[
  <String, Object?>{
    'id': 'main',
    'component': 'FlightCard',
    'airline': _bind('/flight/airline'),
    'flightNumber': _bind('/flight/number'),
    'status': _bind('/flight/status'),
    'from': _bind('/flight/from'),
    'to': _bind('/flight/to'),
    'departs': _bind('/flight/departs'),
    'arrives': _bind('/flight/arrives'),
    'terminal': _bind('/flight/terminal'),
    'gate': _bind('/flight/gate'),
    'seat': _bind('/flight/seat'),
    'delayMinutes': _bind('/flight/delayMinutes'),
    'onChange': _action('changeFlight', <String, Object?>{
      'flightNumber': _bind('/flight/number'),
      'status': _bind('/flight/status'),
    }),
  },
];

const Map<String, Object?> _settings = <String, Object?>{
  'name': 'Ada Lovelace',
  'email': 'ada@example.com',
  'notifications': true,
  'digest': 'Weekly',
  'darkMode': false,
  'language': 'en',
};

Map<String, Object?> _check(String function, String path, String message) =>
    <String, Object?>{
      'condition': <String, Object?>{
        '@call': function,
        'args': <String, Object?>{'value': _bind(path)},
      },
      'message': message,
    };

final List<Map<String, Object?>> _settingsComponents = <Map<String, Object?>>[
  <String, Object?>{
    'id': 'main',
    'component': 'SettingsPage',
    'title': 'Settings',
    'sections': <String>['profile', 'alerts', 'appearance', 'danger'],
    'onSave': _action('saveSettings', <String, Object?>{
      'settings': _bind('/settings'),
    }),
  },
  <String, Object?>{
    'id': 'profile',
    'component': 'SettingsSection',
    'title': 'Profile',
    'rows': <String>['name', 'email'],
  },
  <String, Object?>{
    'id': 'name',
    'component': 'TextRow',
    'label': 'Name',
    'value': _bind('/settings/name'),
    '@checks': <Object?>[
      _check('required', '/settings/name', 'Enter your name.'),
    ],
  },
  <String, Object?>{
    'id': 'email',
    'component': 'TextRow',
    'label': 'Email',
    'type': 'email',
    'value': _bind('/settings/email'),
    '@checks': <Object?>[
      _check('email', '/settings/email', 'Enter an email address.'),
    ],
  },
  <String, Object?>{
    'id': 'alerts',
    'component': 'SettingsSection',
    'title': 'Notifications',
    'subtitle': 'How we reach you',
    'rows': <String>['push', 'digest'],
  },
  <String, Object?>{
    'id': 'push',
    'component': 'ToggleRow',
    'label': 'Push notifications',
    'description': 'Flight changes and gate updates',
    'value': _bind('/settings/notifications'),
  },
  <String, Object?>{
    'id': 'digest',
    'component': 'SelectRow',
    'label': 'Email digest',
    'options': <String>['Daily', 'Weekly', 'Never'],
    'value': _bind('/settings/digest'),
  },
  <String, Object?>{
    'id': 'appearance',
    'component': 'SettingsSection',
    'title': 'Appearance',
    'rows': <String>['dark', 'language'],
  },
  <String, Object?>{
    'id': 'dark',
    'component': 'ToggleRow',
    'label': 'Dark mode',
    'value': _bind('/settings/darkMode'),
  },
  <String, Object?>{
    'id': 'language',
    'component': 'SelectRow',
    'label': 'Language',
    'options': <Map<String, String>>[
      <String, String>{'label': 'English', 'value': 'en'},
      <String, String>{'label': 'Français', 'value': 'fr'},
      <String, String>{'label': 'Deutsch', 'value': 'de'},
    ],
    'value': _bind('/settings/language'),
  },
  <String, Object?>{
    'id': 'danger',
    'component': 'DangerZone',
    'title': 'Delete account',
    'description': 'Deletes your trips and settings after 30 days.',
    'actionLabel': 'Delete account',
    'confirmWord': 'DELETE',
  },
];

const Map<String, Object?> _request = <String, Object?>{
  'mode': 'STANDARD',
  'tier': 'SILVER',
  'owners': 'user:ana@example.com',
  'count': '5',
  'startDate': '2026-12-07',
  'endDate': '2026-12-18',
  'detail': '',
  'consent': false,
};

final List<Map<String, Object?>> _formComponents = <Map<String, Object?>>[
  <String, Object?>{
    'id': 'main',
    'component': 'AccessRequestForm',
    for (final String field in _request.keys) field: _bind('/request/$field'),
  },
];
