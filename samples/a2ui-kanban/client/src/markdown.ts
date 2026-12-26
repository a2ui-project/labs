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

import {renderMarkdown, type MarkdownRendererOptions} from '@a2ui/markdown-it';

/**
 * Renders the Markdown of `Text` components, with each image as its alt text.
 *
 * The A2UI Markdown subset has no images, but `@a2ui/markdown-it` still renders
 * them, and an image loads its URL as soon as it renders. A layout from the
 * model could put data model values in that URL and send them to any host.
 */
export async function renderMarkdownWithoutImages(
  value: string,
  options?: MarkdownRendererOptions,
): Promise<string> {
  // A template's content is inert, so the images don't load while they are removed.
  const template = document.createElement('template');
  template.innerHTML = await renderMarkdown(value, options);
  for (const image of template.content.querySelectorAll('img')) {
    image.replaceWith(image.alt);
  }
  return template.innerHTML;
}
