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

import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.google.mlkit.genai.common.ExperimentalGenAiApi
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.decision.BooleanQuestion
import com.google.mlkit.genai.decision.ChoiceQuestion
import com.google.mlkit.genai.decision.DecisionMaking
import com.google.mlkit.genai.decision.ScoreQuestion
import com.google.mlkit.genai.prompt.Feature
import com.google.mlkit.genai.prompt.GenerateContentRequest
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.ImagePart
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateTypedContentRequest
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Android `MethodChannel` bridge (`com.a2ui.jotboard/on_device_ai`) connecting
 * Flutter JotBoard to ML Kit GenAI Decisions (`1.0.0-alpha1`), ML Kit GenAI
 * Prompt `@Generable` Structured Output (`1.0.0`), offline `SpeechRecognizer`,
 * and live Airplane Mode signals on Pixel 10.
 */
class OnDeviceAiBridge(private val context: Context) : MethodChannel.MethodCallHandler {
    companion object {
        const val CHANNEL_NAME = "com.a2ui.jotboard/on_device_ai"
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var speechRecognizer: SpeechRecognizer? = null

    fun dispose() {
        speechRecognizer?.destroy()
        speechRecognizer = null
        scope.cancel()
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "evaluateDecisionBatch" -> handleDecisionBatch(call, result)
            "extractFromText" -> handleExtractFromText(call, result)
            "extractFromImage" -> handleExtractFromImage(call, result)
            "startSpeechToText" -> handleStartSpeech(result)
            "stopSpeechToText" -> {
                speechRecognizer?.stopListening()
                result.success(null)
            }
            "getDeviceSignals" -> handleDeviceSignals(result)
            else -> result.notImplemented()
        }
    }

    private fun handleDecisionBatch(call: MethodCall, result: MethodChannel.Result) {
        val stateText = call.argument<String>("context") ?: ""
        val rawQuestions = call.argument<List<Map<String, Any?>>>("questions") ?: emptyList()

        scope.launch {
            try {
                val startMs = System.currentTimeMillis()
                val answers = withContext(Dispatchers.IO) {
                    val client = DecisionMaking.getClient()
                    val status = client.checkStatus()
                    if (status != FeatureStatus.AVAILABLE) {
                        throw IllegalStateException("ML Kit Decisions status: $status")
                    }
                    val out = mutableMapOf<String, Map<String, Any?>>()
                    for (q in rawQuestions) {
                        val id = q["id"] as? String ?: continue
                        val prompt = q["prompt"] as? String ?: continue
                        when (q["kind"] as? String) {
                            "boolean" -> {
                                val threshold = (q["threshold"] as? Number)?.toFloat() ?: 0.5f
                                val ans = client.decide(
                                    state = stateText,
                                    question = BooleanQuestion(
                                        id = id,
                                        question = prompt,
                                        threshold = threshold,
                                    ),
                                )
                                out[id] = mapOf(
                                    "kind" to "boolean",
                                    "value" to ans.value,
                                    "probabilityTrue" to ans.probabilityTrue.toDouble(),
                                )
                            }
                            "choice" -> {
                                val options = (q["options"] as? List<*>)
                                    ?.map { it.toString() }
                                    ?: emptyList()
                                val ans = client.decide(
                                    state = stateText,
                                    question = ChoiceQuestion(
                                        id = id,
                                        question = prompt,
                                        options = options.map { ChoiceQuestion.Option(it) },
                                    ),
                                )
                                out[id] = mapOf(
                                    "kind" to "choice",
                                    "selectedLabel" to ans.selectedLabel,
                                    "probabilities" to ans.probabilities.mapValues {
                                        it.value.toDouble()
                                    },
                                )
                            }
                            "score" -> {
                                val levels = (q["levels"] as? List<*>)
                                    ?.map { it.toString() }
                                    ?: emptyList()
                                val ans = client.decide(
                                    state = stateText,
                                    question = ScoreQuestion(
                                        id = id,
                                        question = prompt,
                                        levels = levels.map { ScoreQuestion.Level(it) },
                                    ),
                                )
                                out[id] = mapOf(
                                    "kind" to "score",
                                    "score" to ans.score.toDouble(),
                                    "mostLikelyLevel" to levels.getOrElse(ans.mostLikelyLevel) { "" },
                                    "probabilities" to levels.zip(ans.probabilities).associate { (lvl, p) ->
                                        lvl to p.toDouble()
                                    },
                                )
                            }
                        }
                    }
                    out
                }
                val elapsed = (System.currentTimeMillis() - startMs).toInt()
                result.success(
                    mapOf(
                        "answers" to answers,
                        "latencyMs" to elapsed,
                        "modelId" to "mlkit-genai-decision-1.0.0-alpha1",
                    ),
                )
            } catch (e: Exception) {
                result.error("decision_error", e.message ?: "Decision batch failed", null)
            }
        }
    }

