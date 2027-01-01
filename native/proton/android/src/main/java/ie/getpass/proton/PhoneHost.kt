// SPDX-License-Identifier: GPL-3.0-or-later
package ie.getpass.proton

import android.app.Activity
import android.app.AlertDialog
import android.view.WindowManager
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView
import java.util.concurrent.atomic.AtomicReference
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

  // Keep even the unselected names out of JS, screenshots and application logs.
  override fun pick(title: String, options: List<String>) = choose(title, options)

  override fun pickItems(details: String, options: List<String>, count: UInt) =
    choose("Select ${count} for read access", options, details, count.toInt())

  private fun choose(title: String, options: List<String>, details: String = "", required: Int = 0): List<UInt> = runCatching {
    if (Looper.myLooper() == Looper.getMainLooper() || options.size !in 1..500) return emptyList()
    // The previous picker may still be handing focus back to the activity.
    for (i in 1..20) {
      if (current()?.hasWindowFocus() == true) break
      Thread.sleep(50)
    }
    val activity = current() ?: return emptyList()
    val result = AtomicReference<List<UInt>>(emptyList())
    val done = CountDownLatch(1)
    val dialog = AtomicReference<AlertDialog?>()
    val executor = activity.mainExecutor
    executor.execute {
      try {
        if (activity !== current() || !activity.hasWindowFocus() || done.count == 0L) {
          done.countDown()
          return@execute
        }
        val list = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        if (details.isNotEmpty()) list.addView(android.widget.TextView(activity).apply {
          text = details
          setPadding(24, 20, 24, 20)
        })
        val choices = options.map { value ->
          CheckBox(activity).apply {
            text = value
            isChecked = false
            isSaveEnabled = false
            filterTouchesWhenObscured = true
            setPadding(24, 20, 24, 20)
            list.addView(this)
          }
        }
        val panel = AlertDialog.Builder(activity)
          .setTitle(title)
          .setView(ScrollView(activity).apply { addView(list) })
          .setNegativeButton("Cancel", null)
          .setPositiveButton("Continue") { _, _ ->
            if (activity === current() && !activity.isFinishing && !activity.isDestroyed) {
              result.set(choices.indices.filter { choices[it].isChecked }.map { it.toUInt() })
            }
          }
          .setOnDismissListener { done.countDown() }
          .create()
        panel.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.set(panel)
        panel.show()
        val next = panel.getButton(AlertDialog.BUTTON_POSITIVE)
        next.isEnabled = false
        choices.forEach { box ->
          box.setOnCheckedChangeListener { _, _ ->
            val count = choices.count { it.isChecked }
            next.isEnabled = if (required > 0) count == required else count in 1..25
            next.text = "Continue ($count/${if (required > 0) required else 25})"
          }
        }
      } catch (_: Exception) { done.countDown() }
    }
    try {
      if (done.await(100, TimeUnit.SECONDS)) result.get() else emptyList()
    } finally {
      done.countDown()
      executor.execute { runCatching { dialog.get()?.dismiss() } }
    }
  }.getOrDefault(emptyList())

  // A metadata response has no token to recover. Keep only a short replay marker.
  override fun consume(topic: String, expiry: Long) = edit("passie-discovery-v1") { records ->
    if (account == null || records.has(topic) || expiry <= System.currentTimeMillis()/1000) return@edit false
    records.put(topic, JSONObject().put("expires", expiry))
    true
  }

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

  // Scope recovery to the authenticated provider account, even after a profile switch.
  var account: String? = null
  // Uncertain attempts survive a crash and block another grant until reconciled.
  private fun edit(name: String = "passie-grants-v1", change: (JSONObject) -> Boolean): Boolean = runCatching {
    val dir = current()?.noBackupFilesDir ?: return false
    val file = AtomicFile(File(dir, name))
    val records = if (file.baseFile.exists() || File(dir, "$name.bak").exists())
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

  private fun pending(item: JSONObject) =
    item.getString("owner") == account && item.getBoolean("pending")

  override fun reserve(topic: String, expiry: Long) = edit { records ->
    if (account == null || records.has(topic) ||
        records.keys().asSequence().any { pending(records.getJSONObject(it)) }) return@edit false
    records.put(topic, JSONObject().put("owner", account).put("expires", expiry)
      .put("handle", if (topic.startsWith("items-")) topic.removePrefix("items-") else "").put("pending", true))
    true
  }
  override fun created(topic: String, id: String) = edit { records ->
    val digest = MessageDigest.getInstance("SHA-256").digest(id.toByteArray())
    records.getJSONObject(topic).put("handle", digest.joinToString("") { "%02x".format(it) })
    true
  }
  override fun removed(topic: String) {
    complete(topic)
  }
  // Keep a replay tombstone even after deletion.
  fun complete(topic: String) = edit { records ->
    val item = records.getJSONObject(topic)
    if (!pending(item)) return@edit false
    item.put("pending", false)
    true
  }
  fun revoked(handle: String) = edit { records ->
    for (key in records.keys()) {
      val item = records.getJSONObject(key)
      if (pending(item) && item.getString("handle") == handle) item.put("pending", false)
    }
    true
  }
  fun unresolved(): List<Pending> {
    val result = mutableListOf<Pending>()
    check(edit { records ->
      for (topic in records.keys()) {
        val item = records.getJSONObject(topic)
        if (pending(item)) result.add(Pending(topic, item.getString("handle"), item.getLong("expires")))
      }
      true
    })
    return result
  }
}
