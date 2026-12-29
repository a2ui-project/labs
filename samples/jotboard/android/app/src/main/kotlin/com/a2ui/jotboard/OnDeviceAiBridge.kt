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

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.google.mlkit.genai.common.ExperimentalGenAiApi
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.decision.BooleanQuestion
import com.google.mlkit.genai.decision.BooleanResult
import com.google.mlkit.genai.decision.ChoiceQuestion
import com.google.mlkit.genai.decision.ChoiceResult
import com.google.mlkit.genai.decision.Content
import com.google.mlkit.genai.decision.DecisionMaker
import com.google.mlkit.genai.decision.DecisionMaking
import com.google.mlkit.genai.decision.DecisionRequest
import com.google.mlkit.genai.decision.Question
import com.google.mlkit.genai.decision.ScoreQuestion
import com.google.mlkit.genai.decision.ScoreResult
import com.google.mlkit.genai.decision.TextPart as DecisionTextPart
import com.google.mlkit.genai.prompt.GenerateContentRequest
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.ImagePart
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateTypedContentRequest
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * Android `MethodChannel` bridge (`com.a2ui.jotboard/on_device_ai`) connecting
 * Flutter JotBoard to ML Kit GenAI Decisions (`1.0.0-alpha1`), ML Kit GenAI
 * Prompt API (`1.0.0`, using `@Generable` Structured Output when available and
 * JSON prompt fallback otherwise), offline `SpeechRecognizer`, and Airplane
 * Mode signals on Pixel 10.
 */
class OnDeviceAiBridge(private val activity: Activity) : MethodChannel.MethodCallHandler {
    private val context: Context = activity.applicationContext

    companion object {
        const val CHANNEL_NAME = "com.a2ui.jotboard/on_device_ai"
        private const val TAG = "JotBoardAI"
        private const val REQUEST_RECORD_AUDIO = 4102
        private const val JSON_EXTRACTION_GUIDE =
            "Return ONLY a valid JSON object (no markdown fences) with keys: " +
                "\"title\" (short 3-6 word human-readable title string?), " +
                "\"amounts\" ([{\"label\":string,\"cost\":number,\"isBudgetCap\":boolean,\"category\":string?}]), " +
                "\"events\" ([{\"title\":string,\"start\":ISO8601_UTC,\"end\":ISO8601_UTC,\"location\":string?}]), " +
                "\"options\" ([{\"name\":string,\"attributes\":{string:string},\"badge\":string?,\"badgeTone\":\"info\"|\"success\"|\"warning\"|\"danger\"?}]), " +
                "\"tasks\" ([{\"label\":string,\"done\":false,\"owner\":string?}]), " +
                "\"assignments\" ([{\"person\":string,\"item\":string,\"done\":false,\"dietaryTags\":[string]}]), " +
                "\"constraints\" ([{\"label\":string,\"severity\":\"info\"|\"warning\"|\"danger\",\"requiredTag\":string?}]). " +
                "Use empty arrays for keys not present."
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val decisionClientLazy = lazy { DecisionMaking.getClient() }
    private val promptClientLazy = lazy { Generation.getClient() }
    private val textRecognizerLazy = lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }
    private val decisionClient: DecisionMaker get() = decisionClientLazy.value
    private val promptClient: GenerativeModel get() = promptClientLazy.value
    private val textRecognizer: TextRecognizer get() = textRecognizerLazy.value
    private val promptDownloadStarted = AtomicBoolean(false)
    private var speechRecognizer: SpeechRecognizer? = null
    private var pendingSpeechResult: MethodChannel.Result? = null
    private var pendingPermissionResult: MethodChannel.Result? = null

    fun dispose() {
        scope.cancel()
        pendingSpeechResult?.success(null)
        pendingSpeechResult = null
        pendingPermissionResult?.error("cancelled", "Bridge disposed", null)
        pendingPermissionResult = null
        speechRecognizer?.destroy()
        speechRecognizer = null
        if (decisionClientLazy.isInitialized()) runCatching { decisionClient.close() }
        if (promptClientLazy.isInitialized()) runCatching { promptClient.close() }
        if (textRecognizerLazy.isInitialized()) runCatching { textRecognizer.close() }
    }

