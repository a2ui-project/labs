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

import 'dart:convert';
import 'dart:io';
import 'dart:math';

/// Who may use a preview server.
///
/// By default only requests addressed to `127.0.0.1:<port>` or
/// `localhost:<port>` get through, which keeps out other machines and DNS
/// rebinding. With `--remote`, this machine's host names and IP addresses
/// are accepted too, and every request needs the session's token: `?token=`
/// on the first visit sets an HttpOnly cookie that later requests carry.
class PreviewAccess {
  PreviewAccess._(this.hostnames, this.token);

  /// Loopback only, no token.
  factory PreviewAccess.loopback() => PreviewAccess._(const <String>{}, null);

  /// Loopback and [hostnames] (with their short forms), with [token] or a
  /// new random one.
  factory PreviewAccess.remote({
    required Iterable<String> hostnames,
    String? token,
  }) {
    final Set<String> names = <String>{};
    for (final String h in hostnames) {
      String name = h.trim().toLowerCase();
      final bool ip = InternetAddress.tryParse(name) != null;
      // A port (`--allow-host box:8130`) is dropped: hostAllowed checks the
      // server's own.
      if (!ip && name.contains(':')) {
        name = name.substring(0, name.lastIndexOf(':'));
      }
      if (name.isEmpty) continue;
      names.add(name);
      final int dot = name.indexOf('.');
      if (!ip && dot > 0) names.add(name.substring(0, dot));
    }
    return PreviewAccess._(names, token ?? newToken());
  }

  /// The host names, lower case and without a port, accepted besides
  /// loopback.
  final Set<String> hostnames;

  /// The session's token; null for loopback only.
  final String? token;

  bool get remote => token != null;

  /// A random URL-safe token of 256 bits.
  static String newToken() {
    final Random random = Random.secure();
    return base64Url
        .encode(List<int>.generate(32, (_) => random.nextInt(256)))
        .replaceAll('=', '');
  }

  /// The cookie that carries the token, one per port, so that previews on
  /// two ports of a host don't overwrite each other's.
  static String cookieName(int port) => 'craft_studio_$port';

  /// Whether a request whose `Host` is [host] may reach the server on
  /// [port].
  bool hostAllowed(String? host, int port) {
    if (host == null) return false;
    final String h = host.toLowerCase();
    if (h == '127.0.0.1:$port' || h == 'localhost:$port') return true;
    if (!remote) return false;
    final int colon = h.lastIndexOf(':');
    if (colon <= 0 || h.substring(colon + 1) != '$port') return false;
    String name = h.substring(0, colon);
    if (name.startsWith('[') && name.endsWith(']')) {
      name = name.substring(1, name.length - 1);
    }
    // An IP address can't be rebound, and the token guards it anyway.
    return hostnames.contains(name) || InternetAddress.tryParse(name) != null;
  }

  /// Whether a request is authorized, and the `Set-Cookie` value to answer
  /// with when it brought the token in its query.
  (bool, String?) authorize({
    required int port,
    required String? queryToken,
    required List<Cookie> cookies,
  }) {
    final String? expected = token;
    if (expected == null) return (true, null);
    for (final Cookie c in cookies) {
      if (c.name == cookieName(port) && constantTimeEquals(c.value, expected)) {
        return (true, null);
      }
    }
    if (queryToken != null && constantTimeEquals(queryToken, expected)) {
      return (
        true,
        '${cookieName(port)}=$expected; Path=/; HttpOnly; SameSite=Strict',
      );
    }
    return (false, null);
  }

  /// Why a request with the `Host` [host] was refused.
  String refusedHost(int port, String? host) => remote
      ? 'Refused Host: $host. This preview accepts 127.0.0.1:$port, this '
            'machine\'s IP addresses and '
            '${hostnames.map((String h) => '$h:$port').join(', ')}; add a '
            'name with --allow-host.'
      : 'Refused Host: $host. This preview only accepts 127.0.0.1:$port. '
            'To view it from another machine, restart it with --remote, or '
            'use ssh -L $port:localhost:$port.';

  /// Why a remote request without the token was refused.
  static const String missingToken =
      'This preview needs its token: open the full URL that '
      '`craft-studio preview --remote` printed (it ends in ?token=...).';
}

/// Whether [a] equals [b], in a time that depends only on their lengths.
bool constantTimeEquals(String a, String b) {
  final List<int> x = utf8.encode(a), y = utf8.encode(b);
  int diff = x.length ^ y.length;
  for (int i = 0; i < x.length && i < y.length; i++) {
    diff |= x[i] ^ y[i];
  }
  return diff == 0;
}
