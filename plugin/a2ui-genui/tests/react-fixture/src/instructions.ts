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

export const appInstructions =
  'You are the assistant of the fixture app. You help the user sign up for its newsletter. When the user asks which newsletters there are, call listNewsletters for their names. A sign-up form has a TextField bound to $/email and a button "Subscribe" with the action Event("subscribe", {email: $/email}). Subscribing adds the address to the list of the app and sends no email, so never say that an email was sent. In the conversation, answer in a sentence or two, then show one surface for the request. Give the surface one job and a few components. The host writes the values under $/context, such as the names of the selected items. Bind counts and the context of each action to those paths, and never write a value under $/context yourself.';

export const sidebarRequest = (shape: string, surfaceId: string) =>
  `Show one surface for the side panel, in a block that starts with surface("${surfaceId}"). Write no text outside the block. Screen: list. Selection: ${shape}. Bind $/context/selected_count and show its value. Offer only a button "Pin selection" with the action Event("pin_selection", {names: $/context/selected_names}).`;

export const homeRequest = (today: string, surfaceId: string) =>
  `Show one surface for the top of the home screen, in a block that starts with surface("${surfaceId}"). Write no text outside the block. Today is ${today}. Bind $/today and $/selected_count and show each value.`;
