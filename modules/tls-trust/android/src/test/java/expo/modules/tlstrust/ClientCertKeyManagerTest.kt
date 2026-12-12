package expo.modules.tlstrust

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.IOException
import java.security.PrivateKey
import java.security.cert.X509Certificate
import javax.net.ssl.KeyManager
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager

class ClientCertKeyManagerTest {
  private val authority = HeldCertificate.Builder().certificateAuthority(0).commonName("Test CA").build()
  private val serverCertificate = HeldCertificate.Builder().signedBy(authority).addSubjectAlternativeName("localhost").build()
  private val clientCertificate = HeldCertificate.Builder().signedBy(authority).commonName("agent").build()
  private val server = MockWebServer()

  private class FakeKeySource(private val held: HeldCertificate?, private val failure: Exception? = null) : ClientKeySource {
    override fun privateKey(alias: String): PrivateKey? {
      failure?.let { throw it }
      return held?.keyPair?.private
    }

    override fun certificateChain(alias: String): Array<X509Certificate>? = held?.let { arrayOf(it.certificate) }
  }

  @Before
  fun startServer() {
    val serverHandshake = HandshakeCertificates.Builder()
      .heldCertificate(serverCertificate)
      .addTrustedCertificate(authority.certificate)
      .build()
    server.useHttps(serverHandshake.sslSocketFactory(), false)
  }

  @After
  fun stopServer() {
    server.shutdown()
  }

  private fun clientWith(keyManager: ClientCertKeyManager): OkHttpClient {
    val trust = HandshakeCertificates.Builder().addTrustedCertificate(authority.certificate).build().trustManager
    val sslContext = SSLContext.getInstance("TLS")
    sslContext.init(arrayOf<KeyManager>(keyManager), arrayOf<TrustManager>(trust), null)
    return OkHttpClient.Builder().sslSocketFactory(sslContext.socketFactory, trust).build()
  }

  private fun get(client: OkHttpClient): Int =
    client.newCall(Request.Builder().url(server.url("/status.php")).build()).execute().use { it.code }

  private fun assertFails(client: OkHttpClient) {
    try {
      get(client)
      fail("request without an accepted client certificate succeeded")
    } catch (expected: IOException) {
    }
  }

  @Test
  fun presentsTheChosenCertificateWhenTheServerRequiresOne() {
    server.requireClientAuth()
    server.enqueue(MockResponse().setBody("ok"))
    val keyManager = ClientCertKeyManager("agent", FakeKeySource(clientCertificate))

    assertEquals(200, get(clientWith(keyManager)))
    assertNull(keyManager.problem)
    val presented = server.takeRequest().handshake!!.peerCertificates.first() as X509Certificate
    assertEquals(clientCertificate.certificate, presented)
  }

  @Test
  fun reportsMissingWhenNoCertificateIsChosen() {
    server.requireClientAuth()
    server.enqueue(MockResponse().setBody("ok"))
    val keyManager = ClientCertKeyManager(null, FakeKeySource(clientCertificate))

    assertFails(clientWith(keyManager))
    assertEquals(ClientCertProblem.MISSING, keyManager.problem)
  }

  @Test
  fun reportsUnavailableWhenTheChosenKeyIsGone() {
    server.requireClientAuth()
    server.enqueue(MockResponse().setBody("ok"))
    val keyManager = ClientCertKeyManager("agent", FakeKeySource(null, IllegalStateException("removed from KeyChain")))

    assertFails(clientWith(keyManager))
    assertEquals(ClientCertProblem.UNAVAILABLE, keyManager.problem)
  }

  @Test
  fun leavesServersThatDoNotAskForACertificateAlone() {
    server.enqueue(MockResponse().setBody("ok"))
    val keyManager = ClientCertKeyManager(null, FakeKeySource(null))

    assertEquals(200, get(clientWith(keyManager)))
    assertNull(keyManager.problem)
    assertTrue(server.takeRequest().handshake!!.peerCertificates.isEmpty())
  }
}