    fun onRequestPermissionsResult(requestCode: Int, grantResults: IntArray): Boolean {
        if (requestCode != REQUEST_RECORD_AUDIO) return false
        val pending = pendingPermissionResult ?: return true
        pendingPermissionResult = null
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startSpeechInternal(pending)
        } else {
            pending.error("permission_denied", "Microphone permission denied", null)
        }
        return true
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
                    val status = decisionClient.checkStatus()
                    if (status != FeatureStatus.AVAILABLE) {
                        throw IllegalStateException("ML Kit Decisions status: $status")
                    }
                    val levelsById = mutableMapOf<String, List<String>>()
                    val questionList = mutableListOf<Question>()
                    for (q in rawQuestions) {
                        val id = q["id"] as? String ?: continue
                        val prompt = q["prompt"] as? String ?: continue
                        when (q["kind"] as? String) {
                            "boolean" -> {
                                val threshold = (q["threshold"] as? Number)?.toFloat() ?: 0.5f
                                questionList.add(
                                    BooleanQuestion(
                                        id = id,
                                        question = prompt,
                                        threshold = threshold,
                                    ),
                                )
                            }
                            "choice" -> {
                                val options = (q["options"] as? List<*>)
                                    ?.map { it.toString() }
                                    ?: emptyList()
                                questionList.add(
                                    ChoiceQuestion(
                                        id = id,
                                        question = prompt,
                                        options = options.map { ChoiceQuestion.Option(it) },
                                    ),
                                )
                            }
                            "score" -> {
                                val levels = (q["levels"] as? List<*>)
                                    ?.map { it.toString() }
                                    ?: emptyList()
                                levelsById[id] = levels
                                questionList.add(
                                    ScoreQuestion(
                                        id = id,
                                        question = prompt,
                                        levels = levels.map { ScoreQuestion.Level(it) },
                                    ),
                                )
                            }
                        }
                    }

