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

package com.a2ui.jotboard

import com.google.mlkit.genai.schema.annotations.Generable
import com.google.mlkit.genai.schema.annotations.Guide

@Generable
data class AmountFactSchema(
    @Guide(description = "Human-readable item, product, or merchant name (never a dollar amount or number, e.g. 'Purple Lock' or 'Target Hardware')")
    val label: String,
    @Guide(description = "Positive numeric dollar cost of this line item (e.g. 6.99); exclude subtotals, tax rates, and card charges")
    val cost: Double,
    @Guide(description = "True only if this is an overall spending budget cap rather than an expense")
    val isBudgetCap: Boolean,
    @Guide(description = "Optional short category such as Hardware, Lumber, Food, or Supplies")
    val category: String?,
)

@Generable
data class EventFactSchema(
    @Guide(description = "Event or session title")
    val title: String,
    @Guide(description = "Start time in ISO-8601 UTC format")
    val startIso: String,
    @Guide(description = "End time in ISO-8601 UTC format")
    val endIso: String,
    @Guide(description = "Optional room or venue location")
    val location: String?,
)

@Generable
data class AttributePairSchema(
    @Guide(description = "Short comparison column header such as Price, Distance, Rating, or Walk")
    val key: String,
    @Guide(description = "Short attribute value for this option such as '\$210/nt', '4 min', or '6.2 mi'")
    val value: String,
)

@Generable
data class OptionFactSchema(
    @Guide(description = "Name of the option, vendor, hotel, trail, or quote being compared")
    val name: String,
    @Guide(description = "Key-value comparison attributes for this option")
    val attributes: List<AttributePairSchema>,
    @Guide(description = "Optional short callout badge such as 'Closest', 'Best Value', or 'Easy'")
    val badge: String?,
    @Guide(description = "Optional badge tone: info, success, warning, or danger")
    val badgeTone: String?,
)

@Generable
data class TaskFactSchema(
    @Guide(description = "Actionable checklist item description")
    val label: String,
    @Guide(description = "Optional person responsible for this task")
    val owner: String?,
)

@Generable
data class AssignmentFactSchema(
    @Guide(description = "Person's name")
    val person: String,
    @Guide(description = "Dish or item this person is bringing")
    val item: String,
    @Guide(description = "Comma-separated dietary tags such as vegetarian or gluten-free")
    val dietaryTagsCsv: String?,
)

@Generable
data class ConstraintFactSchema(
    @Guide(description = "Short description of the dietary, weather, or safety constraint")
    val label: String,
    @Guide(description = "Severity: info, warning, or danger")
    val severity: String,
    @Guide(description = "Optional required dietary tag if this is a food constraint")
    val requiredTag: String?,
)

/**
 * Typed `@Generable` schema decoded directly by ML Kit GenAI Prompt API
 * Structured Output (`Feature.STRUCTURED_OUTPUT`) on Gemini Nano.
 */
@Generable
data class ExtractedFactsSchema(
    @Guide(description = "Short 3-6 word human-readable title summarizing this photo or note (e.g. 'Target Hardware Receipt' or 'Conference Day 2 Schedule')")
    val title: String?,
    @Guide(description = "Extracted currency expenses or budget caps")
    val amounts: List<AmountFactSchema>,
    @Guide(description = "Extracted dated or timed schedule events")
    val events: List<EventFactSchema>,
    @Guide(description = "Extracted options, quotes, hotels, trails, or products being compared side by side")
    val options: List<OptionFactSchema>,
    @Guide(description = "Extracted actionable tasks or packing items")
    val tasks: List<TaskFactSchema>,
    @Guide(description = "Extracted person-to-item assignments")
    val assignments: List<AssignmentFactSchema>,
    @Guide(description = "Extracted dietary, weather, safety, or deadline constraints")
    val constraints: List<ConstraintFactSchema>,
) {
    fun toWireMap(): Map<String, Any?> = mapOf(
        "title" to title?.trim()?.takeIf { it.isNotEmpty() },
        "amounts" to amounts.map {
            mapOf(
                "label" to it.label,
                "cost" to it.cost,
                "isBudgetCap" to it.isBudgetCap,
                "category" to it.category,
            )
        },
        "events" to events.map {
            mapOf(
                "title" to it.title,
                "start" to it.startIso,
                "end" to it.endIso,
                "location" to it.location,
            )
        },
        "options" to options.map { opt ->
            mapOf(
                "name" to opt.name,
                "attributes" to opt.attributes
                    .filter { it.key.isNotBlank() && it.value.isNotBlank() }
                    .associate { it.key.trim() to it.value.trim() },
                "badge" to opt.badge?.trim()?.takeIf { it.isNotEmpty() },
                "badgeTone" to opt.badgeTone?.trim()?.lowercase()?.takeIf { it.isNotEmpty() },
            )
        },
        "tasks" to tasks.mapIndexed { idx, t ->
            mapOf(
                "id" to "nano_task_${System.currentTimeMillis()}_$idx",
                "label" to t.label,
                "done" to false,
                "owner" to t.owner,
            )
        },
        "assignments" to assignments.mapIndexed { idx, a ->
            mapOf(
                "id" to "nano_assign_${System.currentTimeMillis()}_$idx",
                "person" to a.person,
                "item" to a.item,
                "done" to false,
                "dietaryTags" to (a.dietaryTagsCsv
                    ?.split(",")
                    ?.map { it.trim() }
                    ?.filter { it.isNotEmpty() }
                    ?: emptyList()),
            )
        },
        "constraints" to constraints.map {
            mapOf(
                "label" to it.label,
                "severity" to it.severity.lowercase(),
                "requiredTag" to it.requiredTag,
            )
        },
    )
}
