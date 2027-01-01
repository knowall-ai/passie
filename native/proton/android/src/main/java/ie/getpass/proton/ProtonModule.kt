// SPDX-License-Identifier: GPL-3.0-or-later
package ie.getpass.proton

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import uniffi.pass_core.PhoneOwner

class ProtonModule : Module() {
  private val host = PhoneHost { appContext.currentActivity }
  private var active: String? = null
  private var owner: PhoneOwner? = null

  @Synchronized private fun perform(action: () -> String): String =
    try { action() } catch (_: Throwable) { """{"ok":false}""" }

  private fun requireOwner(profile: String): PhoneOwner {
    check(active == profile)
    return checkNotNull(owner)
  }

  private fun clear() {
    val previous = owner
    active = null
    owner = null
    previous?.use { it.disconnect() }
  }

  override fun definition() = ModuleDefinition {
    Name("PassieProton")
    AsyncFunction("connect") { profile: String ->
      perform {
        check(profile.matches(Regex("[a-z][a-z0-9-]{0,31}")) && owner == null)
        val next = PhoneOwner(profile, host)
        try {
          val response = next.connect()
          if (JSONObject(response).getBoolean("ok")) {
            active = profile
            owner = next
          }
          response
        } finally { if (owner == null) next.close() }
      }
    }
    AsyncFunction("inventory") { profile: String ->
      perform {
        JSONObject(requireOwner(profile).inventory()).put("uncertain", host.uncertain()).toString()
      }
    }
    AsyncFunction("approve") { profile: String, link: String, code: String ->
      perform { requireOwner(profile).approve(link, code) }
    }
    AsyncFunction("revoke") { profile: String, handle: String ->
      perform {
        val response = requireOwner(profile).revoke(handle)
        if (JSONObject(response).getBoolean("ok")) host.revoked(handle)
        response
      }
    }
    AsyncFunction("disconnect") {
      perform { clear(); """{"ok":true}""" }
    }
    OnDestroy { Thread { perform { clear(); "" } }.start() }
  }
}
