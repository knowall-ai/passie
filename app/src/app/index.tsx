import { CameraView, useCameraPermissions } from "expo-camera";
import Constants from "expo-constants";
import { expo } from "../../app.json";
import * as Clipboard from "expo-clipboard";
import {
  type ComponentRef,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Linking,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  confirm,
  forget,
  openProfile,
  review,
  type Profile,
  type Receipt,
  type Review,
} from "../approval";
import { AccountButton, ProfilePanel } from "../ProfilePanel";
import { returnDecision } from "../returnDecision";
import { HistoryFull } from "../accessLog";
import { AccessHistory } from "../AccessHistory";
import { connectedOrigin } from "../bridge";
import { ProtonPanel } from "../ProtonPanel";
import { proton, signOut, type Owner } from "../proton";
import { ItemPanel, inspectItems } from "../ItemPanel";
import { DiscoveryPanel } from "../DiscoveryPanel";
import { inspectDiscovery, type DiscoveryRequest } from "@passie/protocol";
import { GrantPanel } from "../GrantPanel";
import { inspectGrant, type GrantRequest } from "@passie/protocol";
import { LivePanel } from "../LivePanel";
import { Button, Code, Header, Heading, Icon, lime, Row, s } from "../ui";

const build =
  Constants.platform?.android?.versionCode ??
  Constants.platform?.ios?.buildNumber;

const grantUnavailable =
  "Token transfer is unavailable in release builds. Ask for a receipt-only approval request.";

type Screen =
  | { kind: "home" | "profiles" | "live" | "scan" | "forget" }
  | { kind: "items"; link: string; request: ReturnType<typeof inspectItems> }
  | { kind: "discover"; link: string; request: DiscoveryRequest }
  | { kind: "grant"; link: string; request: GrantRequest }
  | { kind: "review"; item: Review }
  | {
      kind: "receipt";
      receipt: Receipt;
      delivery?: "sending" | "sent" | "failed";
    };

