package io.github.zepplife.exporter.sync

import io.github.zepplife.exporter.config.BridgeConfig
import io.github.zepplife.exporter.config.CloudMode
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

data class UploadResult(
    val ok: Boolean,
    val statusCode: Int,
    val message: String,
    val targetPath: String = ""
)

object CloudInboxUploader {
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 15_000
    private const val MAX_ATTEMPTS = 2
    private const val EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

    fun buildS3InboxKey(sourceApp: String): String {
        val safe = sourceApp.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        return "rehab/sol-v2/inbox/$safe.json"
    }

    fun davRoot(rawPath: String): String {
        val cleaned = rawPath.trim().trim('/')
        if (cleaned.isEmpty()) return ""
        return if (cleaned.endsWith(".json", ignoreCase = true)) {
            val pos = cleaned.lastIndexOf('/')
            if (pos >= 0) cleaned.substring(0, pos) else ""
        } else {
            cleaned
        }
    }

    fun buildDavInboxPath(davPath: String, sourceApp: String): String {
        val safe = sourceApp.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val root = davRoot(davPath)
        val prefix = if (root.isNotEmpty()) "$root/" else ""
        return "${prefix}sol-v2/inbox/$safe.json"
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun hmacSha256(key: ByteArray, data: String): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data.toByteArray(StandardCharsets.UTF_8))
    }

    fun computeAwsV4AuthHeaders(
        method: String,
        endpoint: String,
        region: String,
        bucket: String,
        accessKey: String,
        secretKey: String,
        objectKey: String,
        bodyBytes: ByteArray?,
        amzDate: String
    ): Map<String, String> {
        val uri = URI(endpoint.trim().trimEnd('/'))
        val host = if (uri.port > 0) "${uri.host}:${uri.port}" else uri.host
        val dateStamp = amzDate.substring(0, 8)
        val normalizedKey = objectKey.trimStart('/')
        val canonicalUri = "/$bucket/$normalizedKey"
        val payloadHash = if (bodyBytes != null) sha256Hex(bodyBytes) else EMPTY_SHA256
        val signedHeaders = "host;x-amz-content-sha256;x-amz-date"
        val canonicalHeaders = "host:$host\nx-amz-content-sha256:$payloadHash\nx-amz-date:$amzDate\n"
        val canonicalRequest = "$method\n$canonicalUri\n\n$canonicalHeaders\n$signedHeaders\n$payloadHash"
        val scope = "$dateStamp/$region/s3/aws4_request"
        val stringToSign = "AWS4-HMAC-SHA256\n$amzDate\n$scope\n${sha256Hex(canonicalRequest.toByteArray(StandardCharsets.UTF_8))}"

        val kDate = hmacSha256(("AWS4$secretKey").toByteArray(StandardCharsets.UTF_8), dateStamp)
        val kRegion = hmacSha256(kDate, region)
        val kService = hmacSha256(kRegion, "s3")
        val kSigning = hmacSha256(kService, "aws4_request")
        val signature = hmacSha256(kSigning, stringToSign).joinToString("") { "%02x".format(it) }

        return linkedMapOf(
            "Authorization" to "AWS4-HMAC-SHA256 Credential=$accessKey/$scope, SignedHeaders=$signedHeaders, Signature=$signature",
            "x-amz-date" to amzDate,
            "x-amz-content-sha256" to payloadHash,
            "Content-Type" to "application/json; charset=utf-8"
        )
    }

    fun upload(config: BridgeConfig, sourceApp: String, jsonBytes: ByteArray): UploadResult {
        if (!config.hasValidCloudConfig()) {
            return UploadResult(false, 0, "未配置完整的 WebDAV / S3 参数")
        }
        return when (config.cloudMode) {
            CloudMode.WEBDAV -> uploadWebDav(config, buildDavInboxPath(config.davPath, sourceApp), jsonBytes)
            CloudMode.S3 -> uploadS3(config, buildS3InboxKey(sourceApp), jsonBytes)
            CloudMode.NONE -> UploadResult(false, 0, "云端模式未启用")
        }
    }

    fun testConnection(config: BridgeConfig): UploadResult {
        if (!config.hasValidCloudConfig()) {
            return UploadResult(false, 0, "请先填写完整的 WebDAV / S3 参数")
        }
        val probe = """{"schema":"rehab-health-bridge-probe","ts":${System.currentTimeMillis()}}"""
            .toByteArray(StandardCharsets.UTF_8)
        return when (config.cloudMode) {
            CloudMode.WEBDAV -> uploadWebDav(config, buildDavInboxPath(config.davPath, "_probe"), probe)
            CloudMode.S3 -> uploadS3(config, buildS3InboxKey("_probe"), probe)
            CloudMode.NONE -> UploadResult(false, 0, "未选择云端方式")
        }
    }

    private fun uploadWebDav(config: BridgeConfig, relativePath: String, bodyBytes: ByteArray): UploadResult {
        val base = config.davUrl.trim().trimEnd('/')
        val fullUrl = "$base/$relativePath"
        val authHeader = buildBasicAuth(config.davUser, config.davPass)

        for (attempt in 1..MAX_ATTEMPTS) {
            try {
                var code = doPut(fullUrl, bodyBytes, mapOf("Content-Type" to "application/json; charset=utf-8") + authHeader)
                if (code == 409) {
                    ensureWebDavDirs(base, relativePath, authHeader)
                    code = doPut(fullUrl, bodyBytes, mapOf("Content-Type" to "application/json; charset=utf-8") + authHeader)
                }
                if (code in 200..299) {
                    return UploadResult(true, code, "WebDAV 上传成功 ($code)", relativePath)
                }
                if (code != 429 && code < 500) {
                    return UploadResult(false, code, "WebDAV 写入失败 (HTTP $code)", relativePath)
                }
                if (attempt == MAX_ATTEMPTS) {
                    return UploadResult(false, code, "WebDAV 服务异常 (HTTP $code)", relativePath)
                }
            } catch (e: IOException) {
                if (attempt == MAX_ATTEMPTS) {
                    return UploadResult(false, 0, "WebDAV 网络失败: ${e.message ?: e.javaClass.simpleName}", relativePath)
                }
            }
        }
        return UploadResult(false, 0, "WebDAV 上传未完成", relativePath)
    }

    private fun ensureWebDavDirs(base: String, relativePath: String, authHeader: Map<String, String>) {
        val parts = relativePath.split('/').dropLast(1).filter { it.isNotBlank() }
        var current = base
        for (dir in parts) {
            current = "$current/$dir"
            val conn = (URL("$current/").openConnection() as HttpURLConnection).apply {
                requestMethod = "MKCOL"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                instanceFollowRedirects = false
                for ((k, v) in authHeader) setRequestProperty(k, v)
            }
            try {
                conn.responseCode
            } catch (_: IOException) {
            } finally {
                conn.disconnect()
            }
        }
    }

    private fun uploadS3(config: BridgeConfig, objectKey: String, bodyBytes: ByteArray): UploadResult {
        val endpoint = config.s3Endpoint.trim().trimEnd('/')
        val fullUrl = "$endpoint/${config.s3Bucket.trim()}/$objectKey"
        for (attempt in 1..MAX_ATTEMPTS) {
            try {
                val headers = computeAwsV4AuthHeaders(
                    method = "PUT",
                    endpoint = endpoint,
                    region = config.s3Region.trim(),
                    bucket = config.s3Bucket.trim(),
                    accessKey = config.s3Key.trim(),
                    secretKey = config.s3Secret,
                    objectKey = objectKey,
                    bodyBytes = bodyBytes,
                    amzDate = formatAmzDateNow()
                )
                val code = doPut(fullUrl, bodyBytes, headers)
                if (code in 200..299) {
                    return UploadResult(true, code, "S3 上传成功 ($code)", objectKey)
                }
                if (code != 429 && code < 500) {
                    return UploadResult(false, code, "S3 写入失败 (HTTP $code)", objectKey)
                }
                if (attempt == MAX_ATTEMPTS) {
                    return UploadResult(false, code, "S3 服务异常 (HTTP $code)", objectKey)
                }
            } catch (e: IOException) {
                if (attempt == MAX_ATTEMPTS) {
                    return UploadResult(false, 0, "S3 网络失败: ${e.message ?: e.javaClass.simpleName}", objectKey)
                }
            }
        }
        return UploadResult(false, 0, "S3 上传未完成", objectKey)
    }

    private fun doPut(urlString: String, bodyBytes: ByteArray, headers: Map<String, String>): Int {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            requestMethod = "PUT"
            doOutput = true
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            instanceFollowRedirects = false
            setFixedLengthStreamingMode(bodyBytes.size)
            for ((k, v) in headers) setRequestProperty(k, v)
        }
        return try {
            conn.outputStream.use { it.write(bodyBytes) }
            conn.responseCode
        } finally {
            conn.disconnect()
        }
    }

    private fun buildBasicAuth(user: String, pass: String): Map<String, String> {
        if (user.isEmpty() && pass.isEmpty()) return emptyMap()
        val encoded = java.util.Base64.getEncoder()
            .encodeToString("$user:$pass".toByteArray(StandardCharsets.UTF_8))
        return mapOf("Authorization" to "Basic $encoded")
    }

    private fun formatAmzDateNow(): String {
        val sdf = SimpleDateFormat("yyyyMMdd'T'HHmmss'Z'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(Date())
    }
}
