package com.dukaandost.app

import android.content.Context
import android.webkit.JavascriptInterface
import com.google.mlkit.genai.common.DownloadCallback
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject

/**
 * Native bridge connecting Dukaan Dost web UI to on-device Gemini Nano
 * via Android AICore & ML Kit GenAI Prompt API.
 *
 * No Gemini Nano API key is used or embedded anywhere.
 * Availability is verified via ML Kit FeatureStatus before running inference.
 */
class GeminiNanoBridge(
    private val context: Context,
    private val emitToWeb: (event: String, detailJson: String) -> Unit
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client: GenerativeModel by lazy { Generation.getClient() }

    @JavascriptInterface
    fun checkAvailability(): String {
        return try {
            val status = runBlocking { client.checkStatus() }
            val label = when (status) {
                FeatureStatus.AVAILABLE -> "AVAILABLE"
                FeatureStatus.DOWNLOADABLE -> "DOWNLOADABLE"
                FeatureStatus.DOWNLOADING -> "DOWNLOADING"
                else -> "UNAVAILABLE"
            }
            JSONObject().apply {
                put("status", label)
                put("provider", "android_aicore_nano")
                put("message", "ML Kit GenAI FeatureStatus=$label")
            }.toString()
        } catch (t: Throwable) {
            JSONObject().apply {
                put("status", "UNAVAILABLE")
                put("provider", "android_aicore_nano")
                put("message", t.message ?: "AICore unavailable on this device")
            }.toString()
        }
    }

    @JavascriptInterface
    fun downloadModel(): String {
        scope.launch {
            try {
                client.download(object : DownloadCallback {
                    override fun onDownloadStarted(bytesToDownload: Long) {
                        emitToWeb("nano-download", "{\"status\":\"downloading\",\"bytes\":$bytesToDownload}")
                    }

                    override fun onDownloadProgress(totalBytesDownloaded: Long) {
                        emitToWeb("nano-download", "{\"status\":\"downloading\",\"downloaded\":$totalBytesDownloaded}")
                    }

                    override fun onDownloadCompleted() {
                        emitToWeb("nano-download", "{\"status\":\"available\"}")
                    }

                    override fun onDownloadFailed(e: GenAiException) {
                        emitToWeb(
                            "nano-download",
                            JSONObject().put("status", "unavailable").put("error", e.message ?: "download failed").toString()
                        )
                    }
                })
            } catch (t: Throwable) {
                emitToWeb(
                    "nano-download",
                    JSONObject().put("status", "unavailable").put("error", t.message ?: "error").toString()
                )
            }
        }
        return JSONObject().put("started", true).toString()
    }

    @JavascriptInterface
    fun interpretOnDevice(userText: String, langCode: String, catalogBrief: String): String {
        return try {
            val status = runBlocking { client.checkStatus() }
            if (status != FeatureStatus.AVAILABLE) {
                return JSONObject().put("intent", "UNKNOWN_COMMAND").put("reason", "nano_not_available").toString()
            }
            val prompt = buildString {
                append("Extract kirana shop intent strictly as JSON ONLY (no markdown) with keys: ")
                append("intent (sale|calculate_bill|add_product|update_price|stock_delivery|expense|customer_payment|supplier_payment|check_udhaar|check_stock|business_report|UNKNOWN_COMMAND), ")
                append("customer, items (array of {product, quantity}), item, qty, unit, selling_price, amount, mode (cash|upi|udhaar). ")
                append("Never calculate totals or output SQL. ")
                append("Language tag: ").append(langCode).append(". ")
                append("Catalog: ").append(catalogBrief.take(600)).append(". ")
                append("Command: ").append(userText)
            }
            val response = runBlocking { client.generateContent(prompt) }
            val text = response.candidates.firstOrNull()?.text?.trim() ?: "{}"
            val start = text.indexOf('{')
            val end = text.lastIndexOf('}')
            if (start >= 0 && end > start) text.substring(start, end + 1) else JSONObject().put("intent", "UNKNOWN_COMMAND").toString()
        } catch (t: Throwable) {
            JSONObject().put("intent", "UNKNOWN_COMMAND").put("reason", t.message ?: "runtime_error").toString()
        }
    }
}
