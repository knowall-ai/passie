# Choose logins on the phone

This Android research path uses the [pinned Proton Pass CLI library](../native/proton/README.md) as a phone client. It has no integration with the installed Proton Pass app. Keep this out of normal releases. Use synthetic fixtures only.

![Two simulated component states before and after sign-in](images/phone-search.png)

## What the user sees

1. A job asks for a fixed number of logins. It gives generic title keywords and a purpose. It does not need vault names. Scan the QR in Passie or open the same private `passie:items/v1` link.
2. Check the profile, requested count, expiry and purpose. These are unverified until the native client matches the request to a Proton agent.
3. Sign in on the phone and tap **Verify agent and search**. Choose which existing vaults to search. Passie fetches and opens items locally on the phone. It matches active login titles containing any search term, ignoring ASCII case. Only matching rows are offered. No separate index vault is required.
4. Check the Proton account, agent name, ID fingerprint and absolute expiry. Select exactly the requested number or cancel. Nothing starts selected. Check the biometric prompt. **Viewer can read the full content** of those logins, including passwords, sensitive notes and codes. Reject requests you cannot recognise.
5. The phone requests individual Viewer grants through Proton. It checks the actual grant list. A separate job watches Proton for new shares. No selected list, receipt or token goes back through chat, ntfy or a Passie server. Rejection closes the screen locally. The job times out and cannot distinguish rejection from a connection failure.
6. Check the agent inventory and revoke the dedicated agent after the job. Quitting, logging out and closing Passie do not revoke it. Confirm deletion with Proton.

## Prerequisites and limits

This design **needs a dedicated Proton agent provisioned in advance**, with no shares, a known exact expiry within an hour and a token already available securely to its one job. There is no automated bootstrap. Never provision owner access on the job machine. A permanent or shared token is unsuitable. The [Proton agent reference](https://developer.proton.me/pass-cli/reference/agent) documents individual item access and expiry at agent creation. This flow adds no independent grant timer. Do not renew or reuse the agent.

The lab requester in `cli/request-items.js` reads the agent token from `PROTON_PASS_PERSONAL_ACCESS_TOKEN`, the Unix expiry in seconds from `PASSIE_AGENT_EXPIRES_AT` and the absolute path of a trusted CLI from `PASSIE_PASS_CLI`. Use the mock tests for development. The argument format is illustrated below.

```text
node request-items.js studio 2 "Check deployment" Build Server
```

Use one to five generic terms of 3–32 characters and a purpose of 1–80 characters. Each starts with an ASCII letter or digit and may contain only ASCII letters, digits, spaces and hyphens, with no trailing spaces. Enter the count (1–25) and expiry as decimal digits. Avoid personal details. The QR and process arguments reveal the profile alias, purpose, count and terms. The link also shows the deadline and expiry. Use only private displays. Keep the link out of logs, issues and chats. The QR contains a fresh nonce and a message authentication code derived with HKDF-SHA256 and HMAC-SHA256 from the agent key. This binds the request to someone holding that key. It cannot prove the requester is trustworthy or that the job is running on a particular machine.

The CLI authenticates in a temporary session, checks an empty baseline, displays the request and polls at five-second intervals for at most four minutes. It requires two consecutive identical complete share sets. It logs out and removes its temporary session. It prints only a count on success. The original agent credential remains sensitive and can independently access the shares. No automatic password use or command execution occurs. Proton's CLI opens shared items internally to obtain titles. Treat all authorised content as accessible to the workstation. The observer sees share IDs, types and roles. It cannot verify the selected IDs or the phone's final confirmation. Never take a matching count as proof of consent to another action.

The phone refuses ambiguous choices, more than 500 matches, missing items, reused agent reservations and nonempty starting access. Grants are sequential. A partial grant can be read before rollback. After a failed attempt Passie tries to delete the dedicated agent and keeps an unresolved recovery record if deletion is uncertain. The owner may need to revoke manually. Rejection does not invalidate the QR on another phone. Each attempt still needs explicit confirmation.

## Validation

Run `npm test` in cli, `npm run check` in app and the [offline native harness](../native/proton/README.md). The fixtures test request interoperability, exact readback, simulated selection states and observer failures separately. Device login, empty-agent provisioning, changes appearing in a running agent session, actual grant lifetime and interruption recovery still need an isolated provider trial. No live credentials are used in CI.
