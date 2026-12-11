/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {afterEach, describe, expect, it, vi} from 'vitest';

import {downsampleToPcm16} from '../src/pcm-worklet.js';
import type {VoiceMode} from '../src/types.js';
import {
  SCRIPTED_VOICE_SENTENCE,
  SCRIPTED_WORD_INTERVAL_MS,
  VoiceController,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
  type WebSocketLike,
} from '../src/voice-controller.js';

class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];

  binaryType: BinaryType = 'blob';
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  readonly sent: Array<string | ArrayBuffer | ArrayBufferView> = [];
  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    this.sent.push(data);
  }

  close(code = 1000, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({code, reason} as CloseEvent);
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emitClose(code: number, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({code, reason} as CloseEvent);
  }
}

class FakeSpeechRecognition implements SpeechRecognitionLike {
  static instances: FakeSpeechRecognition[] = [];

  continuous = false;
  interimResults = false;
  lang = '';
  onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  stopped = false;

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.stopped = true;
    this.onend?.();
  }

  emitResults(items: Array<{transcript: string; isFinal: boolean}>): void {
    const results = items.map(item => ({
      isFinal: item.isFinal,
      length: 1,
      0: {transcript: item.transcript},
    }));
    this.onresult?.({
      results: Object.assign(results, {length: results.length}),
    });
  }
}

afterEach(() => {
  FakeWebSocket.instances = [];
  FakeSpeechRecognition.instances = [];
  vi.useRealTimers();
});

describe('downsampleToPcm16', () => {
  it('downsamples 48 kHz to 16 kHz with exact 1/3 length and averaging', () => {
    const input = new Float32Array(480);
    for (let i = 0; i < 480; i += 1) {
      input[i] = i < 240 ? 0.5 : -0.5;
    }

    const pcm = downsampleToPcm16(input, 48000, 16000);
    expect(pcm).toBeInstanceOf(Int16Array);
    expect(pcm.length).toBe(160);
    expect(pcm[0]).toBe(Math.round(0.5 * 0x7fff));
    expect(pcm[159]).toBe(Math.round(-0.5 * 0x8000));
  });

  it('clamps samples outside [-1, 1] and passes through 16 kHz accurately', () => {
    const input = new Float32Array([-2.5, -1.0, 0.0, 0.5, 1.0, 3.25]);
    const pcm = downsampleToPcm16(input, 16000, 16000);

    expect(Array.from(pcm)).toEqual([-32768, -32768, 0, Math.round(0.5 * 0x7fff), 32767, 32767]);
  });
});

