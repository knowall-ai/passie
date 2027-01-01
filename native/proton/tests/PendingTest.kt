// SPDX-License-Identifier: GPL-3.0-or-later
package ie.getpass.proton

// Run with the Kotlin compiler on the two files listed in README.md.
fun main() {
  val token = AgentRef("known", "Passie-request", 4000)
  val pending = Pending("request", "known", 4000)
  val unknown = pending.copy(handle = "")
  val unexpected: (String) -> Boolean = { error("wrong deletion target") }
  check(!unknown.reconcile(emptyList(), 450, unexpected))
  check(unknown.reconcile(emptyList(), 461, unexpected))
  check(!unknown.reconcile(listOf(token, token), 461, unexpected))
  check(!unknown.reconcile(listOf(token.copy(expires = 4100)), 461, unexpected))
  check(!unknown.reconcile(listOf(token.copy(expires = null)), 461, unexpected))
  check(!unknown.reconcile(listOf(token, token.copy(expires = 4100)), 461, unexpected))
  check(!unknown.reconcile(listOf(token), 461) { false })
  check(unknown.reconcile(listOf(token), 461) { it == "known" })
  check(!pending.reconcile(listOf(token), 461) { false })
  check(pending.reconcile(listOf(token.copy(label = "changed")), 461) { it == "known" })
  check(pending.reconcile(listOf(token.copy(handle = "other")), 461, unexpected))
  println("Recovery checks passed")
}
