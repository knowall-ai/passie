import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  Text,
  View,
} from "react-native";
import {
  change,
  connectedOrigin,
  disconnect,
  refresh,
  scanBridge,
  StaleStatus,
} from "./bridge";
import { Button, Heading, Row, lime, s } from "./ui";

type Details = Awaited<ReturnType<typeof refresh>>;
type Scan = ReturnType<typeof scanBridge>;
const failure =
  "Access status unknown. Refresh or check Proton Pass immediately. If in doubt, delete the matching agent token in Proton.";

export function LivePanel({ id, close }: { id: string; close: () => void }) {
  const [origin, setOrigin] = useState<string>();
  const [details, setDetails] = useState<Details>();
  const [pending, setPending] = useState<Scan>();
  const [mode, setMode] = useState<"loading" | "ready" | "scan" | "remove">(
    "loading",
  );
  const [permission, request] = useCameraPermissions();
  const [warning, warn] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const scanning = useRef(false);
  const pollDelay = useRef(1000);

  async function run(task: () => Promise<void>, error = failure) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    warn("");
    try {
      await task();
    } catch (cause) {
      // A competing operation won the nonce. Re-read state, never retry a mutation.
      if (cause instanceof StaleStatus) {
        try {
          await reload();
          return;
        } catch {
          /* Report unknown status below. */
        }
      }
      setDetails(undefined);
      warn(error);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function reload() {
    const saved = await connectedOrigin(id);
    setOrigin(saved);
    setMode("ready");
    setDetails(saved ? await refresh(id) : undefined);
  }
  const sync = useEffectEvent(() => void run(reload));
  useEffect(() => {
    sync();
  }, [id]);
  useEffect(() => {
    if (!origin || mode !== "ready") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") sync();
    });
    return () => subscription.remove();
  }, [origin, mode]);
  useEffect(() => {
    if (!origin || mode !== "ready" || busy) return;
    const status = details?.status;
    if (status?.state === "idle") {
      pollDelay.current = 1000;
      return;
    }
    const remaining = (status?.expiresAt ?? 0) * 1000 - Date.now();
    let delay: number;
    if (status?.state === "active" && remaining > 0) {
      pollDelay.current = 1000;
      delay = Math.min(901000, remaining + 1000);
    } else {
      // Bridge revocation can take several seconds. Keep checking until
      // idle, with a capped backoff for uncertain or unreachable bridges.
      delay = pollDelay.current;
      pollDelay.current = Math.min(delay * 2, 30000);
    }
    const timer = setTimeout(() => {
      if (AppState.currentState !== "background") sync();
    }, delay);
    return () => clearTimeout(timer);
  }, [origin, mode, details, busy]);
  const status = details?.status;
  const grant = status?.state === "idle";
  const overdue =
    status?.expiresAt != null && status.expiresAt <= Date.now() / 1000;
  return (
    <>
      <Heading title="Proton Pass">Live access · {id}</Heading>
      {busy && <ActivityIndicator color={lime} />}
      {warning && (
        <Text accessibilityRole="alert" style={s.error}>
          {warning}
        </Text>
      )}
      {mode === "loading" && !busy && (
        <>
          <Button title="Retry" onPress={() => run(reload)} />
          <Button
            title="Disconnect bridge"
            variant="quiet"
            onPress={() => setMode("remove")}
          />
        </>
      )}
      {mode === "scan" && permission?.granted ? (
        <>
          <Text style={s.body}>
            Scan only the QR displayed by your own trusted bridge. Keep it
            private.
          </Text>
          <View style={s.scanner}>
            <CameraView
              style={{ flex: 1 }}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onMountError={() => {
                setMode("ready");
                warn("Camera unavailable.");
              }}
              onBarcodeScanned={({ data }) => {
                if (!scanning.current) return;
                scanning.current = false;
                setMode("ready");
                try {
                  setPending(scanBridge(data, id));
                } catch {
                  warn(
                    "Invalid bridge QR. Use an HTTPS domain with a publicly trusted certificate.",
                  );
                }
              }}
            />
          </View>
          <Button title="Cancel" onPress={() => setMode("ready")} />
        </>
      ) : pending ? (
        <>
          <View style={s.card}>
            <Text style={s.bold}>Trust this bridge?</Text>
            <Text style={s.body}>{pending.origin}</Text>
            <Text style={s.small}>
              Check the full address against your trusted device. Pairing stores
              a private control key on this phone. It grants no vault access by
              itself.
            </Text>
          </View>
          <Button
            disabled={busy}
            title="Confirm and connect"
            variant="primary"
            onPress={() =>
              run(async () => {
                const connected = await pending.connect();
                if (!connected) {
                  warn("Connection cancelled. Strong biometrics are required.");
                  return;
                }
                setOrigin(pending.origin);
                setPending(undefined);
                try {
                  setDetails(await refresh(id));
                } catch {
                  warn(
                    "Paired. Status unavailable. Retrying automatically. Check Proton Pass before assuming access has ended.",
                  );
                }
              }, "Pairing failed. Check the address, certificate and existing pairings. Restart the bridge for a new one-time QR code.")
            }
          />
          <Button
            disabled={busy}
            title="Cancel"
            onPress={() => {
              setPending(undefined);
              warn("");
            }}
          />
        </>
      ) : mode === "remove" ? (
        <>
          <Text style={s.error}>
            Disconnecting only removes the key on this phone. It cannot revoke
            agent access. Verify revocation in Proton Pass first. Restart your
            bridge to invalidate copies of its key.
          </Text>
          <Button
            disabled={busy}
            title="Disconnect this phone"
            onPress={() =>
              run(async () => {
                if (await disconnect(id)) close();
              })
            }
          />
          <Button
            disabled={busy}
            title="Cancel"
            onPress={() => setMode(origin ? "ready" : "loading")}
          />
        </>
      ) : mode === "ready" && !origin ? (
        <>
          <View style={s.card}>
            <Text style={s.bold}>Connect a trusted bridge</Text>
            <Text style={s.body}>
              On a separate trusted computer, sign in to the Proton Pass CLI.
              Configure the Passie bridge for one existing agent and one vault.
              Use a private DNS record for a domain you own with a publicly
              trusted HTTPS certificate.
            </Text>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Open bridge setup guide in your browser"
              onPress={() =>
                Linking.openURL(
                  "https://github.com/KnowAll-AI/passie/blob/5c90e656b7578fbd99724f873aa701bed159f803/bridge/README.md",
                ).catch(() =>
                  warn("Open the bridge guide in the Passie repository."),
                )
              }
            >
              <Text style={[s.bold, s.accent, { paddingVertical: 12 }]}>
                Bridge setup guide ↗
              </Text>
            </Pressable>
            <Text style={s.small}>
              Keep the bridge running for timed revocation. Never enter a
              password or paste a token into Passie.
            </Text>
          </View>
          <Button
            title="Scan bridge QR"
            variant="primary"
            icon="scan"
            disabled={busy}
            onPress={() =>
              run(async () => {
                if (permission?.granted || (await request()).granted) {
                  scanning.current = true;
                  setMode("scan");
                } else warn("Allow camera access in Settings to pair.");
              }, "Camera unavailable.")
            }
          />
        </>
      ) : origin ? (
        <>
          <View style={s.card}>
            <Text style={s.small}>{origin}</Text>
            {status && (
              <>
                <Row title="Agent" value={status.agent} />
                <Row
                  title="Proton token expiry"
                  value={
                    status.tokenExpiresAt
                      ? new Date(status.tokenExpiresAt * 1000).toLocaleString()
                      : "Unavailable"
                  }
                />
                <Row title="Vault" value={status.vault} />
                <Row title="Role" value="Viewer" />
                <Row
                  title="Bridge status"
                  value={
                    status.revoking
                      ? "Revoking"
                      : overdue
                        ? "Check revocation"
                        : status.state
                  }
                />
                {status.expiresAt && (
                  <Row
                    title="Scheduled vault revocation"
                    value={new Date(status.expiresAt * 1000).toLocaleString()}
                  />
                )}
                {grant && (
                  <Row
                    title="Duration"
                    value={status.durationSeconds + " seconds"}
                  />
                )}
              </>
            )}
            <Text style={s.small}>
              Revoking vault access leaves the agent token intact. Check all
              tokens and their access in Proton Pass.
            </Text>
          </View>
          {status && details && (
            <>
              {status.revoking ? (
                <Text style={s.body}>
                  Revocation in progress. Checking for confirmation…
                </Text>
              ) : status.state === "uncertain" || overdue ? (
                <Text style={s.error}>
                  Access may still be active. Delete the matching agent in
                  Proton Pass and verify removal before the host operator runs
                  --confirm-revoked.
                </Text>
              ) : (
                grant && (
                  <Text style={s.body}>
                    Granting lets this agent read the whole vault. The bridge
                    must stay online to revoke on time.
                  </Text>
                )
              )}
              <Button
                variant="primary"
                disabled={busy || status.revoking}
                title={
                  status.revoking
                    ? "Revoking access…"
                    : grant
                      ? "Grant viewer access"
                      : "Revoke access now"
                }
                onPress={() =>
                  run(async () => {
                    const result = await change(
                      details,
                      grant ? "grant" : "revoke",
                    );
                    if (result) setDetails(result);
                    else
                      warn(
                        "Cancelled. No change sent to the bridge. If biometrics are unavailable, delete the token in Proton Pass to end access.",
                      );
                  })
                }
              />
            </>
          )}
          <Button
            title="Refresh status"
            disabled={busy}
            onPress={() => run(reload)}
          />
          {!busy && (!status || grant) && (
            <Button
              title="Disconnect bridge"
              variant="quiet"
              onPress={() => setMode("remove")}
            />
          )}
        </>
      ) : null}
      {mode !== "scan" && !pending && (
        <>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Open Proton Pass in your browser"
            disabled={busy}
            onPress={() =>
              Linking.openURL("https://pass.proton.me/").catch(() =>
                warn("Open pass.proton.me in your browser."),
              )
            }
          >
            <Text
              style={[s.bold, s.accent, { textAlign: "center", padding: 12 }]}
            >
              Open Proton Pass ↗
            </Text>
          </Pressable>
          <Button
            disabled={busy}
            title="Back"
            variant="quiet"
            onPress={close}
          />
        </>
      )}
    </>
  );
}
