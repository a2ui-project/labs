# Copyright 2024 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Read-only A2UI v1.0 prose card templates and sample fixtures."""

from __future__ import annotations

from a2ui.experimental.decision import ExpressSurfaceSpec
from a2ui.experimental.decision.prose import (
    FieldType,
    ProseTemplateSpec,
    TypedFieldSpec,
)

from .schemas import SampleFixture

_ORDER_FIELDS: tuple[TypedFieldSpec, ...] = (
    TypedFieldSpec(
        "/orderId",
        FieldType.TEXT,
        "Order identifier (e.g. ORD-8492)",
        required=True,
    ),
    TypedFieldSpec(
        "/status",
        FieldType.TEXT,
        "Current shipping or delivery status",
        required=True,
    ),
    TypedFieldSpec(
        "/carrier",
        FieldType.TEXT,
        "Shipping carrier name",
        required=False,
    ),
    TypedFieldSpec(
        "/estimatedDelivery",
        FieldType.TEXT,
        "Estimated delivery date or window",
        required=False,
    ),
    TypedFieldSpec(
        "/totalUsd",
        FieldType.TEXT,
        "Total order amount including currency symbol (e.g. $148.50)",
        required=False,
    ),
)

_HOST_FIELDS: tuple[TypedFieldSpec, ...] = (
    TypedFieldSpec(
        "/host",
        FieldType.TEXT,
        "Server hostname",
        required=True,
    ),
    TypedFieldSpec(
        "/status",
        FieldType.TEXT,
        "Operational health status",
        required=True,
    ),
    TypedFieldSpec(
        "/cpu",
        FieldType.TEXT,
        "CPU utilization percentage",
        required=True,
    ),
    TypedFieldSpec(
        "/cpuDelta",
        FieldType.TEXT,
        "CPU delta change",
        required=False,
    ),
    TypedFieldSpec(
        "/uptimeHours",
        FieldType.NUMBER,
        "Uptime in hours",
        required=False,
    ),
)

_RESORT_FIELDS: tuple[TypedFieldSpec, ...] = (
    TypedFieldSpec(
        "/name",
        FieldType.TEXT,
        "Ski resort name",
        required=True,
    ),
    TypedFieldSpec(
        "/status",
        FieldType.TEXT,
        "Operating status",
        required=True,
    ),
    TypedFieldSpec(
        "/elevation",
        FieldType.TEXT,
        "Summit or base elevation",
        required=True,
    ),
    TypedFieldSpec(
        "/snowDepth",
        FieldType.TEXT,
        "Snow depth measurement",
        required=False,
    ),
    TypedFieldSpec(
        "/openRuns",
        FieldType.TEXT,
        "Count of open runs",
        required=False,
    ),
)


def _make_template(
    *,
    template_id: str,
    description: str,
    dsl: str,
    fields: tuple[TypedFieldSpec, ...],
) -> ProseTemplateSpec:
    """Builds a `ProseTemplateSpec` with `required_paths` aligned to `fields`."""
    required_paths = tuple(field.path for field in fields if field.required)
    surface = ExpressSurfaceSpec(
        id=template_id,
        description=description,
        dsl=dsl,
        required_paths=required_paths,
    )
    return ProseTemplateSpec(
        id=template_id,
        description=description,
        surface=surface,
        fields=fields,
    )


PROSE_TEMPLATES: tuple[ProseTemplateSpec, ...] = (
    _make_template(
        template_id="order_details",
        description="Order fulfillment status, carrier, and delivery estimate",
        dsl=(
            'root = Card(Column([Row([Row([Icon("shoppingCart"), Text("### Order'
            ' Status")]), Text($/orderId, variant="caption")], justify="spaceBetween"),'
            ' Divider(), Row([Column([Text("Status", variant="caption"),'
            ' Text($/status)]), Column([Text("Estimated Delivery", variant="caption"),'
            ' Text($/estimatedDelivery)])], justify="spaceBetween"),'
            ' Row([Text("Carrier", variant="caption"), Text($/carrier)],'
            ' justify="spaceBetween"), Divider(), Row([Text("Total",'
            ' variant="caption"), Text($/totalUsd)], justify="spaceBetween")]))'
        ),
        fields=_ORDER_FIELDS,
    ),
    _make_template(
        template_id="host_health",
        description=(
            "Production host health metrics with hostname, CPU, status, and uptime"
        ),
        dsl=(
            'root = Card(Column([Row([Icon("warning"), Text("### Host Health"),'
            ' Text($/status, variant="caption")], justify="spaceBetween"), Divider(),'
            ' Row([Column([Text("Host", variant="caption"), Text($/host)]),'
            ' Column([Text("CPU", variant="caption"), Row([Text($/cpu),'
            ' Text($/cpuDelta, variant="caption")])]), Column([Text("Uptime (hrs)",'
            ' variant="caption"), Text($/uptimeHours)])], justify="spaceBetween")]))'
        ),
        fields=_HOST_FIELDS,
    ),
    _make_template(
        template_id="resort_status",
        description=(
            "Mountain ski resort snow report with elevation, snow depth, and open runs"
        ),
        dsl=(
            'root = Card(Column([Row([Icon("locationOn"), Column([Text("### Ski Resort'
            ' Report"), Text($/name)])]), Divider(),'
            ' Row([Card(Column([Text("Elevation", variant="caption"),'
            ' Text($/elevation), Text("Open Runs", variant="caption"),'
            ' Text($/openRuns)])), Card(Column([Text("Snow Depth", variant="caption"),'
            ' Text($/snowDepth), Text("Status", variant="caption"),'
            " Text($/status)]))])]))"
        ),
        fields=_RESORT_FIELDS,
    ),
)

SAMPLE_FIXTURES: tuple[SampleFixture, ...] = (
    SampleFixture(
        id="order",
        label="Order status",
        category="structured",
        prompt="Where is my order ORD-8492?",
        prose=(
            "Your order ORD-8492 ($148.50) is currently Out for delivery via"
            " Courier Express and should arrive Today by 5:00 PM."
        ),
    ),
    SampleFixture(
        id="host",
        label="Host health",
        category="structured",
        prompt="How is prod-web-04 doing right now?",
        prose=(
            "Production server prod-web-04 is currently degraded at 87% CPU"
            " (+12%) after 412 hours of uptime."
        ),
    ),
    SampleFixture(
        id="resort",
        label="Ski resort",
        category="structured",
        prompt="What are conditions like at Snowbird today?",
        prose=(
            "Snowbird is currently Open with a summit elevation of 11,000 ft,"
            " 114 in of snow depth, and 85 / 140 runs open today."
        ),
    ),
    SampleFixture(
        id="linux_advice",
        label="Linux advice",
        category="unstructured",
        prompt="How should I debug high CPU on Linux?",
        prose=(
            "When debugging high CPU on Linux servers, start with top or perf to"
            " see whether user-space threads or kernel I/O dominate."
        ),
    ),
    SampleFixture(
        id="packing_advice",
        label="Packing tips",
        category="unstructured",
        prompt="What should I pack for a winter ski trip?",
        prose=(
            "For a winter ski trip, layer a moisture-wicking base, an insulating"
            " mid-layer, and a waterproof shell, and pack extra gloves and goggles."
        ),
    ),
)
