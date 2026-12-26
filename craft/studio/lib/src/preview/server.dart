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
import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:watcher/watcher.dart';

import '../matrix.dart';
import '../render/render_client.dart';
import '../watch.dart';
import 'access.dart';
import 'page.dart';

/// The preview's default port.
const int defaultPreviewPort = 8130;

/// A local web page that shows every rendered cell of a project and
/// renders again, and reloads, when a project file changes. Read-only: it
/// answers GET requests and never writes to the project.
class PreviewServer {
  PreviewServer._(
    this.dir,
    this._server,
    this._worker,
    this.access,
    this._filter,
    this._scale,
    this._out,
  );

  /// Serves the project in [dir] on [port] (or the next free port), on
  /// loopback unless [access] is remote, on [host] if given, rendering the
  /// cells of [filter] at device pixel ratio [scale].
  static Future<PreviewServer> start(
    String dir, {
    required FlutterWorker worker,
    PreviewAccess? access,
    int port = defaultPreviewPort,
    String? host,
    CellFilter filter = const CellFilter(),
    double scale = 2,
  }) async {
    final PreviewAccess a = access ?? PreviewAccess.loopback();
    final Object address =
        host ??
        (a.remote ? InternetAddress.anyIPv4 : InternetAddress.loopbackIPv4);
    HttpServer? server;
    for (int candidate = port; server == null; candidate++) {
      try {
        server = await HttpServer.bind(address, candidate);
      } on SocketException {
        if (port == 0 || candidate >= port + 20 || candidate >= 65535) {
          rethrow;
        }
      }
    }
    final PreviewServer preview = PreviewServer._(
      dir,
      server,
      worker,
      a,
      filter,
      scale,
      Directory.systemTemp.createTempSync('craft-studio-preview-').path,
    );
    server.listen(preview._handle);
    preview._watching = await watchProject(dir, (_) => preview._render());
    unawaited(preview._render());
    return preview;
  }

  final String dir;
  final HttpServer _server;
  final FlutterWorker _worker;
  final PreviewAccess access;
  final CellFilter _filter;
  final double _scale;
  final String _out;
  StreamSubscription<WatchEvent>? _watching;
  final List<HttpResponse> _listeners = <HttpResponse>[];
  Timer? _ping;

  int _version = 0;
  Map<String, Object?>? _index;
  String? _failure;
  bool _rendering = false;
  bool _closed = false;
  Future<void> _queue = Future<void>.value();

  int get port => _server.port;

  /// The page's address on this machine.
  String get localUrl =>
      'http://127.0.0.1:$port/${access.remote ? '?token=${access.token}' : ''}';

  /// The page's address for other machines when remote, else [localUrl].
  String get url => access.remote
      ? 'http://${Platform.localHostname}:$port/?token=${access.token}'
      : localUrl;

  /// Completes when the render in progress, if any, is done.
  Future<void> get idle => _queue;

  Future<void> _render() => _queue = _queue.then((_) async {
    if (_closed) return;
    _rendering = true;
    _broadcast();
    final int version = _version + 1;
    final String out = p.join(_out, '$version');
    try {
      _index = await renderProject(
        _worker,
        dir,
        out,
        filter: _filter,
        scale: _scale,
      );
      _failure = null;
      _version = version;
      // Keep the previous version: open pages may still show it.
      final Directory old = Directory(p.join(_out, '${version - 2}'));
      if (old.existsSync()) old.deleteSync(recursive: true);
    } on Object catch (e) {
      _failure = '$e';
    }
    _rendering = false;
    _broadcast();
  });

  Map<String, Object?> get _snapshot => <String, Object?>{
    'project': p.basename(p.absolute(dir)),
    'version': _version,
    'rendering': _rendering,
    if (_failure != null) 'failure': _failure,
    // Paths on this machine stay on it.
    if (_index case final Map<String, Object?> index)
      'index': <String, Object?>{
        for (final MapEntry<String, Object?> e in index.entries)
          if (e.key != 'project' && e.key != 'out') e.key: e.value,
      },
  };

  void _broadcast() {
    final String event =
        'event: change\ndata: ${jsonEncode(<String, Object?>{'version': _version, 'rendering': _rendering})}\n\n';
    for (final HttpResponse r in List<HttpResponse>.of(_listeners)) {
      // Unbuffered (see _events), so a write goes out without a flush, which
      // would race with the previous one.
      try {
        r.write(event);
      } on Object {
        _listeners.remove(r);
      }
    }
  }

