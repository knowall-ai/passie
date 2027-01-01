# One-job Proton access

Experimental. Use synthetic credentials and an isolated provider double during development. The supported production path still requires review and testing on hardware. The latest published mobile builds cannot open grant requests.

## How it works

A new CLI entry point and phone screen transfer an already-issued agent token to a waiting job. The workstation needs the Proton Pass CLI and the intended agent share ID. It never needs a Proton owner login. Both devices need HTTPS access to ntfy.sh. The phone opens [Proton Pass](https://pass.proton.me/) in the browser for separate issuance and deletion. Passie does not automate the Proton login.

1. Select the right local Passie profile. Keep personal details out of the agent label, profile, purpose and vault name, which are readable in the QR.
2. On a trusted Linux or macOS terminal with Node 22, install the CLI with `npm ci` in `cli/`. Set `PASSIE_PASS_CLI` to the absolute path of a trusted pass-cli binary. Configure `PASSIE_EXPECTED_SHARE_ID` independently of the request. Use a dedicated vault containing only the items required. The example below illustrates the command shape for an isolated test environment.
3. Run `node grant.js studio "Build helper" Sample "Check test data" /absolute/path/to/approved-job`. The job must be a trusted local executable that accepts no arguments. It invokes the pinned binary via `"$PASSIE_PASS_CLI"` with the temporary session, and its standard streams are disconnected. Verify the job on the trusted host before approving.
4. Scan the QR or open the `passie:grant/v1.` link in Passie. Enter the private 22-character code from the original terminal. Keep it out of chat, screenshots, agent logs and forwarded links. If the terminal is untrusted or captured by an agent, cancel. A remote user needs a separate trusted view of the terminal.
5. Verify the account, purpose and every item in the requested vault. In Proton Pass on the phone, choose **Settings → Access tokens** and create a fresh AI agent token for exactly that vault, Viewer, one hour. Verify the actual rights and expiration there. Only the token goes in the masked field. Never use a password or recovery material. Clear the clipboard and disable clipboard syncing. Use **Approve and send token** and confirm with biometrics, or **Reject**. The response deadline is five minutes.
6. Check the job result at the workstation. A relay acknowledgement does not establish receipt or access. A refusal never starts a job. Remove the agent token in Proton immediately after the job, rejection, timeout, cancellation or any error. Confirm deletion and check the agent activity in Proton. Passie history reflects local reports.

## Trust and recovery

The original receipt-only transport derives its keys from a public request and must never carry a credential. The grant request signs a fresh NaCl box public key, scope, deadline and commitment to a separate random 128-bit challenge bound to the requester key. The phone verifies the terminal code and includes it inside the encrypted approval. A forwarded link alone cannot open the response or produce an accepted token delivery. A relay observer can see timing, addresses, size and topic. Denial requires the private code too. Anyone with a link may disrupt the relay. Neither a challenge nor a self-signature establishes who owns a device.

The receiver keeps its key in process memory. It accepts one result, verifies access with an isolated pass-cli session, checks for one listed vault with the configured share ID and exact requested name, requires an explicit Viewer role and confirms listing access. An unexpected provider schema fails closed. The job is selected locally. No command comes from the relay. The receiver attempts logout and removes the temporary directory on ordinary exit, cancellation or failure. An OS crash or forced termination can interrupt cleanup. A session worker handles loss of the parent, but a descendant that creates a new session can escape process group cleanup. A compromised workstation can copy credentials and data, and a compromised phone can expose token entry. JavaScript cannot guarantee memory erasure.

The requested duration and Viewer permission are operator checks. The current protocol cannot independently enforce the provider expiry, enumerate all item-level grants or revoke a token. Session cleanup cannot recall a copied credential. If access is uncertain, delete the token in Proton, review the audit log and rotate affected credentials.

## Checks

Run `npm ci && npm test` in `cli/` and `npm ci && npm run check` in `app/`. The suites generate disposable keys and fictional inputs. See [Proton’s access token guide](https://proton.me/support/pass-access-tokens) and [CLI configuration](https://protonpass.github.io/pass-cli/get-started/configuration/).
