package expo.modules.tlstrust

import android.content.Context
import android.security.KeyChain
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.Socket
import java.net.UnknownHostException
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509ExtendedKeyManager

interface ClientKeySource {
  fun privateKey(alias: String): PrivateKey?
  fun certificateChain(alias: String): Array<X509Certificate>?
}

class KeyChainKeySource(private val context: Context) : ClientKeySource {
  override fun privateKey(alias: String): PrivateKey? = KeyChain.getPrivateKey(context, alias)
  override fun certificateChain(alias: String): Array<X509Certificate>? = KeyChain.getCertificateChain(context, alias)
}

enum class ClientCertProblem(val reason: String) {
  MISSING("missing"),
  UNAVAILABLE("unavailable"),
  REFUSED("refused"),
}

private val CERTIFICATE_REFUSAL_STATUSES = setOf(400, 403)

private fun isUnrelated(failure: Throwable): Boolean =
  failure is InterruptedIOException || failure is UnknownHostException ||
    failure is ConnectException || failure is NoRouteToHostException ||
    failure is SSLPeerUnverifiedException

class ClientCertKeyManager(
  private val host: String,
  private val alias: String?,
  private val source: ClientKeySource,
) : X509ExtendedKeyManager() {
  @Volatile
  var problem: ClientCertProblem? = null
    private set

  @Volatile
  private var material: Pair<PrivateKey, Array<X509Certificate>>? = null

  @Volatile
  private var accepted = false

  fun problemAfter(status: Int): ClientCertProblem? {
    if (status in CERTIFICATE_REFUSAL_STATUSES) return problem
    if (problem == ClientCertProblem.MISSING || problem == ClientCertProblem.REFUSED) accepted = true
    problem = null
    return null
  }

  fun problemAfter(failure: IOException): ClientCertProblem? {
    val attempts = listOf<Throwable>(failure) + failure.suppressed
    return if (attempts.all(::isUnrelated)) null else problem
  }

  private fun load(name: String): Pair<PrivateKey, Array<X509Certificate>>? = try {
    val key = source.privateKey(name)
    val chain = source.certificateChain(name)
    if (key != null && !chain.isNullOrEmpty()) key to chain else null
  } catch (e: Exception) {
    null
  }

  private fun chooseAlias(peerHost: String?): String? {
    if (peerHost != null && !peerHost.equals(host, ignoreCase = true)) return null
    val name = alias
    if (name == null) {
      problem = ClientCertProblem.MISSING.takeUnless { accepted }
      return null
    }
    val loaded = load(name)
    if (loaded == null) {
      problem = ClientCertProblem.UNAVAILABLE
      return null
    }
    material = loaded
    problem = ClientCertProblem.REFUSED.takeUnless { accepted }
    return name
  }

  override fun chooseClientAlias(keyTypes: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?): String? =
    chooseAlias((socket as? SSLSocket)?.handshakeSession?.peerHost)

  override fun chooseEngineClientAlias(keyTypes: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?): String? =
    chooseAlias(engine?.peerHost)

  override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? =
    alias?.let { arrayOf(it) }

  override fun getPrivateKey(requested: String?): PrivateKey? =
    if (requested != null && requested == alias) material?.first else null

  override fun getCertificateChain(requested: String?): Array<X509Certificate>? =
    if (requested != null && requested == alias) material?.second else null

  override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null

  override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
}
