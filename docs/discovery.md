# One-time metadata discovery

This Android research feature lets a job find candidate logins before asking for credential access. It requires the [separate lab build](../native/proton/README.md). Use synthetic data only. Provider sign-in on a real device is unverified.

## What the job receives

| Request | Fields returned for selected results |
| --- | --- |
| `vaults` | Vault name |
| `labels` | Vault name and item title |
| `usernames` | Vault name, item title and standard login username when present |

The reply contains a snapshot. It cannot open a vault, repeat a query or read an item. The recipient can retain the returned names. Keep sensitive values out of request terms, titles and usernames. Usernames can themselves be email addresses. Passie does not substitute a separate email field for a missing username.

## Request

From a private interactive terminal in `cli/`, run one of these synthetic examples. The caller needs neither a vault name nor a share ID for discovery.

```sh
node discover.js studio Helper vaults "Find the project vault"
node discover.js studio Helper labels "Identify deployment accounts" Build Server
node discover.js studio Helper usernames "Check the selected usernames" Build Server
```

The profile ID is a local Passie profile. Each command starts a separate five-minute request. Up to five optional ASCII phrases match any part of a vault name in vault mode, or an item title in either item mode. Matching ignores ASCII case. Omitting terms lets the phone user choose from all eligible results. The signed link contains readable request metadata. Never include account secrets or private identifying details in it.

1. The CLI creates a fresh recipient key and starts listening on an opaque ntfy.sh topic before displaying the link and QR. The private key stays with the waiting process.
2. The phone scans the QR or opens the same link. Verify the requester independently and enter the separate code from the trusted terminal. Keep the terminal and code out of chat and logs. Rejecting a request requires no Proton login.
3. Choose which vaults to search on the phone. For item searches the native picker then shows exactly which fields each row would disclose. Nothing starts selected. Review each field before selecting rows. Confirm with biometrics.
4. The native code encrypts the selected rows to the one-time recipient. The phone posts only the encrypted reply. The CLI checks the job binding, deadline, field set and size, consumes the reply once and prints a JSON object to standard output. Treat every string as untrusted data. Do not execute it or treat it as instruction text.

Example output from a label search

```json
{"type":"passie.discovery","rows":[{"vault":"Sample","label":"Build"},{"vault":"Sample","label":"Server"}]}
```

A rejection returns status 2 with no listing. Failure or timeout returns status 1. Cancelling a selection sends nothing. Each provider lookup has a 30-second timeout and also stops at the request deadline. A timeout releases the owner session lock without sharing results. Only eligible, displayable entries appear. More than 500 candidates in either picker or duplicate vault names in the candidate list abort the request. Each picker allows up to 25 selections. The CLI checks the search terms against returned vault names in vault mode and against titles in the other modes. It follows the native picker’s ASCII case rules. Each field must fit in 180 UTF-8 bytes and the whole JSON reply in 2,000 UTF-8 bytes. Narrow the query or select fewer rows if necessary. A missing entry never proves a credential is absent.

## Privacy

The phone holds a privileged owner session. Proton's library decrypts items locally for an item search. Only the allowlisted fields reach the chooser. Passwords, separate email fields, notes, URLs, one-time codes, keys, custom fields and provider identifiers have no output fields. Native approval stores the request digest and expiry in a separate replay journal. Expired entries are pruned on the next discovery write. No discovery listing is added to Passie history. The transport can observe network identifiers, topic, timing and size. Successful posting cannot guarantee delivery. The independent terminal code binds the session, without establishing the identity of a particular phone.

Any later credential access needs a separate approval. The existing experimental Viewer flow grants access to **every item** in one vault and requires an independently verified share ID. A discovery response neither supplies that ID nor authorises such a grant.

![Simulated request screens](images/discovery-lab.png)
