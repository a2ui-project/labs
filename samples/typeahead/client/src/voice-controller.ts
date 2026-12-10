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

import {
  PCM_WORKLET_PROCESSOR_NAME,
  TARGET_PCM_SAMPLE_RATE,
  downsampleToPcm16,
} from './pcm-worklet.js';
import pcmWorkletModuleUrl from './pcm-worklet.ts?worker&url';
import type {VoiceEvent, VoiceMode} from './types.js';

export const SCRIPTED_VOICE_SENTENCE =
  'Schedule a meeting with Priya Tuesday at 3pm for 30 min on video';
export const SCRIPTED_WORD_INTERVAL_MS = 470;

const UNAVAILABLE_TOOLTIP =
  'Live microphone transcription requires GEMINI_API_KEY or a browser with Web Speech API. Use Play voice for scripted playback.';

const WS_CONNECTING = 0;
const WS_OPEN = 1;
const WS_CLOSE_NORMAL = 1000;
const WS_CLOSE_NO_STATUS = 1005;
const WS_CLOSE_POLICY_VIOLATION = 1008;

export interface VoiceCallbacks {
  onTranscript: (text: string, isFinal: boolean) => void;
  onModeChange: (mode: VoiceMode) => void;
  onError: (message: string) => void;
}

export interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike {
  readonly results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface WebSocketLike {
  binaryType: BinaryType;
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketCtor = new (url: string) => WebSocketLike;

export interface MediaDevicesLike {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
}

export interface AudioWorkletNodeLike {
  readonly port: Pick<MessagePort, 'onmessage'>;
  disconnect(): void;
}

export interface AudioContextLike {
  readonly sampleRate: number;
  readonly audioWorklet: {addModule(moduleURL: string | URL): Promise<void>};
  createMediaStreamSource(stream: MediaStream): {
    connect(destination: unknown): void;
    disconnect(): void;
  };
  close(): Promise<void>;
}

export type AudioContextCtor = new () => AudioContextLike;
export type AudioWorkletNodeCtor = new (
  context: AudioContextLike,
  name: string,
) => AudioWorkletNodeLike;

export interface VoiceControllerOptions {
  geminiLiveAvailable?: boolean;
  wsUrl?: string;
  speechRecognitionCtor?: SpeechRecognitionCtor | null;
  webSocketCtor?: WebSocketCtor;
  mediaDevices?: MediaDevicesLike | null;
  audioContextCtor?: AudioContextCtor | null;
  audioWorkletNodeCtor?: AudioWorkletNodeCtor | null;
}

interface SpeechWindow {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

function resolveDefaultWsUrl(): string {
  if (typeof window === 'undefined' || !window.location?.host) {
    return 'ws://127.0.0.1:8010/ws/voice';
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/voice`;
}

function detectSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const speechWindow = window as unknown as SpeechWindow;
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function detectMediaDevices(): MediaDevicesLike | null {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
    return null;
  }
  return navigator.mediaDevices;
}

function detectAudioContextCtor(): AudioContextCtor | null {
  if (typeof AudioContext === 'undefined') {
    return null;
  }
  return AudioContext as unknown as AudioContextCtor;
}

function detectAudioWorkletNodeCtor(): AudioWorkletNodeCtor | null {
  if (typeof AudioWorkletNode === 'undefined') {
    return null;
  }
  return AudioWorkletNode as unknown as AudioWorkletNodeCtor;
}

function parseVoiceEvent(data: unknown): VoiceEvent | null {
  if (typeof data !== 'string') {
    return null;
  }
  try {
    const parsed = JSON.parse(data) as Partial<VoiceEvent>;
    if (parsed.type === 'transcript' && typeof parsed.text === 'string') {
      return {
        type: 'transcript',
        text: parsed.text,
        is_final: Boolean(parsed.is_final),
      };
    }
    if (parsed.type === 'error' && typeof parsed.message === 'string') {
      return {type: 'error', message: parsed.message};
    }
  } catch {
    return null;
  }
  return null;
}

function combineSpeechResults(results: SpeechRecognitionResultListLike): {
  text: string;
  isFinal: boolean;
} {
  let finalText = '';
  let interimText = '';
  let allFinal = results.length > 0;
  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    const transcript = result[0]?.transcript ?? '';
    if (result.isFinal) {
      finalText += transcript;
    } else {
      interimText += transcript;
      allFinal = false;
    }
  }
  return {
    text: `${finalText}${interimText}`.trim(),
    isFinal: allFinal,
  };
}

function encodeWorkletPayload(data: unknown, inputSampleRate: number): ArrayBuffer | null {
  if (data instanceof ArrayBuffer) {
    return data;
  }
  if (data instanceof Float32Array) {
    const pcm = downsampleToPcm16(data, inputSampleRate, TARGET_PCM_SAMPLE_RATE);
    return pcm.buffer as ArrayBuffer;
  }
  if (ArrayBuffer.isView(data)) {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  }
  return null;
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export class VoiceController {
  private readonly callbacks: VoiceCallbacks;
  private readonly wsUrl: string;
  private readonly speechRecognitionCtor: SpeechRecognitionCtor | null;
  private readonly webSocketCtor: WebSocketCtor;
  private readonly mediaDevices: MediaDevicesLike | null;
  private readonly audioContextCtor: AudioContextCtor | null;
  private readonly audioWorkletNodeCtor: AudioWorkletNodeCtor | null;

  private geminiLiveAvailable: boolean;
  private currentMode: VoiceMode = 'idle';
  private sessionSeq = 0;
  private socket: WebSocketLike | null = null;
  private recognition: SpeechRecognitionLike | null = null;
  private scriptedTimer: ReturnType<typeof setInterval> | null = null;
  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContextLike | null = null;
  private sourceNode: {disconnect(): void} | null = null;
  private workletNode: AudioWorkletNodeLike | null = null;

  constructor(callbacks: VoiceCallbacks, options: VoiceControllerOptions = {}) {
    this.callbacks = callbacks;
    this.geminiLiveAvailable = options.geminiLiveAvailable ?? false;
    this.wsUrl = options.wsUrl ?? resolveDefaultWsUrl();
    this.speechRecognitionCtor =
      options.speechRecognitionCtor !== undefined
        ? options.speechRecognitionCtor
        : detectSpeechRecognitionCtor();
    this.webSocketCtor = options.webSocketCtor ?? (WebSocket as unknown as WebSocketCtor);
    this.mediaDevices =
      options.mediaDevices !== undefined ? options.mediaDevices : detectMediaDevices();
    this.audioContextCtor =
      options.audioContextCtor !== undefined ? options.audioContextCtor : detectAudioContextCtor();
    this.audioWorkletNodeCtor =
      options.audioWorkletNodeCtor !== undefined
        ? options.audioWorkletNodeCtor
        : detectAudioWorkletNodeCtor();
  }

  get mode(): VoiceMode {
    return this.currentMode;
  }

  setGeminiLiveAvailable(available: boolean): void {
    this.geminiLiveAvailable = available;
  }

  isWebSpeechSupported(): boolean {
    return this.speechRecognitionCtor !== null;
  }

  isLiveVoiceAvailable(): boolean {
    return this.geminiLiveAvailable || this.isWebSpeechSupported();
  }

  getUnavailableTooltip(): string | null {
    return this.isLiveVoiceAvailable() ? null : UNAVAILABLE_TOOLTIP;
  }

  async startLive(): Promise<void> {
    this.stop();
    if (this.geminiLiveAvailable) {
      this.startGeminiLive();
      return;
    }
    if (this.isWebSpeechSupported()) {
      this.startWebSpeech();
      return;
    }
    this.callbacks.onError(UNAVAILABLE_TOOLTIP);
    this.setMode('idle');
  }

  playScriptedVoice(
    sentence = SCRIPTED_VOICE_SENTENCE,
    intervalMs = SCRIPTED_WORD_INTERVAL_MS,
  ): void {
    this.stop();
    const words = sentence.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      return;
    }
    const sessionId = this.sessionSeq;
    this.setMode('scripted');
    let index = 0;
    this.scriptedTimer = setInterval(() => {
      if (sessionId !== this.sessionSeq) {
        this.clearScriptedTimer();
        return;
      }
      index += 1;
      const accumulated = words.slice(0, index).join(' ');
      const isLast = index >= words.length;
      this.callbacks.onTranscript(accumulated, isLast);
      if (isLast) {
        this.clearScriptedTimer();
        this.setMode('idle');
      }
    }, intervalMs);
  }

  stop(): void {
    this.sessionSeq += 1;
    this.clearScriptedTimer();
    this.closeSocket();
    this.cleanupAudio();
    this.stopRecognition();
    this.setMode('idle');
  }

  private setMode(next: VoiceMode): void {
    if (this.currentMode === next) {
      return;
    }
    this.currentMode = next;
    this.callbacks.onModeChange(next);
  }

  private clearScriptedTimer(): void {
    if (this.scriptedTimer !== null) {
      clearInterval(this.scriptedTimer);
      this.scriptedTimer = null;
    }
  }

  private closeSocket(): void {
    const ws = this.socket;
    this.socket = null;
    if (!ws) {
      return;
    }
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    if (ws.readyState === WS_OPEN) {
      try {
        ws.send(JSON.stringify({type: 'audio_end'}));
      } catch {
        // Ignore send failures while tearing down.
      }
    }
    if (ws.readyState === WS_CONNECTING || ws.readyState === WS_OPEN) {
      try {
        ws.close(WS_CLOSE_NORMAL);
      } catch {
        // Ignore close failures while tearing down.
      }
    }
  }

  private stopRecognition(): void {
    const rec = this.recognition;
    this.recognition = null;
    if (!rec) {
      return;
    }
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      rec.stop();
    } catch {
      // Ignore stop failures if recognition already ended.
    }
  }

  private cleanupAudio(): void {
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      try {
        this.workletNode.disconnect();
      } catch {
        // Ignore disconnect failures during cleanup.
      }
      this.workletNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore disconnect failures during cleanup.
      }
      this.sourceNode = null;
    }
    stopMediaStream(this.mediaStream);
    this.mediaStream = null;
    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      void ctx.close().catch(() => {});
    }
  }

  private startGeminiLive(): void {
    const sessionId = this.sessionSeq;
    const ws = new this.webSocketCtor(this.wsUrl);
    ws.binaryType = 'arraybuffer';
    this.socket = ws;
    this.setMode('gemini-live');

    let receivedTranscript = false;
    let reportedError = false;

    ws.onopen = () => {
      if (sessionId !== this.sessionSeq || this.socket !== ws) {
        return;
      }
      void this.startAudioCapture(ws, sessionId);
    };

    ws.onmessage = (event: MessageEvent) => {
      if (sessionId !== this.sessionSeq || this.socket !== ws) {
        return;
      }
      const parsed = parseVoiceEvent(event.data);
      if (!parsed) {
        return;
      }
      if (parsed.type === 'transcript') {
        receivedTranscript = true;
        this.callbacks.onTranscript(parsed.text, parsed.is_final);
      } else {
        reportedError = true;
        this.callbacks.onError(parsed.message);
      }
    };

    ws.onerror = () => {
      // Wait for onclose so 1008 can cleanly fall back to Web Speech.
    };

    ws.onclose = (event: CloseEvent) => {
      if (sessionId !== this.sessionSeq || this.socket !== ws) {
        return;
      }
      this.socket = null;
      this.cleanupAudio();
      this.handleGeminiLiveClose(event, receivedTranscript, reportedError);
    };
  }

  private handleGeminiLiveClose(
    event: CloseEvent,
    receivedTranscript: boolean,
    reportedError: boolean,
  ): void {
    if (event.code === WS_CLOSE_POLICY_VIOLATION && !receivedTranscript) {
      if (this.isWebSpeechSupported()) {
        this.startWebSpeech();
        return;
      }
      this.callbacks.onError(event.reason || 'Gemini Live voice transcription is unavailable.');
      this.setMode('idle');
      return;
    }

    const isNormalClose = event.code === WS_CLOSE_NORMAL || event.code === WS_CLOSE_NO_STATUS;
    if (!isNormalClose && !reportedError) {
      this.callbacks.onError(event.reason || 'Voice connection closed unexpectedly.');
    }
    this.setMode('idle');
  }

  private isActiveSocket(sessionId: number, ws: WebSocketLike): boolean {
    return sessionId === this.sessionSeq && this.socket === ws;
  }

  private async startAudioCapture(ws: WebSocketLike, sessionId: number): Promise<void> {
    if (!this.mediaDevices || !this.audioContextCtor || !this.audioWorkletNodeCtor) {
      return;
    }
    let stream: MediaStream | null = null;
    let ctx: AudioContextLike | null = null;
    try {
      stream = await this.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (!this.isActiveSocket(sessionId, ws)) {
        stopMediaStream(stream);
        return;
      }
      ctx = new this.audioContextCtor();
      await ctx.audioWorklet.addModule(pcmWorkletModuleUrl);
      if (!this.isActiveSocket(sessionId, ws)) {
        this.disposeStaleAudio(stream, ctx);
        return;
      }
      this.attachAudioWorklet(ws, sessionId, stream, ctx, this.audioWorkletNodeCtor);
    } catch (error: unknown) {
      this.disposeStaleAudio(stream, ctx);
      this.handleAudioCaptureFailure(ws, sessionId, error);
    }
  }

  private attachAudioWorklet(
    ws: WebSocketLike,
    sessionId: number,
    stream: MediaStream,
    ctx: AudioContextLike,
    workletCtor: AudioWorkletNodeCtor,
  ): void {
    const source = ctx.createMediaStreamSource(stream);
    const worklet = new workletCtor(ctx, PCM_WORKLET_PROCESSOR_NAME);
    const inputRate = ctx.sampleRate;
    worklet.port.onmessage = (event: MessageEvent) => {
      if (!this.isActiveSocket(sessionId, ws) || ws.readyState !== WS_OPEN) {
        return;
      }
      const buffer = encodeWorkletPayload(event.data, inputRate);
      if (buffer && buffer.byteLength > 0) {
        ws.send(buffer);
      }
    };
    source.connect(worklet);
    this.mediaStream = stream;
    this.audioContext = ctx;
    this.sourceNode = source;
    this.workletNode = worklet;
  }

  private disposeStaleAudio(stream: MediaStream | null, ctx: AudioContextLike | null): void {
    stopMediaStream(stream);
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }

  private handleAudioCaptureFailure(ws: WebSocketLike, sessionId: number, error: unknown): void {
    if (!this.isActiveSocket(sessionId, ws)) {
      return;
    }
    this.closeSocket();
    this.cleanupAudio();
    const message = error instanceof Error ? error.message : 'Unable to access microphone audio.';
    this.callbacks.onError(message);
    this.setMode('idle');
  }

  private startWebSpeech(): void {
    const ctor = this.speechRecognitionCtor;
    if (!ctor) {
      this.callbacks.onError(UNAVAILABLE_TOOLTIP);
      this.setMode('idle');
      return;
    }
    const sessionId = this.sessionSeq;
    const recognition = new ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (sessionId !== this.sessionSeq || this.recognition !== recognition) {
        return;
      }
      const {text, isFinal} = combineSpeechResults(event.results);
      if (text) {
        this.callbacks.onTranscript(text, isFinal);
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (sessionId !== this.sessionSeq || this.recognition !== recognition) {
        return;
      }
      if (event.error === 'aborted') {
        return;
      }
      this.callbacks.onError(event.message || `Speech recognition error: ${event.error}`);
    };

    recognition.onend = () => {
      if (sessionId !== this.sessionSeq || this.recognition !== recognition) {
        return;
      }
      this.recognition = null;
      this.setMode('idle');
    };

    this.recognition = recognition;
    this.setMode('web-speech');
    recognition.start();
  }
}
