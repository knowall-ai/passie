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
  practice,
  review,
  type Profile,
  type Receipt,
  type Review,
} from "../approval";
import { AccountButton, ProfilePanel } from "../ProfilePanel";
import { HistoryFull } from "../accessLog";
import { AccessHistory } from "../AccessHistory";
import { connectedOrigin } from "../bridge";
import { LivePanel } from "../LivePanel";
import { Button, Code, Header, Heading, Icon, lime, Row, s } from "../ui";

const build =
  Constants.platform?.android?.versionCode ??
  Constants.platform?.ios?.buildNumber;

type Screen =
  | { kind: "home" | "profiles" | "live" | "demo" | "scan" | "forget" }
  | { kind: "review"; item: Review }
  | { kind: "receipt"; receipt: Receipt };

export default function Passie() {
  const [profile, setProfile] = useState<Profile>();
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const demo =
    screen.kind === "demo" ||
    (screen.kind === "review" &&
      ["practice", "request"].includes(screen.item.kind)) ||
    (screen.kind === "receipt" &&
      ["practice", "reply"].includes(screen.receipt.kind));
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
          ? "History full. Review outstanding grants in Proton Pass and record any revocations before trying again."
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
      try {
        const item = await review(await input, active.account);
        show({ kind: "review", item });
      } catch {
        show(
          { kind: "home" },
          active.desktopCode
            ? "Request unavailable. Check the profile, paired device and deadline. Ask for a fresh request if needed."
            : "Pair this profile first. Check the pairing link and selected profile.",
        );
      }
    });
  }

  function isApprovalLink(url: string) {
    return (
      url.startsWith("passie:vault/") ||
      url.startsWith("passie:pair/") ||
      url.startsWith("passie:request/")
    );
  }
  const handleLink = useEffectEvent((url: string) => {
    // Never switch a request in the middle of review or biometric confirmation.
    if (
      (screen.kind === "home" || screen.kind === "demo") &&
      isApprovalLink(url)
    )
      inspect(url);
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

  function returnToDemo() {
    show({ kind: demo ? "demo" : "home" });
  }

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
    if (screen.kind === "live") return <LivePanel id={account} close={close} />;
    if (screen.kind === "home")
      return (
        <>
          <AccountButton
            key={account}
            id={account}
            disabled={busy}
            open={() => {
              if (!locking.current) show({ kind: "profiles" });
            }}
          />
          <Heading
            title={desktopCode ? "Review access" : "Pair your workstation"}
          >
            {desktopCode
              ? "Scan or paste a signed request. You control actual tokens in Proton Pass."
              : "Run the pairing command in the Passie CLI, then scan the QR or paste the link. Pairing gives no vault access."}
          </Heading>
          {desktopCode ? (
            <Code title="Workstation fingerprint" value={desktopCode} />
          ) : (
            <Text selectable style={s.code}>
              node index.js pair --profile {account}
            </Text>
          )}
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
            <Button
              title="Forget workstation"
              variant="quiet"
              onPress={() => show({ kind: "forget" })}
            />
          )}
          <View style={s.card}>
            <Text style={s.bold}>Offline demo</Text>
            <Text style={s.body}>
              Practise approving fictional requests without connecting a vault.
            </Text>
            <Button title="Open demo" onPress={() => show({ kind: "demo" })} />
          </View>
        </>
      );
    if (screen.kind === "scan")
      return (
        <>
          <Heading title="Scan a QR code">
            Scan the pairing or request QR for {label}.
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
          <Button title="Cancel" onPress={returnToDemo} />
        </>
      );

    if (screen.kind === "forget")
      return (
        <>
          <Heading title="Forget workstation?">
            This removes the pairing and this phone’s {label} signing key. To
            reconnect, forget this profile on the workstation too, then pair
            again.
          </Heading>
          <Button
            title="Forget this device"
            onPress={() =>
              run(async () => {
                await forget(account);
                setProfile(await openProfile(account));
                returnToDemo();
              })
            }
          />
          <Button title="Cancel" variant="quiet" onPress={returnToDemo} />
        </>
      );

    if (screen.kind === "review") {
      const { item } = screen;
      if (item.kind === "vault") {
        const r = item.request;
        const decide = (decision: "approve" | "decline") =>
          run(async () => {
            const receipt = await confirm(item, account, decision);
            if (receipt) show({ kind: "receipt", receipt });
            else
              setNotice("Biometric confirmation cancelled. No decision sent.");
          }, "Check the account and deadline or ask for a fresh request.");
        return (
          <>
            <Heading title="Review vault request">
              Compare the code and scope with the request you expected. This
              signs your decision only.
            </Heading>
            <View style={s.card}>
              <Row title="Passie profile" value={account} />
              <Row title="Agent" value={r.agent} />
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
            <Text style={s.body}>
              You must create any token separately in Proton Pass. Never send a
              token in chat.
            </Text>
            <Button
              title="Approve request"
              variant="primary"
              disabled={expired}
              onPress={() => decide("approve")}
            />
            <Button
              title="Reject request"
              disabled={expired}
              onPress={() => decide("decline")}
            />
            <Button title="Close" variant="quiet" onPress={close} />
          </>
        );
      }
      const test = item.kind === "practice";
      const pair = item.kind === "pair";
      return (
        <>
          <Heading title={pair ? "Pair workstation?" : "Review request"}>
            {test
              ? "Practice on this phone with a fictional request. No biometrics or paired keys are used."
              : "Check the code directly on your workstation. Decline if any character differs."}
          </Heading>
          <View style={s.card}>
            <View style={s.row}>
              <Icon name="desktop" />
              <Text style={s.bold}>
                {pair ? "Agent workstation" : item.request.name}
              </Text>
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
              title={pair ? "Workstation fingerprint" : "Request code"}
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
                pair
                  ? "Codes match · Pair"
                  : test
                    ? "Approve practice request"
                    : "Approve demo read"
              }
              onPress={() =>
                run(async () => {
                  const receipt = await confirm(item, account);
                  if (!receipt) {
                    setNotice(
                      "Approval cancelled. Pairing and approval require strong biometrics on this device.",
                    );
                    return;
                  }
                  if (receipt.kind === "pair" && item.kind === "pair")
                    setProfile({ account, desktopCode: item.peer.code });
                  show({ kind: "receipt", receipt });
                }, "Unable to approve. Check the deadline or start a new request.")
              }
            />
            <Button
              title={expired ? "Close" : "Decline"}
              onPress={returnToDemo}
            />
            {!pair && !test && (
              <Text style={s.small}>
                Declining sends nothing. Cancel the pending demo in the CLI. To
                revoke real access open Proton Pass.
              </Text>
            )}
          </View>
        </>
      );
    }

    if (screen.kind === "receipt") {
      const { receipt } = screen;
      if (receipt.kind === "practice")
        return (
          <>
            <Heading title="Practice complete">
              The simulated workstation decrypted and verified your signed reply
              on this phone. No data left the app.
            </Heading>
            <Button title="Done" variant="primary" onPress={returnToDemo} />
          </>
        );
      const pair = receipt.kind === "pair";
      return (
        <>
          <Heading
            title={
              pair
                ? "Finish pairing"
                : receipt.kind === "decision"
                  ? receipt.approved
                    ? "Request approved"
                    : "Request rejected"
                  : "Reply ready"
            }
          >
            {pair
              ? "Paste the pairing response into the waiting terminal, then enter the phone fingerprint below."
              : receipt.kind === "decision"
                ? "Copy the signed receipt into the original chat before the deadline. It contains no token and grants no access. Open the request in Access history for the Proton Pass steps."
                : "Paste the encrypted reply into the original chat or workstation prompt before time runs out."}
          </Heading>
          <View style={s.card}>
            <Row title="Passie profile" value={label} />
            {pair ? (
              <Code title="Phone fingerprint" value={receipt.code} />
            ) : (
              <Row title="Reply within" value={clock} />
            )}
          </View>
          <View style={s.stack}>
            <Button
              variant="primary"
              disabled={expired}
              title={
                copied
                  ? "Copied"
                  : pair
                    ? "Copy pairing response"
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
            <Button title="Done" variant="quiet" onPress={returnToDemo} />
          </View>
        </>
      );
    }

    return (
      <>
        <Heading
          title={desktopCode ? "Ready for requests" : "Pair your workstation"}
        >
          {desktopCode
            ? "Scan a request or paste the link your agent sent you."
            : "Start pairing in the Passie CLI, then scan the code or paste the pairing link."}
        </Heading>
        <View style={s.card}>
          <View style={s.row}>
            <Icon name="desktop" />
            <Text style={s.bold}>
              {label} ·{" "}
              {desktopCode ? "Paired workstation" : "No device paired"}
            </Text>
          </View>
          {desktopCode ? (
            <Code title="Workstation fingerprint" value={desktopCode} />
          ) : (
            <Text style={s.small}>In the CLI folder, run</Text>
          )}
          {!desktopCode && (
            <Text selectable style={[s.code, { fontSize: 15 }]}>
              node index.js pair --profile {account}
            </Text>
          )}
        </View>
        <View style={s.stack}>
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
          <Button
            title="Try a practice request"
            icon="arrow"
            variant="quiet"
            onPress={() =>
              run(async () => show({ kind: "review", item: practice(account) }))
            }
          />
          <Button title="Back" onPress={close} />
          {desktopCode && (
            <Button
              title="Forget workstation"
              variant="quiet"
              onPress={() => show({ kind: "forget" })}
            />
          )}
        </View>
      </>
    );
  }

  return (
    <SafeAreaView style={s.page}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        ref={scroll}
        contentContainerStyle={s.content}
      >
        <Header
          badge={demo ? "DEMO" : screen.kind === "live" ? "LIVE" : undefined}
        />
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
            {demo
              ? "Offline demo · No real vault access"
              : "Never share keys or pairing QR codes."}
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
