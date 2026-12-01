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

/**
 * Empty browser stub for Node's `fs` and `path` modules.
 *
 * `@a2ui/agent` imports `fs` and `path` at module top level inside
 * `FileSystemCatalogProvider` and `Skill.write`, neither of which runs in the
 * browser demo. Vite aliases `fs` and `path` here so the bundle stays browser-safe.
 */

function unsupported(name: string): never {
  throw new Error(`${name} is not available in the browser.`);
}

export function readFileSync(): never {
  unsupported('fs.readFileSync');
}

export function mkdirSync(): never {
  unsupported('fs.mkdirSync');
}

export function writeFileSync(): never {
  unsupported('fs.writeFileSync');
}

export function existsSync(): boolean {
  return false;
}

export function realpathSync(): never {
  unsupported('fs.realpathSync');
}

export function rmSync(): never {
  unsupported('fs.rmSync');
}

export const sep = '/';

export function join(...parts: string[]): string {
  return parts.join('/');
}

export function resolve(...parts: string[]): string {
  return parts.join('/');
}

export function dirname(filePath: string): string {
  const index = filePath.lastIndexOf('/');
  return index <= 0 ? '.' : filePath.slice(0, index);
}

export function isAbsolute(filePath: string): boolean {
  return filePath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(filePath);
}

export const posix = {sep, join, resolve, dirname, isAbsolute};
export const win32 = {sep: '\\', join, resolve, dirname, isAbsolute};

export default {
  readFileSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  realpathSync,
  rmSync,
  sep,
  join,
  resolve,
  dirname,
  isAbsolute,
  posix,
  win32,
};
