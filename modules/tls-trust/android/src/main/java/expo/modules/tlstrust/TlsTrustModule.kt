package expo.modules.tlstrust

import android.content.ActivityNotFoundException
import android.security.KeyChain
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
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
import javax.net.ssl.KeyManager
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
  private val clientsByHostKey = ConcurrentHashMap<String, HostClient>()
  private val clientCertAliases = ConcurrentHashMap<String, String>()
  private val keySource: ClientKeySource by lazy {
    KeyChainKeySource(requireNotNull(appContext.reactContext).applicationContext)
  }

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

  private fun normalized(hostKey: String): String =
    "https://$hostKey".toHttpUrlOrNull()?.let(::hostKey) ?: hostKey

  private fun iso(date: java.util.Date): String {
    val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(date)
  }

  private class HostClient(val http: OkHttpClient, val keyManager: ClientCertKeyManager)

  private fun clientFor(hostKey: String): HostClient =
    clientsByHostKey.getOrPut(hostKey) { buildClient(hostKey) }

  private fun buildClient(hostKey: String): HostClient {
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
    val keyManager = ClientCertKeyManager(hostKey.substringBeforeLast(':'), clientCertAliases[hostKey], keySource)
    val sslContext = SSLContext.getInstance("TLS")
    sslContext.init(arrayOf<KeyManager>(keyManager), arrayOf<TrustManager>(trustManager), null)
    val http = sharedClient.newBuilder()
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
    return HostClient(http, keyManager)
  }

  override fun definition() = ModuleDefinition {
    Name("TlsTrust")

    Function("setPins") { map: Map<String, List<String>> ->
      pins.clear()
      map.forEach { (host, list) -> pins[host] = list.map { it.uppercase() }.toSet() }
      clientsByHostKey.clear()
    }

    Function("setClientCertAliases") { map: Map<String, String> ->
      val aliases = map.mapKeys { normalized(it.key) }
      if (aliases != clientCertAliases) {
        clientCertAliases.clear()
        clientCertAliases.putAll(aliases)
        clientsByHostKey.clear()
        sharedClient.connectionPool.evictAll()
      }
    }

    AsyncFunction("chooseClientCertificate") { host: String, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("NO_ACTIVITY", "no foreground activity to show the certificate picker", null)
        return@AsyncFunction
      }
      val hostname = host.substringBeforeLast(':').removePrefix("[").removeSuffix("]")
      val port = host.substringAfterLast(':').toIntOrNull() ?: 443
      KeyChain.choosePrivateKeyAlias(
        activity,
        { alias -> promise.resolve(alias) },
        arrayOf("RSA", "EC"),
        null,
        hostname,
        port,
        clientCertAliases[normalized(host)],
      )
    }

    Function("openCertificateInstaller") {
      val activity = appContext.currentActivity ?: return@Function false
      try {
        activity.startActivity(KeyChain.createInstallIntent())
        true
      } catch (e: ActivityNotFoundException) {
        false
      }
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

        val host = clientFor(hostKey(httpUrl))
        val call = host.http.newCall(builder.build())
        call.timeout().timeout(timeoutMs, TimeUnit.MILLISECONDS)
        call.enqueue(object : Callback {
          override fun onFailure(call: Call, e: IOException) {
            rejectRequest(e, urlStr, promise, host.keyManager.problemAfter(e))
          }

          override fun onResponse(call: Call, response: Response) {
            try {
              response.use {
                val problem = host.keyManager.problemAfter(it.code)
                promise.resolve(
                  if (problem == null) responseResult(it, maxBodyBytes) else clientCertRequired(httpUrl, problem)
                )
              }
            } catch (e: Exception) {
              rejectRequest(e, urlStr, promise)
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

  private fun clientCertRequired(url: HttpUrl, problem: ClientCertProblem): Map<String, Any> = mapOf(
    "type" to "client_cert_required",
    "host" to hostKey(url),
    "reason" to problem.reason,
  )

  private fun rejectRequest(
    e: Exception,
    urlStr: String,
    promise: Promise,
    clientCertProblem: ClientCertProblem? = null,
  ) {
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
    } else if (clientCertProblem != null) {
      promise.resolve(clientCertRequired(urlStr.toHttpUrl(), clientCertProblem))
    } else if (e is BodyTooLargeException) {
      promise.reject("RESPONSE_TOO_LARGE", "response body exceeds limit", e)
    } else {
      promise.reject("REQUEST_FAILED", e.message ?: "request failed", e)
    }
  }
}
