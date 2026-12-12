package expo.modules.tlstrust

import android.content.Context
import android.security.KeyChain
import java.net.Socket
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate
import javax.net.ssl.SSLEngine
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
}

class ClientCertKeyManager(
  private val alias: String?,
  private val source: ClientKeySource,
) : X509ExtendedKeyManager() {
  @Volatile
  var problem: ClientCertProblem? = null
    private set

  @Volatile
  private var material: Pair<PrivateKey, Array<X509Certificate>>? = null

  private fun load(name: String): Pair<PrivateKey, Array<X509Certificate>>? = try {
    val key = source.privateKey(name)
    val chain = source.certificateChain(name)
    if (key != null && !chain.isNullOrEmpty()) key to chain else null
  } catch (e: Exception) {
    null
  }

  private fun chooseAlias(): String? {
    val name = alias
    if (name == null) {
      problem = ClientCertProblem.MISSING
      return null
    }
    val loaded = load(name)
    if (loaded == null) {
      problem = ClientCertProblem.UNAVAILABLE
      return null
    }
    material = loaded
    problem = null
    return name
  }

  override fun chooseClientAlias(keyTypes: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?): String? =
    chooseAlias()

  override fun chooseEngineClientAlias(keyTypes: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?): String? =
    chooseAlias()

  override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? =
    alias?.let { arrayOf(it) }

  override fun getPrivateKey(requested: String?): PrivateKey? =
    if (requested != null && requested == alias) material?.first else null

  override fun getCertificateChain(requested: String?): Array<X509Certificate>? =
    if (requested != null && requested == alias) material?.second else null

  override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null

  override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
}
