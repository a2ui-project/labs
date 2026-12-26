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

// The preview server with a real render worker: what it serves, to whom,
// and the reload after a change.

// Each group starts a Flutter render worker.
@Timeout(Duration(minutes: 5))
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:craft_studio/craft_studio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

/// A GET of [path] on [server], with [host] as the `Host` header.
Future<HttpClientResponse> get(
  PreviewServer server,
  String path, {
  String? host,
  String method = 'GET',
  List<Cookie> cookies = const <Cookie>[],
}) async {
  final HttpClient client = HttpClient();
  final HttpClientRequest request = await client.openUrl(
    method,
    Uri.parse('http://127.0.0.1:${server.port}$path'),
  );
  request.followRedirects = false;
  if (host != null) request.headers.set('host', host);
  request.cookies.addAll(cookies);
  final HttpClientResponse response = await request.close();
  client.close();
  return response;
}

Future<String> body(HttpClientResponse r) => r.transform(utf8.decoder).join();

void main() {
  late FlutterWorker worker;
  late Directory root;
  late String project;

  // The tests run in the package, which is where the worker runs from.
  setUpAll(() async {
    worker = await FlutterWorker.start(home: Directory.current.path);
  });
  tearDownAll(() => worker.close());
  setUp(() {
    root = Directory.systemTemp.createTempSync('craft_studio_preview');
    project = p.join(root.path, 'card');
    scaffold(project);
  });
  tearDown(() => root.deleteSync(recursive: true));

  Future<PreviewServer> start({PreviewAccess? access, double? scale}) async {
    final PreviewServer server = await PreviewServer.start(
      project,
      worker: worker,
      port: 0,
      access: access,
      filter: CellFilter.parse(sizes: 'compact', modes: 'light'),
      scale: scale ?? 2,
    );
    addTearDown(server.close);
    await server.idle;
    return server;
  }

  test('serves the page, the snapshot and the PNGs', () async {
    final PreviewServer server = await start();
    final HttpClientResponse page = await get(server, '/');
    expect(page.statusCode, 200);
    expect(
      page.headers.value('content-security-policy'),
      contains("default-src 'none'"),
    );
    expect(await body(page), contains('<script src="/preview.js"'));
    expect((await get(server, '/preview.js')).statusCode, 200);
    expect((await get(server, '/preview.css')).statusCode, 200);

    final Map<String, Object?> snapshot =
        jsonDecode(await body(await get(server, '/api/project')))
            as Map<String, Object?>;
    expect(snapshot, containsPair('project', 'card'));
    expect(snapshot, containsPair('version', 1));
    expect(snapshot, containsPair('rendering', false));
    final Map<String, Object?> index =
        snapshot['index']! as Map<String, Object?>;
    expect(index, containsPair('rendered', 2));
    final List<Object?> cells = index['cells']! as List<Object?>;
    final String file =
        (cells.first! as Map<String, Object?>)['file']! as String;
    final HttpClientResponse png = await get(server, '/cell/1/$file');
    expect(png.statusCode, 200);
    expect(png.headers.contentType?.mimeType, 'image/png');
    expect(
      (await png.toList()).expand((List<int> b) => b).length,
      greaterThan(1000),
    );
  });

  test('renders at the scale it was given', () async {
    Future<int> pngWidth(PreviewServer server) async {
      final Map<String, Object?> snapshot =
          jsonDecode(await body(await get(server, '/api/project')))
              as Map<String, Object?>;
      final Map<String, Object?> cell =
          ((snapshot['index']! as Map<String, Object?>)['cells']!
                      as List<Object?>)
                  .first!
              as Map<String, Object?>;
      final List<int> png = (await (await get(
        server,
        '/cell/${snapshot['version']}/${cell['file']}',
      )).toList()).expand((List<int> b) => b).toList();
      // The IHDR chunk's width, big-endian.
      return (png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19];
    }

    final PreviewServer byDefault = await start();
    expect(await pngWidth(byDefault), 760);
    await byDefault.close();
    expect(await pngWidth(await start(scale: 1)), 380);
  });

  test('refuses other hosts, writes, and paths outside its files', () async {
    final PreviewServer server = await start();
    final int port = server.port;
    expect(
      (await get(server, '/', host: 'evil.example:$port')).statusCode,
      403,
    );
    expect((await get(server, '/', host: '10.0.0.5:$port')).statusCode, 403);
    expect((await get(server, '/', host: 'localhost:$port')).statusCode, 200);
    expect((await get(server, '/api/project', method: 'POST')).statusCode, 405);
    for (final String path in <String>[
      '/cell/1/..%2F..%2Fcard.craft',
      '/cell/1/short__compact__light.json',
      '/cell/x/short__compact__light.png',
      '/card.craft',
      '/cell/9/short__compact__light.png',
    ]) {
      expect((await get(server, path)).statusCode, 404, reason: path);
    }
  });

  test('renders again and tells the page when a file changes', () async {
    final PreviewServer server = await start();
    final HttpClientResponse events = await get(server, '/api/events');
    expect(events.headers.contentType?.mimeType, 'text/event-stream');
    final StreamIterator<String> lines = StreamIterator<String>(
      events.transform(utf8.decoder).transform(const LineSplitter()),
    );
    final File library = File(p.join(project, 'card.craft'));
    library.writeAsStringSync(
      library.readAsStringSync().replaceFirst('"Done"', '"Finish"'),
    );
    Map<String, Object?>? last;
    while (await lines.moveNext()) {
      if (!lines.current.startsWith('data: ')) continue;
      last = jsonDecode(lines.current.substring(6)) as Map<String, Object?>;
      if (last['version'] == 2 && last['rendering'] == false) break;
    }
    expect(last, <String, Object?>{'version': 2, 'rendering': false});
    final Map<String, Object?> snapshot =
        jsonDecode(await body(await get(server, '/api/project')))
            as Map<String, Object?>;
    expect(snapshot, containsPair('version', 2));
    unawaited(lines.cancel());
  });

  test('remote: every request but /healthz needs the token', () async {
    final PreviewServer server = await start(
      access: PreviewAccess.remote(hostnames: <String>['box'], token: 'secret'),
    );
    final int port = server.port;
    expect(server.url, endsWith(':$port/?token=secret'));
    expect((await get(server, '/', host: 'box:$port')).statusCode, 401);
    expect((await get(server, '/api/project')).statusCode, 401);
    expect((await get(server, '/healthz', host: 'box:$port')).statusCode, 200);
    expect((await get(server, '/?token=wrong')).statusCode, 401);
    final HttpClientResponse first = await get(
      server,
      '/?token=secret',
      host: 'box:$port',
    );
    expect(first.statusCode, HttpStatus.seeOther);
    expect(first.headers.value('location'), '/');
    final Cookie cookie = first.cookies.single;
    expect(cookie.httpOnly, isTrue);
    expect((await get(server, '/', cookies: <Cookie>[cookie])).statusCode, 200);
    final HttpClientResponse api = await get(
      server,
      '/api/project',
      cookies: <Cookie>[cookie],
    );
    expect(api.statusCode, 200);
    final String json = await body(api);
    expect(
      json,
      isNot(contains(root.path)),
      reason: 'no paths of this machine',
    );
    expect(json, contains('"cells"'));
    expect(
      (await get(server, '/', host: 'evil.example:$port')).statusCode,
      403,
    );
  });

  test('SSE stays connected across a parse-error save and recovery', () async {
    final PreviewServer server = await start();
    final HttpClientResponse events = await get(server, '/api/events');
    final StreamIterator<String> lines = StreamIterator<String>(
      events.transform(utf8.decoder).transform(const LineSplitter()),
    );
    final File library = File(p.join(project, 'card.craft'));
    final String original = library.readAsStringSync();

    Future<Map<String, Object?>?> until(int version) async {
      Map<String, Object?>? last;
      while (await lines.moveNext().timeout(const Duration(seconds: 60))) {
        if (!lines.current.startsWith('data: ')) continue;
        last = jsonDecode(lines.current.substring(6)) as Map<String, Object?>;
        if (last['version'] == version && last['rendering'] == false) break;
      }
      return last;
    }

    // A syntax error: the render skips the worker, so both events of the
    // render go out in the same turn.
    library.writeAsStringSync('widget broken = {{{');
    expect(await until(2), <String, Object?>{'version': 2, 'rendering': false});

    // The same listener still hears about the recovery.
    library.writeAsStringSync(original);
    expect(await until(3), <String, Object?>{'version': 3, 'rendering': false});
    unawaited(lines.cancel());
  });

  test('a busy last port fails to bind instead of passing 65535', () async {
    ServerSocket? taken;
    try {
      taken = await ServerSocket.bind(InternetAddress.loopbackIPv4, 65535);
    } on SocketException {
      // Taken already, which is what the test needs.
    }
    addTearDown(() => taken?.close());
    await expectLater(
      PreviewServer.start(project, worker: worker, port: 65535),
      throwsA(isA<SocketException>()),
    );
  });

  test(
    'a save immediately before close() does not render after close',
    () async {
      // The server's output goes to a temporary directory of the test's own.
      final Directory tmp = Directory(p.join(root.path, 'tmp'))..createSync();
      List<FileSystemEntity> previewDirs() => tmp.listSync();
      await IOOverrides.runZoned(() async {
        final PreviewServer server = await PreviewServer.start(
          project,
          worker: worker,
          port: 0,
          filter: CellFilter.parse(sizes: 'compact', modes: 'light'),
        );
        await server.idle;
        expect(previewDirs(), hasLength(1));

        // Trigger the debounce right before closing.
        final File library = File(p.join(project, 'card.craft'));
        library.writeAsStringSync('${library.readAsStringSync()}\n');
        // Let the watcher see the write, then close inside the quiet time.
        await Future<void>.delayed(const Duration(milliseconds: 50));
        await server.close();
        expect(previewDirs(), isEmpty);

        // Wait past watchProject's quiet time.
        await Future<void>.delayed(const Duration(milliseconds: 300));
        expect(previewDirs(), isEmpty);
      }, getSystemTempDirectory: () => tmp);
    },
  );
}
