// SPDX-License-Identifier: GPL-3.0-or-later
package ie.getpass.proton

import android.app.Activity
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.CancellationSignal
import android.os.Looper
import android.util.AtomicFile
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import uniffi.pass_core.PhonePlatform

// Owner calls are serialized by ProtonModule. Do not keep a stale Activity across browser login.
internal class PhoneHost(private val current: () -> Activity?) : PhonePlatform {
  override fun openLogin(url: String): Boolean = runCatching {
    val activity = current() ?: return false
    if (!url.startsWith("https://account.proton.me/desktop/login?app=pass#payload=")) return false
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
      .addCategory(Intent.CATEGORY_BROWSABLE)
      .addFlags(Intent.FLAG_ACTIVITY_NO_HISTORY)
    activity.startActivity(intent)
    true
  }.getOrDefault(false)

  override fun confirm(description: String): Boolean = runCatching {
    if (Looper.myLooper() == Looper.getMainLooper()) return false
    // During login the owner must return from Proton's browser tab.
    for (i in 1..120) {
      if (current()?.hasWindowFocus() == true) break
      Thread.sleep(250)
    }
    val activity = current() ?: return false
    val cancel = CancellationSignal()
    val done = CountDownLatch(1)
    val allowed = AtomicBoolean(false)
    val executor = activity.mainExecutor
    executor.execute {
      try {
        if (activity !== current() || !activity.hasWindowFocus() || cancel.isCanceled) {
          done.countDown()
          return@execute
        }
        BiometricPrompt.Builder(activity)
          .setTitle("Passie · Proton Pass")
          .setDescription(description)
          .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
          .setNegativeButton("Cancel", executor) { _, _ -> done.countDown() }
          .build().authenticate(cancel, executor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
              allowed.set(activity === current() && !activity.isFinishing && !activity.isDestroyed)
              done.countDown()
            }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
              done.countDown()
            }
          })
      } catch (_: Exception) { done.countDown() }
    }
    try {
      done.await(45, TimeUnit.SECONDS) && allowed.get()
    } finally { cancel.cancel() }
  }.getOrDefault(false)

  // Journal contains a request digest, expiry and optional token ID digest only.
  // Uncertain attempts survive a crash and block another grant until reconciled.
  private fun edit(change: (JSONObject) -> Boolean): Boolean = runCatching {
    val dir = current()?.noBackupFilesDir ?: return false
    val file = AtomicFile(File(dir, "passie-grants-v1"))
    val records = if (file.baseFile.exists() || File(dir, "passie-grants-v1.bak").exists())
      JSONObject(String(file.readFully(), Charsets.UTF_8)) else JSONObject()
    val now = System.currentTimeMillis() / 1000
    for (key in records.keys().asSequence().toList()) {
      if (records.getJSONObject(key).getLong("expires") <= now) records.remove(key)
    }
    if (!change(records)) return false
    val output = file.startWrite()
    try {
      output.write(records.toString().toByteArray())
      file.finishWrite(output)
      JSONObject(String(file.readFully(), Charsets.UTF_8)).toString() == records.toString()
    } catch (_: Exception) {
      file.failWrite(output)
      false
    }
  }.getOrDefault(false)

  override fun reserve(topic: String, expiry: Long) = edit { records ->
    if (records.has(topic) || records.keys().asSequence().any {
        records.getJSONObject(it).getString("handle").isEmpty()
      }) return@edit false
    records.put(topic, JSONObject().put("expires", expiry).put("handle", ""))
    true
  }
  override fun created(topic: String, id: String) = edit { records ->
    val digest = MessageDigest.getInstance("SHA-256").digest(id.toByteArray())
    records.getJSONObject(topic).put("handle", digest.joinToString("") { "%02x".format(it) })
    true
  }
  override fun removed(topic: String) {
    edit { records -> records.getJSONObject(topic).put("handle", "deleted"); true }
  }
  fun revoked(handle: String) = edit { records ->
    for (key in records.keys()) {
      val item = records.getJSONObject(key)
      if (item.getString("handle") == handle) item.put("handle", "deleted")
    }
    true
  }
  fun uncertain(): Boolean {
    var pending = false
    return !edit { records ->
      pending = records.keys().asSequence().any { records.getJSONObject(it).getString("handle").isEmpty() }
      true
    } || pending
  }
}
