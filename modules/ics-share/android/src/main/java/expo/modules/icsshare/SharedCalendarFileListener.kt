package expo.modules.icsshare

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import expo.modules.core.interfaces.ReactActivityLifecycleListener

class SharedCalendarFileListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    activity.intent?.let(::openSharedCalendarFileAsView)
  }

  override fun onNewIntent(intent: Intent): Boolean {
    openSharedCalendarFileAsView(intent)
    return false
  }
}

internal fun openSharedCalendarFileAsView(intent: Intent) {
  if (intent.action != Intent.ACTION_SEND) return
  val sharedFileUri = sharedStreamUri(intent) ?: return
  intent.action = Intent.ACTION_VIEW
  intent.setDataAndType(sharedFileUri, intent.type)
}

private fun sharedStreamUri(intent: Intent): Uri? =
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
  } else {
    @Suppress("DEPRECATION")
    intent.getParcelableExtra(Intent.EXTRA_STREAM)
  }
