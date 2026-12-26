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

import 'dart:io';

import 'package:craft_studio/src/preview/access.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('loopback accepts only 127.0.0.1 and localhost on its port', () {
    final PreviewAccess a = PreviewAccess.loopback();
    expect(a.hostAllowed('127.0.0.1:8130', 8130), isTrue);
    expect(a.hostAllowed('LOCALHOST:8130', 8130), isTrue);
    expect(a.hostAllowed('127.0.0.1:8131', 8130), isFalse);
    expect(a.hostAllowed('evil.example:8130', 8130), isFalse);
    expect(a.hostAllowed('10.0.0.5:8130', 8130), isFalse);
    expect(a.hostAllowed(null, 8130), isFalse);
    expect(a.authorize(port: 8130, queryToken: null, cookies: <Cookie>[]), (
      true,
      null,
    ));
  });

  test('remote accepts this machine\'s names and IP addresses', () {
    final PreviewAccess a = PreviewAccess.remote(
      hostnames: <String>['Box.Example.com', 'other'],
      token: 't',
    );
    expect(a.hostAllowed('box.example.com:8130', 8130), isTrue);
    expect(a.hostAllowed('box:8130', 8130), isTrue);
    expect(a.hostAllowed('other:8130', 8130), isTrue);
    expect(a.hostAllowed('10.0.0.5:8130', 8130), isTrue);
    expect(a.hostAllowed('[::1]:8130', 8130), isTrue);
    expect(a.hostAllowed('box:8131', 8130), isFalse);
    expect(a.hostAllowed('box', 8130), isFalse);
    expect(a.hostAllowed('evil.example:8130', 8130), isFalse);
  });

  test('remote drops a port and empty short names from host names', () {
    final PreviewAccess a = PreviewAccess.remote(
      hostnames: <String>['box.example.com:9000', 'other:8130', '.x', ':1'],
      token: 't',
    );
    expect(a.hostnames, <String>{'box.example.com', 'box', 'other', '.x'});
    expect(a.hostAllowed('box.example.com:8130', 8130), isTrue);
    expect(a.hostAllowed('other:8130', 8130), isTrue);
  });

  test('remote needs the token, in the query once and then the cookie', () {
    final PreviewAccess a = PreviewAccess.remote(
      hostnames: <String>[],
      token: 'secret',
    );
    expect(a.authorize(port: 1, queryToken: null, cookies: <Cookie>[]), (
      false,
      null,
    ));
    expect(a.authorize(port: 1, queryToken: 'wrong', cookies: <Cookie>[]), (
      false,
      null,
    ));
    expect(a.authorize(port: 1, queryToken: 'secret', cookies: <Cookie>[]), (
      true,
      'craft_studio_1=secret; Path=/; HttpOnly; SameSite=Strict',
    ));
    expect(
      a.authorize(
        port: 1,
        queryToken: null,
        cookies: <Cookie>[Cookie('craft_studio_1', 'secret')],
      ),
      (true, null),
    );
    expect(
      a.authorize(
        port: 2,
        queryToken: null,
        cookies: <Cookie>[Cookie('craft_studio_1', 'secret')],
      ),
      (false, null),
      reason: 'the cookie of another port',
    );
  });

  test('tokens are random and URL-safe', () {
    final String t = PreviewAccess.newToken();
    expect(t, matches(RegExp(r'^[A-Za-z0-9_-]{43}$')));
    expect(PreviewAccess.newToken(), isNot(t));
  });

  test('constantTimeEquals', () {
    expect(constantTimeEquals('abc', 'abc'), isTrue);
    expect(constantTimeEquals('abc', 'abd'), isFalse);
    expect(constantTimeEquals('abc', 'ab'), isFalse);
    expect(constantTimeEquals('', ''), isTrue);
  });
}
