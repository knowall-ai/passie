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
    host.account = null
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
          val response = JSONObject(next.connect())
          if (response.getBoolean("ok")) {
            host.account = response.getString("owner")
            response.remove("owner")
            active = profile
            owner = next
          }
          response.toString()
        } finally { if (owner == null) next.close() }
      }
    }
    AsyncFunction("inventory") { profile: String ->
      perform {
        val client = requireOwner(profile)
        val list = JSONObject(client.inventory()).getJSONArray("agents")
        val agents = (0 until list.length()).map {
          val row = list.getJSONObject(it)
          AgentRef(row.getString("handle"), row.getString("label"),
            if (row.isNull("expires")) null else row.getLong("expires"))
        }
        val removed = mutableSetOf<String>()
        for (pending in host.unresolved()) {
          val cleared = pending.reconcile(agents, System.currentTimeMillis() / 1000) { handle ->
            val ok = JSONObject(client.revoke(handle)).getBoolean("ok")
            if (ok) removed.add(handle)
            ok
          }
          if (cleared) check(host.complete(pending.topic))
        }
        for (index in list.length() - 1 downTo 0) {
          if (list.getJSONObject(index).getString("handle") in removed) list.remove(index)
        }
        JSONObject().put("ok", true).put("agents", list)
          .put("uncertain", host.unresolved().isNotEmpty()).toString()
      }
    }
    AsyncFunction("items") { profile: String, link: String ->
      perform { requireOwner(profile).items(link) }
    }
    AsyncFunction("discover") { profile: String, link: String, code: String ->
      perform { requireOwner(profile).discover(link, code) }
    }
    AsyncFunction("approve") { profile: String, link: String, code: String ->
      perform { requireOwner(profile).approve(link, code) }
    }
    AsyncFunction("finish") { profile: String, topic: String, delivered: Boolean ->
      perform {
        val client = requireOwner(profile)
        val pending = host.unresolved().single { it.topic == topic && it.handle.isNotEmpty() }
        if (!delivered) check(JSONObject(client.revoke(pending.handle)).getBoolean("ok"))
        check(host.complete(topic))
        """{"ok":true}"""
      }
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
