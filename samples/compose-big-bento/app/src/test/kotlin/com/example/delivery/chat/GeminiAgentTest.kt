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

package com.example.delivery.chat

import com.google.common.truth.Truth.assertThat
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.test.assertFailsWith
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.asFlow
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.JUnit4

@RunWith(JUnit4::class)
class GeminiAgentTest {

    @Test
    fun streamReply_sendsMessageWithSystemInstruction_andNoServiceTier() = runTest {
        val transport = FakeGeminiTransport(events())
        val agent = createAgent(transport)

        agent.streamReply("Hi").collect()

        val request = transport.requests.single()
        assertThat(request.apiKey).isEqualTo("test-key")
        assertThat(request.body)
            .isEqualTo(
                Json.parseToJsonElement(
                    """
                    {
                      "model": "gemini-test",
                      "input": "Hi",
                      "system_instruction": "Reply with A2UI.",
                      "stream": true
                    }
                    """
                )
            )
    }

    @Test
    fun streamReply_withThePriorityTier_asksForIt() = runTest {
        val transport = FakeGeminiTransport(events())
        val agent = createAgent(transport, serviceTier = { PriorityServiceTier })

        agent.streamReply("Hi").collect()

        assertThat(transport.requests.single().body["service_tier"])
            .isEqualTo(JsonPrimitive("priority"))
    }

    @Test
    fun streamReply_emitsTextButNotThoughts() = runTest {
        val transport =
            FakeGeminiTransport(
                events(
                    interactionCreated("interaction-1"),
                    stepStart(index = 0, type = "thought"),
                    thoughtSummaryDelta(index = 0, text = "Planning the layout"),
                    stepStart(index = 1, type = "model_output"),
                    textDelta("Hello"),
                    textDelta(", Ada"),
                )
            )
        val agent = createAgent(transport)

        val chunks = agent.streamReply("Hi").toList()

        assertThat(chunks).containsExactly("Hello", ", Ada").inOrder()
    }

    @Test
    fun streamReply_continuesConversationUntilReset() = runTest {
        val transport =
            FakeGeminiTransport(
                events(interactionCreated("interaction-1")),
                events(interactionCreated("interaction-2")),
                events(interactionCreated("interaction-3")),
            )
        val agent = createAgent(transport)

        agent.streamReply("Plan a trip").collect()
        agent.streamReply("Make it longer").collect()
        agent.resetConversation()
        agent.streamReply("Plan a party").collect()

        val previousInteractionIds =
            transport.requests.map { it.body["previous_interaction_id"]?.jsonPrimitive?.content }
        assertThat(previousInteractionIds).containsExactly(null, "interaction-1", null).inOrder()
    }

    @Test
    fun streamReply_errorEvent_throws() = runTest {
        val transport =
            FakeGeminiTransport(
                events("""{"event_type": "error", "error": {"message": "Quota exceeded"}}""")
            )
        val agent = createAgent(transport)

        val error = assertFailsWith<GeminiApiException> { agent.streamReply("Hi").collect() }

        assertThat(error).hasMessageThat().isEqualTo("Quota exceeded")
    }

    @Test
    fun streamReply_serverUnavailable_retries() = runTest {
        val transport =
            FakeGeminiTransport(httpError(503), httpError(503), events(textDelta("Hello")))
        val agent = createAgent(transport)

        val chunks = agent.streamReply("Hi").toList()

        assertThat(chunks).containsExactly("Hello")
        assertThat(transport.requests).hasSize(3)
    }

    @Test
    fun streamReply_serverKeepsFailing_givesUpAfterThreeRetries() = runTest {
        val transport = FakeGeminiTransport(*Array(4) { httpError(503) })
        val agent = createAgent(transport)

        assertFailsWith<GeminiApiException> { agent.streamReply("Hi").collect() }

        assertThat(transport.requests).hasSize(4)
        // It waited 1, 2 and 4 seconds, each up to half shorter or longer.
        assertThat(testScheduler.currentTime).isAtLeast(3_500L)
        assertThat(testScheduler.currentTime).isAtMost(10_500L)
    }