                    val stateContent = Content(DecisionTextPart(stateText))
                    val out = mutableMapOf<String, Map<String, Any?>>()
                    val chunks = questionList.chunked(7)
                    for (chunk in chunks) {
                        val request = DecisionRequest(
                            state = stateContent,
                            questions = chunk,
                        )
                        val response = decisionClient.decide(request)
                        for (res in response.results) {
                            val qid = res.questionId
                            when (res) {
                                is BooleanResult -> out[qid] = mapOf(
                                    "kind" to "boolean",
                                    "value" to res.value,
                                    "probabilityTrue" to res.probabilityTrue.toDouble(),
                                )
                                is ChoiceResult -> out[qid] = mapOf(
                                    "kind" to "choice",
                                    "selectedLabel" to res.selectedLabel,
                                    "probabilities" to res.probabilities.mapValues {
                                        it.value.toDouble()
                                    },
                                )
                                is ScoreResult -> {
                                    val levels = levelsById[qid] ?: emptyList()
                                    out[qid] = mapOf(
                                        "kind" to "score",
                                        "score" to res.score.toDouble(),
                                        "mostLikelyLevel" to levels.getOrElse(res.mostLikelyLevel) { "" },
                                        "probabilities" to levels.zip(res.probabilities)
                                            .associate { (lvl, p) -> lvl to p.toDouble() },
                                    )
                                }
                            }
                        }
                    }
                    out
                }
                val elapsed = (System.currentTimeMillis() - startMs).toInt()
                Log.i(
                    TAG,
                    "evaluateDecisionBatch: ${rawQuestions.size} questions (stateChars=${stateText.length}) -> ${answers.size} answers in ${elapsed}ms",
                )
                result.success(
                    mapOf(
                        "answers" to answers,
                        "latencyMs" to elapsed,
                        "modelId" to "mlkit-genai-decision-1.0.0-alpha1",
                    ),
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Decision batch failed", e)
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
                val factsMap = withContext(Dispatchers.IO) {
                    val structured = runCatching {
                        promptClient.isStructuredOutputFeatureAvailable()
                    }.getOrDefault(false)
                    if (structured) {
                        val baseReq = GenerateContentRequest.Builder(
                            TextPart("Extract structured facts from this personal note:\n$text"),
                        ).build()
                        val typedReq = generateTypedContentRequest(
                            baseReq,
                            ExtractedFactsSchema::class,
                        )
                        val resp = promptClient.generateContent(typedReq)
                            .candidates.firstOrNull()?.response
                            ?: throw IllegalStateException("Empty structured output response")
                        resp.toWireMap()
                    } else {
                        val req = GenerateContentRequest.Builder(
                            TextPart(
                                "Extract structured facts from this personal note.\n" +
                                    "$JSON_EXTRACTION_GUIDE\n\nNote:\n$text",
                            ),
                        ).build()
                        val rawText = promptClient.generateContent(req)
                            .candidates.firstOrNull()?.text
                            ?: throw IllegalStateException("Empty prompt response")
                        parseJsonFacts(rawText)
                    }
                }
                val elapsed = (System.currentTimeMillis() - startMs).toInt()
                Log.i(
                    TAG,
                    "extractFromText: len=${text.length} completed in ${elapsed}ms keys=${factsMap.keys}",
                )
                result.success(
                    mapOf(
                        "facts" to factsMap,
                        "latencyMs" to elapsed,
                        "modelId" to "mlkit-genai-prompt-1.0.0",
                    ),
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Text extraction failed", e)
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
                val rawFactsMap = withContext(Dispatchers.IO) {
                    val ocrStartMs = System.currentTimeMillis()
                    val ocrText = runCatching { recognizeText(imagePath) }
                        .onFailure { Log.w(TAG, "OCR failed: ${it.message}") }
                        .getOrDefault("")
                        .trim()
                    val ocrMs = (System.currentTimeMillis() - ocrStartMs).toInt()
                    Log.i(
                        TAG,
                        "extractFromImage OCR: chars=${ocrText.length} in ${ocrMs}ms",
                    )

                    val structured = runCatching {
                        promptClient.isStructuredOutputFeatureAvailable()
                    }.getOrDefault(false)

                    val receiptInstruction =
                        "Extract structured facts (amounts, schedule events, comparison options, tasks, assignments, or constraints) " +
                            "from this captured receipt, flyer, or schedule.\n" +
                            "Rules for receipts:\n" +
                            "- Extract ONLY the actual purchased line items with their human-readable product names " +
                            "(e.g. 'Purple Lock', '1pk Blk Comb') and individual prices.\n" +
                            "- Do NOT extract subtotals, tax rates, tax amounts, payment/card charges, phone numbers, " +
                            "barcodes, or duplicate totals.\n" +
                            "- Every amount's label MUST be a descriptive product or store name, NEVER a dollar amount or number.\n" +
                            "- If no individual line items are listed, extract one entry for the final total using the store name.\n" +
                            "- Always provide a concise 3-6 word human-readable title summarizing the photo (e.g. 'Target Hardware Receipt')."

                    if (ocrText.length >= 20) {
                        val promptText = "$receiptInstruction\n\nOCR text from photo:\n$ocrText"
                        if (structured) {
                            val baseReq = GenerateContentRequest.Builder(
                                TextPart(promptText),
                            ).build()
                            val typedReq = generateTypedContentRequest(
                                baseReq,
                                ExtractedFactsSchema::class,
                            )
                            val resp = promptClient.generateContent(typedReq)
                                .candidates.firstOrNull()?.response
                                ?: throw IllegalStateException("Empty OCR structured output")
                            resp.toWireMap()
                        } else {
                            val req = GenerateContentRequest.Builder(
                                TextPart("$promptText\n\n$JSON_EXTRACTION_GUIDE"),
                            ).build()
                            val rawText = promptClient.generateContent(req)
                                .candidates.firstOrNull()?.text
                                ?: throw IllegalStateException("Empty OCR prompt response")
                            parseJsonFacts(rawText)
                        }
                    } else {
                        val bitmap = loadScaledBitmap(imagePath)
                            ?: throw IllegalArgumentException("Could not decode image: $imagePath")
                        if (structured) {
                            val baseReq = GenerateContentRequest.Builder(
                                ImagePart(bitmap),
                                TextPart(receiptInstruction),
                            ).build()
                            val typedReq = generateTypedContentRequest(
                                baseReq,
                                ExtractedFactsSchema::class,
                            )
                            val resp = promptClient.generateContent(typedReq)
                                .candidates.firstOrNull()?.response
                                ?: throw IllegalStateException("Empty multimodal structured output")
                            resp.toWireMap()
                        } else {
                            val req = GenerateContentRequest.Builder(
                                ImagePart(bitmap),
                                TextPart("$receiptInstruction\n\n$JSON_EXTRACTION_GUIDE"),
                            ).build()
                            val rawText = promptClient.generateContent(req)
                                .candidates.firstOrNull()?.text
                                ?: throw IllegalStateException("Empty multimodal prompt response")
                            parseJsonFacts(rawText)
                        }
                    }
                }
                val factsMap = sanitizeFactsMap(rawFactsMap)
                val elapsed = (System.currentTimeMillis() - startMs).toInt()
                val amountCount = (factsMap["amounts"] as? List<*>)?.size ?: 0
                val optionCount = (factsMap["options"] as? List<*>)?.size ?: 0
                Log.i(
                    TAG,
                    "extractFromImage: completed in ${elapsed}ms amounts=$amountCount options=$optionCount",
                )
                result.success(
                    mapOf(
                        "facts" to factsMap,
                        "latencyMs" to elapsed,
                        "modelId" to "mlkit-ocr+genai-prompt-1.0.0",
                    ),
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Image extraction failed", e)
                result.error("extraction_error", e.message ?: "Image extraction failed", null)
            }
        }
    }

    private suspend fun recognizeText(imagePath: String): String {
        val inputImage = if (imagePath.startsWith("assets/")) {
            val bitmap = context.assets.open("flutter_assets/$imagePath").use {
                BitmapFactory.decodeStream(it)
            } ?: return ""
            InputImage.fromBitmap(bitmap, 0)
        } else {
            InputImage.fromFilePath(context, Uri.fromFile(File(imagePath)))
        }
        return suspendCancellableCoroutine { cont ->
            textRecognizer.process(inputImage)
                .addOnSuccessListener { visionText ->
                    if (cont.isActive) cont.resume(formatRowAlignedOcr(visionText))
                }
                .addOnFailureListener { e ->
                    if (cont.isActive) cont.resumeWithException(e)
                }
        }
    }

    /**
     * Reconstructs reading order row-by-row using line bounding boxes so
     * two-column receipts keep each item name on the same line as its price.
     */
    private fun formatRowAlignedOcr(visionText: com.google.mlkit.vision.text.Text): String {
        val allLines = visionText.textBlocks.flatMap { it.lines }
        if (allLines.isEmpty()) return visionText.text
        val withBoxes = allLines.mapNotNull { line ->
            val box = line.boundingBox ?: return@mapNotNull null
            Triple(line.text.trim(), box.centerY(), box)
        }.filter { it.first.isNotEmpty() }
            .sortedBy { it.second }
        if (withBoxes.isEmpty()) return visionText.text

        val rows = mutableListOf<MutableList<Triple<String, Int, android.graphics.Rect>>>()
        for (entry in withBoxes) {
            val row = rows.lastOrNull()
            if (row == null) {
                rows.add(mutableListOf(entry))
            } else {
                val refBox = row.first().third
                val tolerance = (refBox.height() * 0.6f).toInt().coerceAtLeast(12)
                if (kotlin.math.abs(entry.second - row.first().second) <= tolerance) {
                    row.add(entry)
                } else {
                    rows.add(mutableListOf(entry))
                }
            }
        }
        return rows.joinToString("\n") { row ->
            row.sortedBy { it.third.left }.joinToString("  ") { it.first }
        }
    }

    private fun sanitizeFactsMap(factsMap: Map<String, Any?>): Map<String, Any?> {
        val rawAmounts = (factsMap["amounts"] as? List<*>)
            ?.mapNotNull { it as? Map<*, *> }
            ?: return factsMap

        val bareNumberRegex = Regex("""^\$?\s*\d+([.,]\d+)?%?$""")
        // Matches receipt summary rows only: the label must start with a summary
        // word ("Total", "Subtotal due") or end with "tax" ("CA tax"), so product
        // names that merely contain one ("Oil change") are kept.
        val summaryLabelRegex = Regex(
            """^(subtotal|sub\s+total|grand\s+total|total|tax|sales\s+tax|balance\s+due|amount\s+due|mastercard|visa|amex|cash|change)\b|\btax$""",
            RegexOption.IGNORE_CASE,
        )

        val cleaned = mutableListOf<Map<String, Any?>>()
        val seen = mutableSetOf<String>()
        for (item in rawAmounts) {
            val label = (item["label"] as? String)?.trim().orEmpty()
            val cost = (item["cost"] as? Number)?.toDouble() ?: continue
            if (cost <= 0.0 || label.isEmpty() || bareNumberRegex.matches(label)) continue
            val key = "${label.lowercase()}|${"%.2f".format(cost)}"
            if (!seen.add(key)) continue
            cleaned.add(
                mapOf(
                    "label" to label,
                    "cost" to cost,
                    "isBudgetCap" to (item["isBudgetCap"] as? Boolean ?: false),
                    "category" to item["category"],
                ),
            )
        }

        val lineItems = cleaned.filterNot {
            val l = (it["label"] as String).trim()
            summaryLabelRegex.containsMatchIn(l)
        }
        val withoutSummaryRows = if (lineItems.isNotEmpty()) lineItems else cleaned
        // The model sometimes adds the receipt total as one more amount under
        // the store name. Drop an entry whose cost equals the sum of all the
        // others, so the total is not counted twice.
        val finalAmounts = if (withoutSummaryRows.size >= 3) {
            val sum = withoutSummaryRows.sumOf { it["cost"] as Double }
            val totalRow = withoutSummaryRows.firstOrNull {
                val cost = it["cost"] as Double
                kotlin.math.abs(cost - (sum - cost)) < 0.01
            }
            if (totalRow != null) withoutSummaryRows - totalRow else withoutSummaryRows
        } else {
            withoutSummaryRows
        }
        return factsMap.toMutableMap().apply {
            this["amounts"] = finalAmounts
        }
    }

    private fun loadScaledBitmap(imagePath: String): Bitmap? {
        val raw = if (imagePath.startsWith("assets/")) {
            context.assets.open("flutter_assets/$imagePath").use { BitmapFactory.decodeStream(it) }
        } else {
            BitmapFactory.decodeFile(imagePath)
        } ?: return null

        val maxDim = 1024
        if (raw.width <= maxDim && raw.height <= maxDim) return raw
        val scale = maxDim.toFloat() / maxOf(raw.width, raw.height).toFloat()
        return Bitmap.createScaledBitmap(
            raw,
            (raw.width * scale).toInt().coerceAtLeast(1),
            (raw.height * scale).toInt().coerceAtLeast(1),
            true,
        )
    }

    private fun parseJsonFacts(rawText: String): Map<String, Any?> {
        val start = rawText.indexOf('{')
        val end = rawText.lastIndexOf('}')
        if (start < 0 || end <= start) {
            throw IllegalStateException("Model did not return JSON (length=${rawText.length})")
        }
        val json = JSONObject(rawText.substring(start, end + 1))
        val map = jsonObjectToMap(json).toMutableMap()
        val ts = System.currentTimeMillis()
        (map["tasks"] as? List<*>)?.let { rawTasks ->
            map["tasks"] = rawTasks.mapIndexedNotNull { idx, item ->
                val task = (item as? Map<*, *>)?.toMutableMap() ?: return@mapIndexedNotNull null
                task["id"] = "nano_task_${ts}_$idx"
                task
            }
        }
        (map["assignments"] as? List<*>)?.let { rawAssignments ->
            map["assignments"] = rawAssignments.mapIndexedNotNull { idx, item ->
                val assign = (item as? Map<*, *>)?.toMutableMap() ?: return@mapIndexedNotNull null
                assign["id"] = "nano_assign_${ts}_$idx"
                assign
            }
        }
        return map
    }

    private fun jsonObjectToMap(obj: JSONObject): Map<String, Any?> {
        val map = mutableMapOf<String, Any?>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            map[k] = fromJsonValue(obj.opt(k))
        }
        return map
    }

    private fun jsonArrayToList(arr: JSONArray): List<Any?> {
        val list = mutableListOf<Any?>()
        for (i in 0 until arr.length()) {
            list.add(fromJsonValue(arr.opt(i)))
        }
        return list
    }

    private fun fromJsonValue(v: Any?): Any? = when (v) {
        null, JSONObject.NULL -> null
        is JSONObject -> jsonObjectToMap(v)
        is JSONArray -> jsonArrayToList(v)
        else -> v
    }

    private fun handleStartSpeech(result: MethodChannel.Result) {
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            pendingPermissionResult?.error("cancelled", "Superseded by new speech request", null)
            pendingPermissionResult = result
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                REQUEST_RECORD_AUDIO,
            )
            return
        }
        startSpeechInternal(result)
    }

    private fun startSpeechInternal(result: MethodChannel.Result) {
        val useOnDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        if (!useOnDevice && !SpeechRecognizer.isRecognitionAvailable(context)) {
            result.error("speech_unavailable", "SpeechRecognizer unavailable on this device", null)
            return
        }
        pendingSpeechResult?.success(null)
        pendingSpeechResult = result
        speechRecognizer?.destroy()
        val recognizer = if (useOnDevice) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } else {
            SpeechRecognizer.createSpeechRecognizer(context)
        }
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
                        if (pendingSpeechResult === result) pendingSpeechResult = null
                        result.error("speech_error", "SpeechRecognizer error code $error", null)
                    }
                }

                override fun onResults(results: Bundle?) {
                    if (!completed) {
                        completed = true
                        if (pendingSpeechResult === result) pendingSpeechResult = null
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
            try {
                val airplaneMode = Settings.Global.getInt(
                    context.contentResolver,
                    Settings.Global.AIRPLANE_MODE_ON,
                    0,
                ) != 0
                val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                val caps = cm.getNetworkCapabilities(cm.activeNetwork)
                val isOffline = caps == null ||
                    !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)

                val (decisionStatus, promptAvailable) = withContext(Dispatchers.IO) {
                    val dStatus = runCatching {
                        when (decisionClient.checkStatus()) {
                            FeatureStatus.AVAILABLE -> {
                                scope.launch(Dispatchers.IO) { runCatching { decisionClient.warmup() } }
                                "AVAILABLE"
                            }
                            FeatureStatus.DOWNLOADABLE -> "DOWNLOADABLE"
                            FeatureStatus.DOWNLOADING -> "DOWNLOADING"
                            else -> "UNAVAILABLE"
                        }
                    }.getOrDefault("UNAVAILABLE")

                    val pAvail = runCatching {
                        val structuredReady = runCatching {
                            promptClient.isStructuredOutputFeatureAvailable()
                        }.getOrDefault(false)
                        val promptStatus = promptClient.checkStatus()
                        Log.i(
                            TAG,
                            "promptClient status=$promptStatus structuredReady=$structuredReady",
                        )
                        if (promptStatus == FeatureStatus.DOWNLOADABLE &&
                            !isOffline &&
                            promptDownloadStarted.compareAndSet(false, true)
                        ) {
                            scope.launch(Dispatchers.IO) {
                                Log.i(TAG, "Starting promptClient.download()...")
                                runCatching {
                                    promptClient.download().collect { dlStatus ->
                                        Log.i(TAG, "promptClient.download: $dlStatus")
                                    }
                                }.onFailure { err ->
                                    Log.e(TAG, "promptClient.download failed", err)
                                    promptDownloadStarted.set(false)
                                }
                            }
                        }
                        structuredReady || promptStatus == FeatureStatus.AVAILABLE
                    }.getOrDefault(false)

                    Pair(dStatus, pAvail)
                }

                Log.i(
                    TAG,
                    "getDeviceSignals: airplaneMode=$airplaneMode isOffline=$isOffline " +
                        "decisionStatus=$decisionStatus promptAvailable=$promptAvailable",
                )
                result.success(
                    mapOf(
                        "airplaneMode" to airplaneMode,
                        "isOffline" to isOffline,
                        "decisionApiStatus" to decisionStatus,
                        "structuredOutputAvailable" to promptAvailable,
                    ),
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "getDeviceSignals failed", e)
                result.error("signals_error", e.message ?: "Failed to read device signals", null)
            }
        }
    }
}
