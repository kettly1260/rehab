package io.github.zepplife.exporter.sync

import io.github.zepplife.exporter.config.BridgeConfig
import io.github.zepplife.exporter.config.CloudMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CloudInboxUploaderTest {

    @Test
    fun pathBuilders_useIsolatedSolInbox() {
        assertEquals("rehab/sol-v2/inbox/zepp-life.json", CloudInboxUploader.buildS3InboxKey("zepp-life"))
        assertEquals("rehab/backup/sol-v2/inbox/heytap-health.json", CloudInboxUploader.buildDavInboxPath("/rehab/backup/data.json", "heytap-health"))
        assertEquals("rehab/sol-v2/inbox/zepp-life.json", CloudInboxUploader.buildDavInboxPath("rehab", "zepp-life"))
        assertEquals("sol-v2/inbox/zepp-life.json", CloudInboxUploader.buildDavInboxPath("", "zepp-life"))
    }

    @Test
    fun awsV4Signing_producesExpectedHeaderFormat() {
        val headers = CloudInboxUploader.computeAwsV4AuthHeaders(
            method = "PUT",
            endpoint = "https://example.r2.cloudflarestorage.com",
            region = "auto",
            bucket = "my-bucket",
            accessKey = "AKIAEXAMPLE",
            secretKey = "SECRETEXAMPLE",
            objectKey = "rehab/sol-v2/inbox/zepp-life.json",
            bodyBytes = "{}".toByteArray(),
            amzDate = "20261226T140000Z"
        )
        val auth = headers["Authorization"]
        assertNotNull(auth)
        assertTrue(auth!!.startsWith("AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261226/auto/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="))
    }

    @Test
    fun pairingClipboardParser_readsRehabJson() {
        val raw = """{"schema":"rehab-health-bridge-pairing-v1","rehabUrl":"https://kettly1260.github.io/rehab","cloudMode":"webdav","dav":{"url":"https://dav.test.com","user":"u","pass":"p","path":"rehab/data.json"},"includeWorkouts":false}"""
        val cfg = BridgeConfig.fromRehabClipboardJson(raw)
        assertNotNull(cfg)
        assertEquals(CloudMode.WEBDAV, cfg!!.cloudMode)
        assertEquals("https://dav.test.com", cfg.davUrl)
        assertEquals(false, cfg.includeWorkouts)
    }
}