    @Test
    fun streamReply_highDemandErrorEventBeforeText_retriesWithoutKeepingFailedInteractionId() =
        runTest {
            val highDemandError =
                """
                {"event_type": "error",
                 "error": {"message": "gemini-test is currently experiencing high demand"}}
                """
            val transport =
                FakeGeminiTransport(
                    events(interactionCreated("failed-interaction"), highDemandError),
                    events(interactionCreated("ok-interaction"), textDelta("Hello")),
                )
            val agent = createAgent(transport)

            val chunks = agent.streamReply("Hi").toList()

            assertThat(chunks).containsExactly("Hello")
            assertThat(transport.requests).hasSize(2)
            assertThat(transport.requests.map { it.body["previous_interaction_id"] })
                .containsExactly(null, null)
            assertThat(agent.conversationId).isEqualTo("ok-interaction")
        }

    /** As it does for a rate limit that comes as the HTTP status 429. */
    @Test
    fun streamReply_rateLimitErrorEventBeforeText_retries() = runTest {
        val transport =
            FakeGeminiTransport(
                events("""{"event_type": "error", "error": {"code": 429, "message": "Wait"}}"""),
                events(
                    """
                    {"event_type": "error",
                     "error": {"status": "RESOURCE_EXHAUSTED", "message": "Wait"}}
                    """
                ),
                events(textDelta("Hello")),
            )
        val agent = createAgent(transport)

        val chunks = agent.streamReply("Hi").toList()

        assertThat(chunks).containsExactly("Hello")
        assertThat(transport.requests).hasSize(3)
    }

    @Test
    fun streamReply_highDemandErrorEventAfterText_doesNotRetry() = runTest {
        val highDemandError =
            """
            {"event_type": "error",
             "error": {"message": "gemini-test is currently experiencing high demand"}}
            """
        val transport = FakeGeminiTransport(events(textDelta("Hello"), highDemandError))
        val agent = createAgent(transport)

        assertFailsWith<GeminiApiException> { agent.streamReply("Hi").collect() }

        assertThat(transport.requests).hasSize(1)
    }

    @Test
    fun streamReply_afterAReplyThatFailedMidway_continuesFromTheLastCompleteReply() = runTest {
        val error = """{"event_type": "error", "error": {"message": "Internal error"}}"""
        val transport =
            FakeGeminiTransport(
                events(interactionCreated("interaction-1"), textDelta("Hello")),
                events(interactionCreated("failed-interaction"), textDelta("Your order"), error),
                events(interactionCreated("interaction-3"), textDelta("Your order is due")),
            )
        val agent = createAgent(transport)

        agent.streamReply("Hi").collect()
        assertFailsWith<GeminiApiException> { agent.streamReply("Where's my order?").collect() }
        agent.streamReply("Where's my order?").collect()

        val previousInteractionIds =
            transport.requests.map { it.body["previous_interaction_id"]?.jsonPrimitive?.content }
        assertThat(previousInteractionIds)
            .containsExactly(null, "interaction-1", "interaction-1")
            .inOrder()
    }

    @Test
    fun streamReply_badRequest_failsWithoutRetrying() = runTest {
        val transport = FakeGeminiTransport(httpError(400))
        val agent = createAgent(transport)

        assertFailsWith<GeminiApiException> { agent.streamReply("Hi").collect() }

        assertThat(transport.requests).hasSize(1)
    }

    /** Creates an agent with the default service tier, which is none, or with [serviceTier]. */
    private fun createAgent(
        transport: GeminiTransport,
        serviceTier: (() -> String?)? = null,
    ): GeminiAgent {
        val instruction = "Reply with A2UI."
        val apiKey = { "test-key" }
        return if (serviceTier == null) {
            GeminiAgent(instruction, apiKey, model = "gemini-test", transport = transport)
        } else {
            GeminiAgent(instruction, apiKey, "gemini-test", transport, serviceTier)
        }
    }
}

