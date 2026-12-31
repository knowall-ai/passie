# Passie bridge for Proton Pass

Run one bridge per Proton account on a **separate, trusted computer**. A phone can grant and revoke viewer access to a single preconfigured vault for a pre-existing Proton agent. This is experimental. The test suite uses an isolated HTTPS server and a mock issuer. A live Proton account and phone have yet to be verified together.

The phone controls **the entire configured vault**. Put only the items needed for one task in it. A viewer can copy what they read. Removing access cannot recover copies. This bridge never issues, renews or transports a Proton token.

## Provisioning

1. Use a private, always-on Linux or macOS host, with Node 22.13 or newer and [Proton Pass CLI](https://developer.proton.me/pass-cli/guides/install). The commands were checked against 2.7.1. Install the bridge from a reviewed checkout. In this directory run `npm ci --ignore-scripts` and `npm test`. Tests need OpenSSL with `-addext` support. The QR renderer is covered by the [dependency notices](../THIRD_PARTY_NOTICES.md#qrcode).
2. Use separate OS users and separate private config directories for different accounts. Keep owner sessions, bridge files, terminal access and deployment privileges away from the agent host. Use the standard CLI profile and system keyring. Run `pass-cli login` as the issuer user in a private terminal. The bridge needs a usable owner session for both grant and revoke. It passes a limited environment to the CLI. It cannot answer login or unlock prompts.
3. Create a dedicated Proton vault. Verify its share ID via `pass-cli vault list --output json`. Choose a unique agent name. In an unrecorded owner terminal run `pass-cli agent create example-task --expiration 1h` without a vault option. This command **prints the secret once**. Deliver it separately through a trusted secret manager to the intended agent runtime. Never send it through chat, a QR, the app, shell arguments or the bridge. The runtime should inject `PROTON_PASS_PERSONAL_ACCESS_TOKEN` privately for agent login and supply `PROTON_PASS_AGENT_REASON` when required. See [Proton’s agent guide](https://developer.proton.me/pass-cli/reference/agent).
4. Use a fully qualified HTTPS hostname on a domain you control and a publicly trusted certificate with its full chain. Private DNS can resolve that name to a private LAN or VPN address. The bridge checks the DNS name and certificate dates. The phone checks the trust chain. IP origins, self-signed certificates and private CAs are unsupported. Bind the listener to one IPv4 address on loopback, a private subnet or a CGNAT overlay. Match the origin port to the listener and restrict inbound access to the phone with a firewall. Avoid public forwarding, reverse proxies, TLS interception and request logging.
5. Create a directory outside the checkout owned by the issuer user with mode 0700. Place `config.json` and the TLS private key under that user with mode 0600. Use a stable local filesystem. The config directory also contains the recovery journal. Use absolute paths and replace the fictional example below.

```json
{
  "agent": "example-task",
  "vault": "Example task",
  "shareId": "replace_with_verified_share_id",
  "durationSeconds": 300,
  "passCli": "/usr/local/bin/pass-cli",
  "bind": "192.168.1.42",
  "origin": "https://bridge.example.org:9443",
  "cert": "/private/passie/fullchain.pem",
  "key": "/private/passie/key.pem"
}
```

Verify both the share ID and the human-readable vault label. The label is local configuration. The CLI targets the share ID. Use one bridge, one config directory and one exclusive owner of that agent's grants. Never reuse the agent name or change owner sessions while the bridge runs.

## Connect and use

Run `node index.js /private/passie/config.json` in a private terminal large enough to display a QR without wrapping. Select the intended profile in Passie and scan the invitation. Compare the HTTPS origin on both screens before connecting. Compare the agent, vault and duration before granting access.

**The first phone to redeem the invitation gains control.** Keep the QR private. Do not record, forward, screenshot or paste it. The bridge accepts the invitation only once, within 60 seconds of startup. It returns a fresh control key over HTTPS and hides the QR. If pairing fails, the QR expires or the terminal unexpectedly reports a connection, stop the bridge immediately. Check the agent’s access in Proton before restarting. Anyone holding a copy of the control key can grant access until the process stops. Disconnecting the phone removes only the local copy.

Grant only when needed. Revoke immediately when the job ends. Use Ctrl+C for a graceful stop. Check `pass-cli agent monitor example-task` from the issuer and remove the dedicated agent with `pass-cli agent delete example-task` when done. Sign out on the agent host and end the issuer session when no longer required. Restarting generates a new bearer. Remove the stale connection in the app and pair again.

## Deadlines and recovery

- An authenticated status check can show the configured agent’s **token expiry**. The bridge runs [`pass-cli agent list --output json`](https://developer.proton.me/pass-cli/reference/agent#agent-list) on the trusted host. It reads the [CLI’s agent list](https://github.com/ProtonPass/pass-cli/blob/main/pass-cli/src/commands/agent/list.rs) and returns only the [`expire_time` timestamp](https://github.com/ProtonPass/pass-cli/blob/main/pass/src/personal_access_token/list.rs) for one exact name match. No agent IDs, tokens, other accounts or raw command output are sent to the phone. The lookup has a three-second timeout and a 64 KiB output limit. Concurrent reads share one lookup. Results, including unknown, are cached in memory for 30 seconds. Grants and revocations interrupt the lookup and use only the cache.
- An unknown expiry can mean a missing or ambiguous agent, unavailable session, timeout, incompatible output, or an ongoing access change. Check directly in Proton. This date does not establish current access, session validity or the scheduled vault revocation. The bridge never renews or deletes a token.
- The local grant timer starts before the grant command. It accepts 60–900 seconds. Repeated grants cannot extend an active window. The timer initiates a revoke. It cannot ensure an exact cutoff. Sleep, power loss, CLI lock, provider failure or network loss may leave access in place. Proton separately documents a minimum token lifetime of one hour and an agent session lifetime of two hours. Never rely on token expiry alone.
- The bridge remembers the pending agent name, share ID and deadline in `passie.sqlite` before requesting access. One process holds the journal lock. On restart with the same config, it attempts immediate revocation of pending access before serving. Preserve the journal and original target until resolved.
- **Idle** means the bridge has no pending grant. **Active** means the last grant command succeeded. **Uncertain** means a change is in progress or access could remain. While `revoking` is true, wait for that attempt to finish and refresh before requesting another. These are local observations. The bridge cannot verify provider state, detect outside changes or rule out a delayed provider operation. Refresh after any timeout.
- If grant fails, the bridge attempts immediate revocation. If revocation fails it blocks grants, retries every 30 seconds while running and tries on graceful shutdown. If status is uncertain, the host is unavailable, a QR was exposed or the wrong vault was configured, **intervene immediately** from a trusted owner session. Run `pass-cli agent access revoke example-task --share-id SHARE_ID` or delete the dedicated agent. Confirm the outcome in Proton, review access history and rotate exposed secrets. Do not assume a timeout or failed response means there was no grant.

### Recover from an unconfirmed grant or a stuck revoke

If the bridge cannot confirm a grant completed, a delayed grant could arrive after a successful revoke. The bridge retains the journal entry and blocks further grants across restarts. This includes a crash during a grant and any pending entry created by an older bridge without a confirmation marker.

A confirmed grant normally clears when revocation succeeds. If the agent was already removed or access was manually revoked, the CLI might repeatedly report an error. After a failed revoke, the bridge records that failure in the journal and allows the same local recovery procedure. A confirmed grant without a recorded revoke failure must first go through automatic recovery. Restart the bridge with the original config to trigger that attempt.

1. Stop the bridge. Check the original agent and vault directly in Proton from a trusted owner session. Delete the dedicated agent if it still exists. Verify its removal and review access history. If you cannot confirm removal, keep the bridge stopped and retain the journal.
2. Only after verification, run `node index.js /private/passie/config.json --confirm-revoked` on the trusted host using the original config. This command records your manual confirmation by clearing the local recovery marker and exits. It performs no provider action and cannot check your confirmation. The command requires exclusive access to the journal and the original agent and share ID. Never delete the journal to bypass these checks.
3. Provision a new agent with a different name and update the configuration before restarting. Remove the old phone connection and pair again.

## API

The camera-only pairing payload uses `passie:bridge/v1.` plus unpadded base64url JSON containing `origin` and a random 256-bit invitation named `token`. This encoding is readable. HTTPS protects each API call. Each request uses the appropriate key as a bearer in the Authorization header. Biometric confirmation is enforced by the phone app. The bridge authenticates possession of the key and cannot independently verify a biometric prompt.

| Method | Path | Action |
| --- | --- | --- |
| POST | `/v1/pair` | Redeem the single-use invitation with an empty body. Returns only a fresh 256-bit `token` for all other routes. |
| GET | `/v1/status` | Read local status, the current nonce and optional agent token expiry |
| POST | `/v1/grant` | Grant viewer access while idle |
| POST | `/v1/revoke` | Revoke an active or uncertain grant |

Grant and revoke accept only a JSON object with one `nonce` string from the latest status. Successful status, grant and revoke responses contain `agent`, `vault`, `role`, `durationSeconds`, `state`, `revoking` (boolean), `expiresAt` (scheduled revoke), `tokenExpiresAt` (agent token expiry) and `nonce`. Both timestamps use Unix seconds or null. A mutation rotates the nonce. Concurrent or stale mutations return 409. Any unsuccessful mutation warrants a fresh status check. No API accepts vault selection, agent names, provider credentials, commands or role changes.
