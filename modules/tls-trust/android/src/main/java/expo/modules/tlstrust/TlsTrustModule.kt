package expo.modules.tlstrust

import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.internal.tls.OkHostnameVerifier
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

class UntrustedCertException(val cert: X509Certificate) : CertificateException()

internal class BodyTooLargeException : Exception("response body exceeds limit")

internal fun shouldSkipHostnameVerification(pinned: Set<String>, leafSha256: String?): Boolean =
  leafSha256 != null && pinned.contains(leafSha256)

class TlsTrustModule : Module() {
  private val pins = ConcurrentHashMap<String, Set<String>>()
  private val sharedClient: OkHttpClient by lazy { OkHttpClient.Builder().build() }
  private val clientsByHostKey = ConcurrentHashMap<String, OkHttpClient>()

  private val defaultTrust: X509TrustManager by lazy {
    val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    tmf.init(null as java.security.KeyStore?)
    tmf.trustManagers.first { it is X509TrustManager } as X509TrustManager
  }

  private fun sha256Hex(cert: X509Certificate): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(cert.encoded)
    return digest.joinToString(":") { "%02X".format(it) }
  }

  private fun hostKey(url: HttpUrl): String {
    val port = if (url.port != -1) url.port else if (url.scheme == "https") 443 else 80
    return "${url.host}:$port"
  }

  private fun iso(date: java.util.Date): String {
    val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(date)
  }

  private fun clientFor(hostKey: String): OkHttpClient =
    clientsByHostKey.getOrPut(hostKey) { buildClient(hostKey) }

  private fun buildClient(hostKey: String): OkHttpClient {
    val pinned = pins[hostKey] ?: emptySet()
    val trustManager = object : X509TrustManager {
      override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {}
      override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        val leaf = chain.first()
        if (pinned.contains(sha256Hex(leaf))) return
        try {
          defaultTrust.checkServerTrusted(chain, authType)
        } catch (e: CertificateException) {
          throw UntrustedCertException(leaf)
        }
      }
      override fun getAcceptedIssuers(): Array<X509Certificate> = defaultTrust.acceptedIssuers
    }
    val sslContext = SSLContext.getInstance("TLS")
    sslContext.init(null, arrayOf<TrustManager>(trustManager), null)
    return sharedClient.newBuilder()
      .sslSocketFactory(sslContext.socketFactory, trustManager)
      .hostnameVerifier(
        HostnameVerifier { hostname, session ->
          val leafSha = try {
            (session.peerCertificates.firstOrNull() as? X509Certificate)?.let { sha256Hex(it) }
          } catch (e: Exception) {
            null
          }
          if (shouldSkipHostnameVerification(pinned, leafSha)) true
          else OkHostnameVerifier.verify(hostname, session)
        }
      )
      .build()
  }

  // In-flight calls by client-generated id, so a JS-side watchdog timeout can
  // cancel the native request instead of letting it run in the background.
  private val inflightCalls = java.util.concurrent.ConcurrentHashMap<String, okhttp3.Call>()

  override fun definition() = ModuleDefinition {
    Name("TlsTrust")

    Function("setPins") { map: Map<String, List<String>> ->
      pins.clear()
      map.forEach { (host, list) -> pins[host] = list.map { it.uppercase() }.toSet() }
      clientsByHostKey.clear()
    }

    Function("cancel") { requestId: String ->
      inflightCalls.remove(requestId)?.cancel()
    }

    AsyncFunction("request") { params: Map<String, Any?>, promise: Promise ->
      val urlStr = params["url"] as String
      try {
        val method = params["method"] as? String ?: "GET"
        @Suppress("UNCHECKED_CAST")
        val headers = (params["headers"] as? Map<String, String>) ?: emptyMap()
        val bodyB64 = params["bodyBase64"] as? String
        val timeoutMs = (params["timeoutMs"] as? Number)?.toLong() ?: 20000L
        val maxBodyBytes = (params["maxBodyBytes"] as? Number)?.toLong() ?: -1L

        val httpUrl = urlStr.toHttpUrl()
        val body = bodyB64?.let { Base64.decode(it, Base64.DEFAULT).toRequestBody(null) }
        val builder = Request.Builder().url(httpUrl).method(method, body)
        headers.forEach { (k, v) -> builder.addHeader(k, v) }

        val requestId = params["requestId"] as? String
        val call = clientFor(hostKey(httpUrl)).newCall(builder.build())
        call.timeout().timeout(timeoutMs, TimeUnit.MILLISECONDS)
        if (requestId != null) inflightCalls[requestId] = call
        call.enqueue(object : Callback {
          override fun onFailure(call: Call, e: IOException) {
            if (requestId != null) inflightCalls.remove(requestId)
            rejectRequest(e, urlStr, promise)
          }

          override fun onResponse(call: Call, response: Response) {
            try {
              response.use { promise.resolve(responseResult(it, maxBodyBytes)) }
            } catch (e: Exception) {
              rejectRequest(e, urlStr, promise)
            } finally {
              if (requestId != null) inflightCalls.remove(requestId)
            }
          }
        })
      } catch (e: Exception) {
        rejectRequest(e, urlStr, promise)
      }
    }
  }

  private fun responseResult(resp: Response, maxBodyBytes: Long): Map<String, Any> {
    val respBody = resp.body
    val bytes = if (respBody == null) {
      ByteArray(0)
    } else {
      if (maxBodyBytes >= 0 && respBody.contentLength() > maxBodyBytes) {
        throw BodyTooLargeException()
      }
      val stream = respBody.byteStream()
      val out = ByteArrayOutputStream()
      val buf = ByteArray(16 * 1024)
      var total = 0L
      while (true) {
        val n = stream.read(buf)
        if (n < 0) break
        total += n
        if (maxBodyBytes >= 0 && total > maxBodyBytes) throw BodyTooLargeException()
        out.write(buf, 0, n)
      }
      out.toByteArray()
    }
    val responseHeaders = HashMap<String, String>()
    resp.headers.forEach { responseHeaders[it.first] = it.second }
    return mapOf(
      "type" to "response",
      "status" to resp.code,
      "headers" to responseHeaders,
      "bodyBase64" to Base64.encodeToString(bytes, Base64.NO_WRAP),
    )
  }

  private fun rejectRequest(e: Exception, urlStr: String, promise: Promise) {
    val untrusted = generateSequence(e as Throwable?) { it.cause }
      .firstOrNull { it is UntrustedCertException } as? UntrustedCertException
    if (untrusted != null) {
      val cert = untrusted.cert
      promise.resolve(
        mapOf(
          "type" to "untrusted_cert",
          "host" to hostKey(urlStr.toHttpUrl()),
          "sha256" to sha256Hex(cert),
          "subject" to cert.subjectDN.name,
          "issuer" to cert.issuerDN.name,
          "notBefore" to iso(cert.notBefore),
          "notAfter" to iso(cert.notAfter),
        )
      )
    } else if (e is BodyTooLargeException) {
      promise.reject("RESPONSE_TOO_LARGE", "response body exceeds limit", e)
    } else {
      promise.reject("REQUEST_FAILED", e.message ?: "request failed", e)
    }
  }
}