export default function Passie() {
  const [owner, setOwner] = useState<Owner>();
  const [profile, setProfile] = useState<Profile>();
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [legacy, setLegacy] = useState<string>();
  useEffect(() => {
    let alive = true;
    if (profile && screen.kind === "home")
      connectedOrigin(profile.account)
        .then((origin) => {
          if (alive) setLegacy(origin ? profile.account : undefined);
        })
        .catch(() => {
          if (alive) setLegacy(profile.account);
        });
    return () => {
      alive = false;
    };
  }, [profile, screen.kind]);
  const [permission, requestCamera] = useCameraPermissions();
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const locking = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  function show(next: Screen, message = "") {
    setNotice(message);
    setCopied(false);
    setScreen(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  async function run(
    action: () => Promise<void>,
    reason = "Unable to complete this step. Try again.",
  ) {
    if (locking.current) return;
    locking.current = true;
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (error) {
      setNotice(
        error instanceof HistoryFull
          ? "History full. Wait for pending replies to expire or record a revocation after checking Proton Pass."
          : reason,
      );
    } finally {
      locking.current = false;
      setBusy(false);
    }
  }

  function inspect(input: string | Promise<string>, active = profile) {
    if (!active) return;
    void run(async () => {
      const link = (await input).trim();
      try {
        if (link.startsWith("passie:items/")) {
          if (!proton) {
            show(
              { kind: "home" },
              "Item grants require the Android research build.",
            );
            return;
          }
          show({
            kind: "items",
            link,
            request: inspectItems(link, active.account),
          });
          return;
        }
        if (link.startsWith("passie:discover/")) {
          if (!proton) {
            show(
              { kind: "home" },
              "Metadata discovery requires the Android research build.",
            );
            return;
          }
          show({
            kind: "discover",
            link,
            request: inspectDiscovery(link, active.account),
          });
          return;
        }
        if (link.startsWith("passie:grant/")) {
          if (!__DEV__) {
            show({ kind: "home" }, grantUnavailable);
            return;
          }
          show({
            kind: "grant",
            link,
            request: inspectGrant(link, active.account),
          });
          return;
        }
        const item = await review(link, active.account);
        show({ kind: "review", item });
      } catch {
        show(
          { kind: "home" },
          link.startsWith("passie:pair/") && active.desktopCode
            ? "This profile is already paired. Ask for a one-off request to keep your existing pairing."
            : "Request unavailable. Check the profile and deadline, or ask for a new one-off request.",
        );
      }
    });
  }

  function isApprovalLink(url: string) {
    return (
      url.startsWith("passie:items/") ||
      url.startsWith("passie:discover/") ||
      url.startsWith("passie:grant/") ||
      url.startsWith("passie:once/") ||
      url.startsWith("passie:vault/") ||
      url.startsWith("passie:pair/") ||
      url.startsWith("passie:request/")
    );
  }
  const handleLink = useEffectEvent((url: string) => {
    // Never switch a request in the middle of review or biometric confirmation.
    if (screen.kind === "home" && isApprovalLink(url)) inspect(url);
  });

  useEffect(() => {
    let alive = true;
    const subscription = Linking.addEventListener("url", ({ url }) =>
      handleLink(url),
    );
    Promise.all([openProfile(), Linking.getInitialURL()])
      .then(([active, url]) => {
        if (!alive) return;
        setProfile(active);
        if (url && isApprovalLink(url)) inspect(url, active);
      })
      .catch(() => {
        if (alive)
          setNotice(
            "Unlock your device and reopen Passie to load your profile.",
          );
      });
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  const deadline =
    screen.kind === "review" && screen.item.kind !== "pair"
      ? screen.item.request.expiresAt
      : screen.kind === "receipt" && "expiresAt" in screen.receipt
        ? screen.receipt.expiresAt
        : undefined;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  const seconds = deadline ? deadline - Math.floor(Date.now() / 1000) : 0;
  const expired = !!deadline && seconds <= 0;
  const clock = expired
    ? "Expired"
    : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

  function render({ account, desktopCode }: Profile) {
    const label = account;
    const close = () => show({ kind: "home" });
    if (screen.kind === "profiles")
      return (
        <ProfilePanel
          id={account}
          run={run}
          done={async () => {
            setProfile(await openProfile());
            close();
          }}
        />
      );
    if (screen.kind === "items")
      return (
        <ItemPanel
          key={screen.request.nonce}
          owner={owner}
          setOwner={setOwner}
          link={screen.link}
          request={screen.request}
          close={close}
        />
      );
    if (screen.kind === "discover")
      return (
        <DiscoveryPanel
          key={screen.request.topic}
          owner={owner}
          setOwner={setOwner}
          link={screen.link}
          request={screen.request}
          close={close}
        />
      );
    if (screen.kind === "grant" && !__DEV__)
      return <Text accessibilityRole="alert">{grantUnavailable}</Text>;
    if (screen.kind === "grant")
      return (
        <GrantPanel
          owner={owner}
          setOwner={setOwner}
          key={screen.request.id}
          account={account}
          link={screen.link}
          request={screen.request}
          close={close}
        />
      );
    if (screen.kind === "live") return <LivePanel id={account} close={close} />;
    if (screen.kind === "home")
      return (
        <>
          <AccountButton
            key={`account-${account}`}
            id={account}
            disabled={busy}
            open={() => {
              if (locking.current) return;
              if (owner) {
                void run(async () => {
                  await signOut();
                  setOwner(undefined);
                  show({ kind: "profiles" });
                }, "Could not disconnect Proton.");
              } else show({ kind: "profiles" });
            }}
          />
          {proton && (
            <ProtonPanel
              key={`proton-${account}`}
              profile={account}
              owner={owner}
              setOwner={setOwner}
              busy={busy}
              run={run}
            />
          )}
          <Heading title="Review access">
            Scan a QR code or paste a link. One-off requests need no pairing.
            Manage tokens in Proton Pass.
          </Heading>
          <Button
            title="Scan QR code"
            icon="scan"
            variant="primary"
            onPress={() =>
              run(async () => {
                const granted =
                  permission?.granted || (await requestCamera()).granted;
                if (granted) show({ kind: "scan" });
                else
                  setNotice(
                    "Enable camera access in device settings or paste a link instead.",
                  );
              })
            }
          />
          <Button
            title="Paste Passie link"
            icon="paste"
            onPress={() => inspect(Clipboard.getStringAsync())}
          />
          <AccessHistory id={account} />
          {legacy === account && (
            <Button
              title="Previous connection"
              onPress={() => show({ kind: "live" })}
            />
          )}
          {desktopCode && (
            <>
              <Code title="Trusted agent fingerprint" value={desktopCode} />
              <Button
                title="Forget agent"
                variant="quiet"
                onPress={() => show({ kind: "forget" })}
              />
            </>
          )}
        </>
      );
    if (screen.kind === "scan")
      return (
        <>
          <Heading title="Scan a QR code">
            Scan a connection or request QR code for {label}.
          </Heading>
          {permission?.granted && (
            <View style={s.scanner}>
              <CameraView
                style={{ flex: 1 }}
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={
                  busy ? undefined : ({ data }) => inspect(data)
                }
                onMountError={() =>
                  show(
                    { kind: "home" },
                    "Camera unavailable. Paste a Passie link instead.",
                  )
                }
              />
            </View>
          )}
          <Button title="Cancel" onPress={close} />
        </>
      );

    if (screen.kind === "forget")
      return (
        <>
          <Heading title="Forget agent?">
            This removes the trusted agent and this phone’s {label} signing key.
            To reconnect, remove this profile on the agent too, then request a
            new connection link.
          </Heading>
          <Button
            title="Forget this device"
            onPress={() =>
              run(async () => {
                await forget(account);
                setProfile(await openProfile(account));
                close();
              })
            }
          />
          <Button title="Cancel" variant="quiet" onPress={close} />
        </>
      );

    if (screen.kind === "review") {
      const { item } = screen;
      if (item.kind === "vault" || item.kind === "once") {
        const once = item.kind === "once";
        const remote = once && item.request.remote;
        const r = item.request;
        const decide = (decision: "approve" | "decline") =>
          run(async () => {
            const receipt = await confirm(item, account, decision);
            if (!receipt) {
              setNotice("Biometric confirmation cancelled. No decision sent.");
              return;
            }
            if (!remote || receipt.kind !== "decision") {
              show({ kind: "receipt", receipt });
              return;
            }

            // Release the interaction lock so the manual fallback is available
            // immediately. A late relay response belongs only to this receipt.
            show({ kind: "receipt", receipt, delivery: "sending" });
            void returnDecision(item.link, receipt.text)
              .catch(() => false)
              .then((sent) =>
                setScreen((current) =>
                  current.kind === "receipt" && current.receipt === receipt
                    ? { ...current, delivery: sent ? "sent" : "failed" }
                    : current,
                ),
              );
          }, "Check the account and deadline or ask for a fresh request.");
        return (
          <>
            <Heading title={once ? "One-off request" : "Review vault request"}>
              {once
                ? "Compare the request code with the agent over a trusted channel. Reject unexpected requests."
                : "Compare the code and scope with the request you expected. This signs your decision only."}
            </Heading>
            <View style={s.card}>
              <Row title="Passie profile" value={account} />
              <Row
                title={once ? "Unverified agent" : "Agent"}
                value={r.agent}
              />
              <Row title="Purpose" value={r.purpose} />
              <Row title="Vault" value={r.vault} />
              <Row
                title="Permission"
                value="Viewer · all items in this vault"
              />
              <Row
                title="Requested duration"
                value={r.durationMinutes + " minutes"}
              />
              <Row title="Reply within" value={clock} />
              <Code title="Request code" value={r.code} />
            </View>
            {remote && (
              <View style={s.stack}>
                <Text style={s.bold}>Automatic reply via ntfy.sh</Text>
                <Text style={s.body}>
                  Passie sends your encrypted approval or rejection to ntfy.sh.
                  Anyone with this link can reply. No vault access is granted.
                </Text>
              </View>
            )}
            <Text style={s.body}>
              {remote
                ? "Create any token separately in Proton Pass."
                : "Passie signs your decision only. Create any token separately in Proton Pass."}
            </Text>
            <Button
              title={once ? "Approve once" : "Approve request"}
              variant="primary"
              disabled={expired}
              onPress={() => decide("approve")}
            />
            <Button
              title={once ? "Reject" : "Reject request"}
              disabled={expired}
              onPress={() => decide("decline")}
            />
            <Button title="Close" variant="quiet" onPress={close} />
          </>
        );
      }
      const pair = item.kind === "pair";
      return (
        <>
          <Heading title={pair ? "Trust this agent?" : "Review request"}>
            Compare this code with your agent over a trusted channel. Decline if
            any character differs.
            {!pair &&
              " This example uses fictional data and grants no vault access."}
          </Heading>
          <View style={s.card}>
            <View style={s.row}>
              <Icon name="desktop" />
              <Text style={s.bold}>{pair ? "New agent" : "Trusted agent"}</Text>
            </View>
            <Row title="Passie profile" value={label} />
            {!pair && (
              <>
                <Row title="Vault" value="Example" />
                <Row title="Item" value="Signer" />
                <Row title="Permission" value="Read once" />
                <Row title="Reply within" value={clock} />
              </>
            )}
            <Code
              title={pair ? "Agent fingerprint" : "Request code"}
              value={pair ? item.peer.code : item.request.code}
            />
          </View>
          <View style={s.stack}>
            {expired && (
              <Text style={s.error}>
                The reply window closed. Start a new request.
              </Text>
            )}
            <Button
              variant="primary"
              disabled={expired}
              title={
                pair ? "Codes match · Trust agent" : "Approve example read"
              }
              onPress={() =>
                run(async () => {
                  const receipt = await confirm(item, account);
                  if (!receipt) {
                    setNotice(
                      "Approval cancelled. Connections and approvals require strong biometrics on this device.",
                    );
                    return;
                  }
                  if (receipt.kind === "pair" && item.kind === "pair")
                    setProfile({ account, desktopCode: item.peer.code });
                  show({ kind: "receipt", receipt });
                }, "Unable to approve. Check the deadline or start a new request.")
              }
            />
            <Button title={expired ? "Close" : "Decline"} onPress={close} />
            {!pair && (
              <Text style={s.small}>
                Declining sends nothing. Cancel the pending request in the CLI.
              </Text>
            )}
          </View>
        </>
      );
    }

    if (screen.kind === "receipt") {
      const { receipt, delivery } = screen;
      const delivered = delivery === "sent";
      const pair = receipt.kind === "pair";
      const phoneCode = receipt.kind === "decision" && receipt.phoneCode;
      const instructions = {
        sending:
          "Sending encrypted decision. You can copy the signed receipt now. No vault access was granted.",
        sent: "Encrypted decision sent to ntfy.sh. Check with your agent to confirm receipt. No vault access was granted.",
        failed:
          "Automatic delivery was not confirmed. Copy the signed receipt to your agent before it expires. No vault access was granted.",
        manual:
          "Copy the signed receipt to your agent before it expires. It contains no token and grants no access.",
      }[delivery ?? "manual"];
      return (
        <>
          <Heading
            title={
              pair
                ? "Finish connecting"
                : receipt.kind === "decision"
                  ? receipt.approved
                    ? "Request approved"
                    : "Request rejected"
                  : "Reply ready"
            }
          >
            {pair
              ? "Return the connection response to your agent. Check the phone fingerprint below before confirming on the other device."
              : receipt.kind === "decision"
                ? expired && !delivered
                  ? "The reply deadline passed. Ask for a fresh request. No vault access was granted."
                  : instructions
                : "This example reply grants no access. Paste it into the original agent prompt before time runs out."}
          </Heading>
          <View style={s.card}>
            <Row title="Passie profile" value={label} />
            {pair ? (
              <Code title="Phone fingerprint" value={receipt.code} />
            ) : (
              <Row
                title={delivered ? "Receipt expires in" : "Reply within"}
                value={clock}
              />
            )}
            {phoneCode && (
              <>
                <Code title="One-time phone fingerprint" value={phoneCode} />
                {!expired && !delivered && (
                  <Text style={s.small}>
                    Confirm this fingerprint with the agent over a separate
                    trusted channel.
                  </Text>
                )}
              </>
            )}
          </View>
          <View style={s.stack}>
            <Button
              variant={delivered ? "secondary" : "primary"}
              disabled={expired}
              title={
                copied
                  ? "Copied"
                  : pair
                    ? "Copy connection response"
                    : receipt.kind === "decision"
                      ? "Copy signed receipt"
                      : "Copy encrypted reply"
              }
              icon={copied ? "check" : "paste"}
              onPress={() =>
                run(async () => {
                  if (
                    "expiresAt" in receipt &&
                    receipt.expiresAt <= Date.now() / 1000
                  )
                    throw Error();
                  if (!(await Clipboard.setStringAsync(receipt.text)))
                    throw Error();
                  setCopied(true);
                }, "Unable to copy. Check the deadline and clipboard permissions.")
              }
            />
            <Button
              title="Done"
              variant={delivered ? "primary" : "quiet"}
              onPress={close}
            />
          </View>
        </>
      );
    }

    return null;
  }

  return (
    <SafeAreaView style={s.page}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        ref={scroll}
        contentContainerStyle={s.content}
      >
        <Header badge={screen.kind === "live" ? "LIVE" : undefined} />
        {notice && (
          <Text accessibilityRole="alert" style={s.error}>
            {notice}
          </Text>
        )}
        {busy && <ActivityIndicator color={lime} />}
        <View style={{ gap: 22 }} pointerEvents={busy ? "none" : "auto"}>
          {profile && render(profile)}
        </View>
        <View style={{ marginTop: "auto", gap: 5 }}>
          <Text style={[s.small, { textAlign: "center" }]}>
            Never share passwords or access tokens in chat.
          </Text>
          <Text style={[s.small, { textAlign: "center", fontSize: 12 }]}>
            Passie v{expo.version}
            {build ? " · Build " + build : ""}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
