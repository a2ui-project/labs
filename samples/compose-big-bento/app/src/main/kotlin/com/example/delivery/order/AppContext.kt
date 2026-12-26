/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.example.delivery.order

import com.example.delivery.Brand
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/**
 * The `<app-context>` block that starts every turn that the app sends to the model: a prompt, an
 * action or an error. It is the truth about the order, so the system instruction has nothing that
 * changes, and the chat never shows it.
 *
 * ```
 * <app-context>
 * {"order":{…the order…,"statusLabel":"…",
 *           "eta":{"seconds":2040,"minutes":34,"clock":"19:48"}},
 *  "now":"2026-12-01T19:14:00"}
 * </app-context>
 * ```
 */
object AppContext {
    /**
     * Renders the block for [order], which is due at [etaAt], as of [now].
     *
     * The app computes the status label and every `eta` field here, so that the model never has to
     * calculate: it copies them.
     *
     * @param zone the time zone of the times in the block
     */
    fun render(
        order: DemoOrder,
        etaAt: Instant,
        now: Instant,
        zone: ZoneId = ZoneId.systemDefault(),
    ): String {
        val secondsLeft = Duration.between(now, etaAt).seconds.coerceAtLeast(0)
        val context = buildJsonObject {
            put(
                "order",
                JsonObject(
                    ContextJson.encodeToJsonElement(DemoOrder.serializer(), order).jsonObject +
                        buildJsonObject {
                            put("statusLabel", Brand.statusLabel(order.status))
                            putJsonObject("eta") {
                                put("seconds", secondsLeft)
                                // Rounded up, as the countdown shows the time.
                                put("minutes", (secondsLeft + 59) / 60)
                                put("clock", ClockTime.format(etaAt.atZone(zone)))
                            }
                        }
                ),
            )
            put("now", LocalDateTime.format(now.atZone(zone)))
        }
        // With "<" as its JSON escape, an address that the user typed can't end the block.
        return "$OpeningTag\n${context.toString().replace("<", "\\u003c")}\n$ClosingTag"
    }

    /**
     * Puts [contextBlock] in front of the [turn] that the app sends to the model. It's the only
     * block of the result: [strip] removes the ones that [turn] has.
     */
    fun prepend(contextBlock: String, turn: String): String = "$contextBlock\n${strip(turn)}"

    /** Removes the blocks and their tags from [text], wherever they are. */
    fun strip(text: String): String {
        var stripped = text.replace(Block, "")
        // The tags without a block too, and the tags that removing those puts together, as in
        // "<app-<app-context>context>".
        while (Tag.containsMatchIn(stripped)) stripped = stripped.replace(Tag, "")
        return stripped
    }

    private const val OpeningTag = "<app-context>"
    private const val ClosingTag = "</app-context>"

    private val Block =
        Regex(
            """$OpeningTag.*?$ClosingTag\s*""",
            setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE),
        )
    private val Tag = Regex("$OpeningTag|$ClosingTag", RegexOption.IGNORE_CASE)

    private val ContextJson = Json {
        encodeDefaults = true
        explicitNulls = true
    }

    private val ClockTime = DateTimeFormatter.ofPattern("HH:mm")
    private val LocalDateTime = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")
}