describe('VoiceController', () => {
  it('falls back to Web Speech when Gemini Live closes with 1008', async () => {
    const transcripts: Array<{text: string; isFinal: boolean}> = [];
    const modes: VoiceMode[] = [];
    const errors: string[] = [];

    const controller = new VoiceController(
      {
        onTranscript: (text, isFinal) => transcripts.push({text, isFinal}),
        onModeChange: mode => modes.push(mode),
        onError: message => errors.push(message),
      },
      {
        geminiLiveAvailable: true,
        wsUrl: 'ws://127.0.0.1:8010/ws/voice',
        webSocketCtor: FakeWebSocket,
        speechRecognitionCtor: FakeSpeechRecognition,
        mediaDevices: null,
        audioContextCtor: null,
        audioWorkletNodeCtor: null,
      },
    );

    await controller.startLive();
    expect(modes).toEqual(['gemini-live']);
    expect(FakeWebSocket.instances).toHaveLength(1);

    FakeWebSocket.instances[0].emitClose(1008, 'GEMINI_API_KEY not configured');
    expect(modes).toEqual(['gemini-live', 'web-speech']);
    expect(errors).toEqual([]);
    expect(FakeSpeechRecognition.instances).toHaveLength(1);

    const recognition = FakeSpeechRecognition.instances[0];
    expect(recognition.started).toBe(true);
    expect(recognition.continuous).toBe(true);
    expect(recognition.interimResults).toBe(true);

    recognition.emitResults([
      {transcript: 'Schedule a meeting ', isFinal: true},
      {transcript: 'with Priya', isFinal: false},
    ]);
    recognition.emitResults([{transcript: 'Schedule a meeting with Priya', isFinal: true}]);

    expect(transcripts).toEqual([
      {text: 'Schedule a meeting with Priya', isFinal: false},
      {text: 'Schedule a meeting with Priya', isFinal: true},
    ]);
  });

  it('streams PCM via AudioWorklet and sends audio_end on stop', async () => {
    const transcripts: Array<{text: string; isFinal: boolean}> = [];
    const modes: VoiceMode[] = [];
    const trackStop = vi.fn();
    const audioClose = vi.fn().mockResolvedValue(undefined);
    const addModule = vi.fn().mockResolvedValue(undefined);
    const sourceDisconnect = vi.fn();
    const workletDisconnect = vi.fn();
    let workletPort: {onmessage: ((event: MessageEvent) => void) | null} = {
      onmessage: null,
    };

    const controller = new VoiceController(
      {
        onTranscript: (text, isFinal) => transcripts.push({text, isFinal}),
        onModeChange: mode => modes.push(mode),
        onError: () => {},
      },
      {
        geminiLiveAvailable: true,
        wsUrl: 'ws://127.0.0.1:8010/ws/voice',
        webSocketCtor: FakeWebSocket,
        speechRecognitionCtor: null,
        mediaDevices: {
          getUserMedia: vi.fn().mockResolvedValue({
            getTracks: () => [{stop: trackStop}],
          } as unknown as MediaStream),
        },
        audioContextCtor: class {
          readonly sampleRate = 48000;
          readonly audioWorklet = {addModule};
          createMediaStreamSource() {
            return {connect: vi.fn(), disconnect: sourceDisconnect};
          }
          close() {
            return audioClose();
          }
        },
        audioWorkletNodeCtor: class {
          readonly port = workletPort;
          disconnect() {
            workletDisconnect();
          }
        },
      },
    );

    await controller.startLive();
    const ws = FakeWebSocket.instances[0];
    ws.emitOpen();
    await Promise.resolve();
    await Promise.resolve();

    expect(addModule).toHaveBeenCalledTimes(1);
    expect(String(addModule.mock.calls[0][0])).toContain('pcm-worklet.ts');

    const floatFrame = new Float32Array(480).fill(0.25);
    workletPort.onmessage?.({data: floatFrame} as MessageEvent);
    expect(ws.sent).toHaveLength(1);
    expect(ws.sent[0]).toBeInstanceOf(Int16Array);
    expect((ws.sent[0] as Int16Array).byteLength).toBe(160 * 2);
    expect((ws.sent[0] as Int16Array)[0]).toBe(Math.round(0.25 * 0x7fff));

    ws.onmessage?.({
      data: JSON.stringify({
        type: 'transcript',
        text: 'Schedule a meeting',
        is_final: false,
      }),
    } as MessageEvent);
    expect(transcripts).toEqual([{text: 'Schedule a meeting', isFinal: false}]);

    controller.stop();
    expect(ws.sent[1]).toBe(JSON.stringify({type: 'audio_end'}));
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(audioClose).toHaveBeenCalledTimes(1);
    expect(sourceDisconnect).toHaveBeenCalledTimes(1);
    expect(workletDisconnect).toHaveBeenCalledTimes(1);
    expect(modes).toEqual(['gemini-live', 'idle']);
  });

  it('passes through ArrayBuffer and non-Float32 views without copying while downsampling Float32Array', async () => {
    const workletPort: {onmessage: ((event: MessageEvent) => void) | null} = {
      onmessage: null,
    };

    const controller = new VoiceController(
      {
        onTranscript: () => {},
        onModeChange: () => {},
        onError: () => {},
      },
      {
        geminiLiveAvailable: true,
        wsUrl: 'ws://127.0.0.1:8010/ws/voice',
        webSocketCtor: FakeWebSocket,
        speechRecognitionCtor: null,
        mediaDevices: {
          getUserMedia: vi.fn().mockResolvedValue({
            getTracks: () => [{stop: vi.fn()}],
          } as unknown as MediaStream),
        },
        audioContextCtor: class {
          readonly sampleRate = 48000;
          readonly audioWorklet = {addModule: vi.fn().mockResolvedValue(undefined)};
          createMediaStreamSource() {
            return {connect: vi.fn(), disconnect: vi.fn()};
          }
          close() {
            return Promise.resolve();
          }
        },
        audioWorkletNodeCtor: class {
          readonly port = workletPort;
          disconnect() {}
        },
      },
    );

    await controller.startLive();
    const ws = FakeWebSocket.instances[0];
    ws.emitOpen();
    await Promise.resolve();
    await Promise.resolve();

    const floatFrame = new Float32Array(480).fill(0.5);
    workletPort.onmessage?.({data: floatFrame} as MessageEvent);
    expect(ws.sent).toHaveLength(1);
    expect(ws.sent[0]).toBeInstanceOf(Int16Array);
    expect((ws.sent[0] as Int16Array).length).toBe(160);
    expect((ws.sent[0] as Int16Array)[0]).toBe(Math.round(0.5 * 0x7fff));

    const pcmView = new Int16Array([10, 20, 30, 40]).subarray(1, 3);
    workletPort.onmessage?.({data: pcmView} as MessageEvent);
    expect(ws.sent).toHaveLength(2);
    expect(ws.sent[1]).toBe(pcmView);

    const rawBuffer = new Int16Array([50, 60]).buffer;
    workletPort.onmessage?.({data: rawBuffer} as MessageEvent);
    expect(ws.sent).toHaveLength(3);
    expect(ws.sent[2]).toBe(rawBuffer);

    workletPort.onmessage?.({data: new Int16Array(0)} as MessageEvent);
    workletPort.onmessage?.({data: {unexpected: true}} as MessageEvent);
    expect(ws.sent).toHaveLength(3);

    controller.stop();
  });

  it('reports an error and returns to idle on 1008 when Web Speech is unavailable', async () => {
    const modes: VoiceMode[] = [];
    const errors: string[] = [];
    const controller = new VoiceController(
      {
        onTranscript: () => {},
        onModeChange: mode => modes.push(mode),
        onError: message => errors.push(message),
      },
      {
        geminiLiveAvailable: true,
        wsUrl: 'ws://127.0.0.1:8010/ws/voice',
        webSocketCtor: FakeWebSocket,
        speechRecognitionCtor: null,
        mediaDevices: null,
        audioContextCtor: null,
        audioWorkletNodeCtor: null,
      },
    );

    await controller.startLive();
    FakeWebSocket.instances[0].emitClose(1008, 'GEMINI_API_KEY not configured');
    expect(modes).toEqual(['gemini-live', 'idle']);
    expect(errors).toEqual(['GEMINI_API_KEY not configured']);
  });

  it('reports unavailable live voice and descriptive tooltip when neither backend exists', () => {
    const controller = new VoiceController(
      {
        onTranscript: () => {},
        onModeChange: () => {},
        onError: () => {},
      },
      {
        geminiLiveAvailable: false,
        speechRecognitionCtor: null,
      },
    );

    expect(controller.isWebSpeechSupported()).toBe(false);
    expect(controller.isLiveVoiceAvailable()).toBe(false);
    const tooltip = controller.getUnavailableTooltip();
    expect(tooltip).toBeTypeOf('string');
    expect(tooltip).toContain('GEMINI_API_KEY');
    expect(tooltip).toContain('Web Speech');

    controller.setGeminiLiveAvailable(true);
    expect(controller.isLiveVoiceAvailable()).toBe(true);
    expect(controller.getUnavailableTooltip()).toBeNull();
  });

  it('emits cumulative scripted words on fake timers and stops cleanly mid-sentence', () => {
    vi.useFakeTimers();

    const transcripts: Array<{text: string; isFinal: boolean}> = [];
    const modes: VoiceMode[] = [];
    const controller = new VoiceController(
      {
        onTranscript: (text, isFinal) => transcripts.push({text, isFinal}),
        onModeChange: mode => modes.push(mode),
        onError: () => {},
      },
      {
        geminiLiveAvailable: false,
        speechRecognitionCtor: null,
      },
    );

    controller.playScriptedVoice();
    expect(modes).toEqual(['scripted']);

    vi.advanceTimersByTime(SCRIPTED_WORD_INTERVAL_MS * 3);
    expect(transcripts).toEqual([
      {text: 'Schedule', isFinal: false},
      {text: 'Schedule a', isFinal: false},
      {text: 'Schedule a meeting', isFinal: false},
    ]);

    controller.stop();
    expect(modes).toEqual(['scripted', 'idle']);

    vi.advanceTimersByTime(SCRIPTED_WORD_INTERVAL_MS * 20);
    expect(transcripts).toHaveLength(3);

    // Full run emits all words and returns to idle automatically.
    const fullTranscripts: Array<{text: string; isFinal: boolean}> = [];
    const fullModes: VoiceMode[] = [];
    const fullController = new VoiceController(
      {
        onTranscript: (text, isFinal) => fullTranscripts.push({text, isFinal}),
        onModeChange: mode => fullModes.push(mode),
        onError: () => {},
      },
      {
        geminiLiveAvailable: false,
        speechRecognitionCtor: null,
      },
    );

    const expectedWords = SCRIPTED_VOICE_SENTENCE.split(' ');
    fullController.playScriptedVoice();
    vi.advanceTimersByTime(SCRIPTED_WORD_INTERVAL_MS * expectedWords.length);

    expect(fullTranscripts).toHaveLength(expectedWords.length);
    expect(fullTranscripts[fullTranscripts.length - 1]).toEqual({
      text: SCRIPTED_VOICE_SENTENCE,
      isFinal: true,
    });
    expect(fullModes).toEqual(['scripted', 'idle']);
  });
});