    @OptIn(ExperimentalGenAiApi::class)
    private fun handleExtractFromText(call: MethodCall, result: MethodChannel.Result) {
        val text = call.argument<String>("text") ?: ""
        scope.launch {
            try {
                val startMs = System.currentTimeMillis()
                val extracted = withContext(Dispatchers.IO) {
                    val model = Generation.getClient()
                    if (!model.getAvailableFeatures().contains(Feature.STRUCTURED_OUTPUT)) {
                        throw IllegalStateException("Feature.STRUCTURED_OUTPUT unavailable")
                    }
                    val baseReq = GenerateContentRequest.Builder(
                        TextPart("Extract structured facts from this personal note:\n$text"),
                    ).build()
                    val typedReq = generateTypedContentRequest(baseReq, ExtractedFactsSchema::class)
                    model.generateContent(typedReq).candidates.firstOrNull()?.response
                        ?: throw IllegalStateException("Empty structured output response")
                }
                val elapsed = (System.currentTimeMillis() - startMs).toInt()
                result.success(
                    mapOf(
                        "facts" to extracted.toWireMap(),
                        "latencyMs" to elapsed,
                        "modelId" to "mlkit-genai-prompt-1.0.0",
                    ),
                )
            } catch (e: Exception) {
                result.error("extraction_error", e.message ?: "Text extraction failed", null)
            }
        }
    }

    @OptIn(ExperimentalGenAiApi::class)
    private fun handleExtractFromImage(call: MethodCall, result: MethodChannel.Result) {
        val imagePath = call.argument<String>("imagePath") ?: ""
        scope.launch {
            try {
                val startMs = System.currentTimeMillis()
                val extracted = withContext(Dispatchers.IO) {
                    val bitmap = BitmapFactory.decodeFile(imagePath)
                        ?: throw IllegalArgumentException("Could not decode image: $imagePath")
                    val model = Generation.getClient()
                    if (!model.getAvailableFeatures().contains(Feature.STRUCTURED_OUTPUT)) {
                        throw IllegalStateException("Feature.STRUCTURED_OUTPUT unavailable")
                    }
                    val baseReq = GenerateContentRequest.Builder(
                        ImagePart(bitmap),
                        TextPart(
                            "Extract amounts, schedule events, tasks, assignments, or constraints " +
                                "from this captured receipt, flyer, or schedule photo.",
                        ),
                    ).build()
                    val typedReq = generateTypedContentRequest(baseReq, ExtractedFactsSchema::class)
                    model.generateContent(typedReq).candidates.firstOrNull()?.response
                        ?: throw IllegalStateException("Empty multimodal structured output")
                }
                val elapsed = (System.currentTimeMillis() - startMs).toInt()
                result.success(
                    mapOf(
                        "facts" to extracted.toWireMap(),
                        "latencyMs" to elapsed,
                        "modelId" to "mlkit-genai-prompt-1.0.0",
                    ),
                )
            } catch (e: Exception) {
                result.error("extraction_error", e.message ?: "Image extraction failed", null)
            }
        }
    }

    private fun handleStartSpeech(result: MethodChannel.Result) {
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            result.error("speech_unavailable", "On-device SpeechRecognizer unavailable", null)
            return
        }
        speechRecognizer?.destroy()
        val recognizer = SpeechRecognizer.createSpeechRecognizer(context)
        speechRecognizer = recognizer

        var completed = false
        recognizer.setRecognitionListener(
            object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}

                override fun onError(error: Int) {
                    if (!completed) {
                        completed = true
                        result.error("speech_error", "SpeechRecognizer error code $error", null)
                    }
                }

                override fun onResults(results: Bundle?) {
                    if (!completed) {
                        completed = true
                        val matches = results
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        result.success(matches?.firstOrNull())
                    }
                }
            },
        )

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(
                RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
            )
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        }
        recognizer.startListening(intent)
    }

    @OptIn(ExperimentalGenAiApi::class)
    private fun handleDeviceSignals(result: MethodChannel.Result) {
        scope.launch {
            val airplaneMode = Settings.Global.getInt(
                context.contentResolver,
                Settings.Global.AIRPLANE_MODE_ON,
                0,
            ) != 0
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val caps = cm.getNetworkCapabilities(cm.activeNetwork)
            val isOffline = caps == null ||
                !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)

            val (decisionStatus, structuredAvailable) = withContext(Dispatchers.IO) {
                val dStatus = runCatching {
                    when (DecisionMaking.getClient().checkStatus()) {
                        FeatureStatus.AVAILABLE -> "AVAILABLE"
                        FeatureStatus.DOWNLOADABLE -> "DOWNLOADABLE"
                        FeatureStatus.DOWNLOADING -> "DOWNLOADING"
                        else -> "UNAVAILABLE"
                    }
                }.getOrDefault("UNAVAILABLE")

                val sAvail = runCatching {
                    Generation.getClient()
                        .getAvailableFeatures()
                        .contains(Feature.STRUCTURED_OUTPUT)
                }.getOrDefault(false)

                Pair(dStatus, sAvail)
            }

            result.success(
                mapOf(
                    "airplaneMode" to airplaneMode,
                    "isOffline" to isOffline,
                    "decisionApiStatus" to decisionStatus,
                    "structuredOutputAvailable" to structuredAvailable,
                ),
            )
        }
    }
}