@RunWith(JUnit4::class)
class HttpUrlConnectionTransportTest {
    /** A key that was pasted with a line break, for example. It fails before it connects. */
    @Test
    fun streamEvents_apiKeyThatCantBeSent_failsWithoutTheKeyInTheMessage() = runTest {
        val events = HttpUrlConnectionTransport.streamEvents("https://localhost/", "AIza\nSy", "{}")

        val error = assertFailsWith<GeminiApiException> { events.collect() }

        assertThat(error).hasMessageThat().doesNotContain("AIza")
        assertThat(error.isRetryable).isFalse()
    }

    @Test
    fun streamEvents_emitsTheLinesOfTheResponse() = runBlocking {
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            server.soTimeout = TimeoutMillis
            val answering = launch(Dispatchers.IO) {
                server.accept().use { client ->
                    readRequest(client)
                    val response = "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\ndata: 1\n\ndata: 2"
                    client.getOutputStream().write(response.toByteArray())
                }
            }

            val lines = HttpUrlConnectionTransport.streamEvents(server.url, "key", "{}").toList()

            assertThat(lines).containsExactly("data: 1", "", "data: 2").inOrder()
            answering.join()
        }
    }

    /** The server never answers, so the transport is waiting for it when the reply is cancelled. */
    @Test
    fun streamEvents_cancelledWhileItWaitsForTheServer_closesTheConnection() = runBlocking {
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            server.soTimeout = TimeoutMillis
            val reply =
                launch(Dispatchers.Default) {
                    HttpUrlConnectionTransport.streamEvents(server.url, "key", "{}").collect()
                }
            server.accept().use { client ->
                readRequest(client)

                reply.cancel()

                // The end of the stream: the transport has closed the connection. If it stays
                // open, this read fails when it times out.
                assertThat(client.getInputStream().read()).isEqualTo(-1)
                withTimeout(TimeoutMillis.milliseconds) { reply.join() }
            }
        }
    }

    private val ServerSocket.url: String
        get() = "http://127.0.0.1:$localPort/"

    /** Reads the transport's request from [client], up to the end of its body, which is `{}`. */
    private fun readRequest(client: Socket) {
        client.soTimeout = TimeoutMillis
        val input = client.getInputStream()
        val request = StringBuilder()
        while (!request.endsWith("\r\n\r\n{}")) {
            val byte = input.read()
            check(byte >= 0) { "The request ended early: $request" }
            request.append(byte.toChar())
        }
    }

    private companion object {
        /** How long a test waits for the other side of the connection, in milliseconds. */
        const val TimeoutMillis = 10_000
    }
}

/** A [GeminiTransport] that records requests and answers each with the next of [responses]. */
private class FakeGeminiTransport(vararg responses: Flow<String>) : GeminiTransport {
    private val responses = ArrayDeque(responses.asList())
    val requests = mutableListOf<Request>()

    override fun streamEvents(url: String, apiKey: String, body: String): Flow<String> = flow {
        requests += Request(apiKey, Json.parseToJsonElement(body).jsonObject)
        emitAll(responses.removeFirst())
    }

    class Request(val apiKey: String, val body: JsonObject)
}

/** A stream of server-sent events with [jsonEvents] as their data. */
private fun events(vararg jsonEvents: String): Flow<String> =
    jsonEvents.map { "data: ${it.trimIndent().replace("\n", "")}" }.asFlow()

private fun httpError(status: Int): Flow<String> = flow {
    throw GeminiApiException("HTTP error $status", status)
}

private fun interactionCreated(id: String) =
    """{"event_type": "interaction.created", "interaction": {"id": "$id"}}"""

private fun stepStart(index: Int, type: String) =
    """{"event_type": "step.start", "index": $index, "step": {"type": "$type"}}"""

private fun thoughtSummaryDelta(index: Int, text: String) =
    """
    {"event_type": "step.delta", "index": $index,
     "delta": {"type": "thought_summary", "content": {"type": "text", "text": "$text"}}}
    """

private fun textDelta(text: String) =
    """{"event_type": "step.delta", "index": 1, "delta": {"type": "text", "text": "$text"}}"""