  Future<void> _handle(HttpRequest request) async {
    final HttpResponse response = request.response;
    response.headers
      ..set('X-Content-Type-Options', 'nosniff')
      ..set('Referrer-Policy', 'no-referrer')
      ..set('Cache-Control', 'no-store')
      ..set(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'self'; "
            "img-src 'self'; connect-src 'self'; base-uri 'none'; "
            "form-action 'none'; frame-ancestors 'none'",
      );
    if (!access.hostAllowed(request.headers.value('host'), port)) {
      return _text(
        response,
        HttpStatus.forbidden,
        access.refusedHost(port, request.headers.value('host')),
      );
    }
    if (request.method != 'GET' && request.method != 'HEAD') {
      return _text(response, HttpStatus.methodNotAllowed, 'Read-only.');
    }
    final List<String> path = request.uri.pathSegments;
    if (path case <String>['healthz']) return _text(response, 200, 'ok');
    final (bool allowed, String? cookie) = access.authorize(
      port: port,
      queryToken: request.uri.queryParameters['token'],
      cookies: request.cookies,
    );
    if (!allowed) {
      return _text(
        response,
        HttpStatus.unauthorized,
        PreviewAccess.missingToken,
      );
    }
    if (cookie != null) {
      response.headers.add('Set-Cookie', cookie);
      // Take the token out of the address bar and the history.
      if (path.isEmpty) {
        response
          ..statusCode = HttpStatus.seeOther
          ..headers.set('Location', '/');
        return response.close();
      }
    }
    switch (path) {
      case <String>[] || <String>['index.html']:
        return _send(response, 'text/html; charset=utf-8', previewHtml);
      case <String>['preview.js']:
        return _send(response, 'text/javascript; charset=utf-8', previewJs);
      case <String>['preview.css']:
        return _send(response, 'text/css; charset=utf-8', previewCss);
      case <String>['api', 'project']:
        return _send(response, 'application/json', jsonEncode(_snapshot));
      case <String>['api', 'events']:
        return _events(response);
      case <String>['cell', final String version, final String file]
          when RegExp(r'^\d+$').hasMatch(version) &&
              RegExp(r'^[a-z0-9-]+__[a-z0-9]+__[a-z]+\.png$').hasMatch(file):
        final File png = File(p.join(_out, version, file));
        if (png.existsSync()) {
          response.headers
            ..contentType = ContentType('image', 'png')
            ..set('Cache-Control', 'max-age=3600, immutable');
          await response.addStream(png.openRead());
          return response.close();
        }
    }
    return _text(response, HttpStatus.notFound, 'Not found.');
  }

  Future<void> _events(HttpResponse response) async {
    response.headers
      ..contentType = ContentType('text', 'event-stream')
      ..set('Cache-Control', 'no-cache');
    response.bufferOutput = false;
    response.write(': connected\n\n');
    await response.flush();
    if (_closed) return response.close();
    _listeners.add(response);
    _ping ??= Timer.periodic(const Duration(seconds: 15), (_) {
      for (final HttpResponse r in List<HttpResponse>.of(_listeners)) {
        try {
          r.write(': ping\n\n');
        } on Object {
          _listeners.remove(r);
        }
      }
    });
    unawaited(
      response.done.catchError((Object _) {}).whenComplete(() {
        _listeners.remove(response);
        if (_listeners.isEmpty) {
          _ping?.cancel();
          _ping = null;
        }
      }),
    );
  }

  Future<void> _send(HttpResponse response, String type, String body) {
    response.headers.set('Content-Type', type);
    response.write(body);
    return response.close();
  }

  Future<void> _text(HttpResponse response, int status, String body) {
    response.statusCode = status;
    return _send(response, 'text/plain; charset=utf-8', body);
  }

  /// Stops serving and watching; the caller closes the worker.
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _ping?.cancel();
    await _watching?.cancel();
    for (final HttpResponse r in List<HttpResponse>.of(_listeners)) {
      unawaited(r.close().catchError((Object _) {}));
    }
    _listeners.clear();
    await _server.close(force: true);
    await _queue;
    Directory(_out).deleteSync(recursive: true);
  }
}
