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

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void;

declare const sampleRate: number;

export const PCM_WORKLET_PROCESSOR_NAME = 'typeahead-pcm-processor';
export const TARGET_PCM_SAMPLE_RATE = 16000;

function floatToInt16(sample: number): number {
  if (!Number.isFinite(sample)) {
    return 0;
  }
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
}

/**
 * Converts mono Float32 audio samples into signed 16-bit little-endian PCM at
 * `targetSampleRate` (default 16 kHz) using a box-averaging downsample filter.
 */
export function downsampleToPcm16(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = TARGET_PCM_SAMPLE_RATE,
): Int16Array {
  if (inputSampleRate <= 0 || targetSampleRate <= 0) {
    throw new RangeError('Sample rates must be positive numbers.');
  }
  if (samples.length === 0) {
    return new Int16Array(0);
  }
  if (inputSampleRate === targetSampleRate) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) {
      out[i] = floatToInt16(samples[i]);
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.floor(samples.length / ratio);
  const out = new Int16Array(outputLength);

  if (ratio > 1) {
    for (let i = 0; i < outputLength; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      const count = Math.max(1, end - start);
      for (let j = start; j < start + count; j += 1) {
        sum += samples[j];
      }
      out[i] = floatToInt16(sum / count);
    }
    return out;
  }

  for (let i = 0; i < outputLength; i += 1) {
    const srcIndex = Math.min(samples.length - 1, Math.floor(i * ratio));
    out[i] = floatToInt16(samples[srcIndex]);
  }
  return out;
}

if (typeof AudioWorkletProcessor !== 'undefined' && typeof registerProcessor === 'function') {
  class TypeaheadPcmProcessor extends AudioWorkletProcessor {
    override process(inputs: Float32Array[][]): boolean {
      const channel = inputs[0]?.[0];
      if (channel && channel.length > 0) {
        const inputRate = typeof sampleRate === 'number' ? sampleRate : TARGET_PCM_SAMPLE_RATE;
        const pcm = downsampleToPcm16(channel, inputRate, TARGET_PCM_SAMPLE_RATE);
        if (pcm.byteLength > 0) {
          this.port.postMessage(pcm.buffer, [pcm.buffer]);
        }
      }
      return true;
    }
  }

  registerProcessor(PCM_WORKLET_PROCESSOR_NAME, TypeaheadPcmProcessor);
}
