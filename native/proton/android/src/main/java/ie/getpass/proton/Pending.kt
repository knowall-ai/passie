// SPDX-License-Identifier: GPL-3.0-or-later
package ie.getpass.proton

internal data class AgentRef(val handle: String, val label: String, val expires: Long?)

internal data class Pending(val topic: String, val handle: String, val expires: Long) {
  // Only reconcile against a complete owner inventory. An interrupted create may
  // have no ID yet. Never delete by label alone. Revocation still needs biometrics.
  fun reconcile(agents: List<AgentRef>, now: Long, revoke: (String) -> Boolean): Boolean {
    val matches = agents.filter {
      if (handle.isNotEmpty()) it.handle == handle
      else it.label == "Passie-" + topic.take(20) && it.expires == expires
    }
    // Allow a minute for a timed-out create to become visible.
    if (matches.isEmpty()) return now >= expires - 3600 + 60
    return matches.size == 1 && revoke(matches.single().handle)
  }
}
