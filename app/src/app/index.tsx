import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { type ComponentRef, useEffect, useEffectEvent, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  confirm,
  forget,
  labels,
  openProfile,
  practice,
  review,
  type Profile,
  type Receipt,
  type Review,
} from "../approval";
import { Button, Code, Header, Heading, Icon, lime, Row, s } from "../ui";

type Screen =
  | { kind: "home" | "scan" | "forget" }
  | { kind: "review"; item: Review }
  | { kind: "receipt"; receipt: Receipt };

export default function Passie() {
  const [profile, setProfile] = useState<Profile>();
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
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
    } catch {
      setNotice(reason);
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
            ? "Request unavailable. Check the account, paired device and deadline. Ask for a fresh request if needed."
            : "Pair this account first. Check the pairing link and selected account.",
        );
      }
    });
  }

  const handleLink = useEffectEvent((url: string) => {
    // Never switch a request in the middle of review or biometric confirmation.
    if (screen.kind === "home" && url.startsWith("passie:")) inspect(url);
  });

  useEffect(() => {
    let alive = true;
    const subscription = Linking.addEventListener("url", ({ url }) => handleLink(url));
    Promise.all([openProfile(), Linking.getInitialURL()])
      .then(([active, url]) => {
        if (!alive) return;
        setProfile(active);
        if (url?.startsWith("passie:")) inspect(url, active);
      })
      .catch(() => {
        if (alive) setNotice("Unlock your device and reopen Passie to load your demo account.");
      });
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  const deadline =
    screen.kind === "review" && screen.item.kind !== "pair"
      ? screen.item.request.expiresAt
      : screen.kind === "receipt" && screen.receipt.kind === "reply"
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

  function home() {
    show({ kind: "home" });
  }

  function render({ account, desktopCode }: Profile) {
    const label = labels[account];
    if (screen.kind === "scan")
      return (
        <>
          <Heading title="Scan a QR code">
            Point the camera at the {label} demo QR on your workstation.
          </Heading>
          {permission?.granted && (
            <View style={s.scanner}>
              <CameraView
                style={{ flex: 1 }}
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={busy ? undefined : ({ data }) => inspect(data)}
                onMountError={() =>
                  show({ kind: "home" }, "Camera unavailable. Paste a Passie link instead.")
                }
              />
            </View>
          )}
          <Button title="Cancel" onPress={home} />
        </>
      );

    if (screen.kind === "forget")
      return (
        <>
          <Heading title="Forget workstation?">
            This removes the pairing and this phone’s {label} demo key. To reconnect, forget this
            account on the workstation too, then pair again.
          </Heading>
          <Button
            title="Forget this device"
            onPress={() =>
              run(async () => {
                await forget(account);
                setProfile(await openProfile(account));
                home();
              })
            }
          />
          <Button title="Cancel" variant="quiet" onPress={home} />
        </>
      );

    if (screen.kind === "review") {
      const { item } = screen;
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
              <Text style={s.bold}>{pair ? item.peer.name : item.request.name}</Text>
            </View>
            <Row title="Demo account" value={label} />
            {!pair && (
              <>
                <Row title="Vault" value="Example" />
                <Row title="Item" value="Signer" />
                <Row title="Permission" value="Read only" />
                <Row title="Simulated access" value="1 hour" />
                <Row title="Reply within" value={clock} />
              </>
            )}
            <Code
              title={pair ? "Workstation fingerprint" : "Request code"}
              value={pair ? item.peer.code : item.request.code}
            />
          </View>
          <View style={s.stack}>
            {expired && <Text style={s.error}>The reply window closed. Start a new request.</Text>}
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
            <Button title={expired ? "Close" : "Decline"} onPress={home} />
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
              The simulated workstation decrypted and verified your signed reply on this phone. No
              data left the app.
            </Heading>
            <Button title="Done" variant="primary" onPress={home} />
          </>
        );
      const pair = receipt.kind === "pair";
      return (
        <>
          <Heading title={pair ? "Finish pairing" : "Reply ready"}>
            {pair
              ? "Paste the pairing response into the waiting terminal, then enter the phone fingerprint below."
              : "Paste the encrypted reply into the original chat or workstation prompt before time runs out."}
          </Heading>
          <View style={s.card}>
            <Row title="Demo account" value={label} />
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
              title={copied ? "Copied" : pair ? "Copy pairing response" : "Copy encrypted reply"}
              icon={copied ? "check" : "paste"}
              onPress={() =>
                run(async () => {
                  if (receipt.kind === "reply" && receipt.expiresAt <= Date.now() / 1000)
                    throw Error();
                  if (!(await Clipboard.setStringAsync(receipt.text))) throw Error();
                  setCopied(true);
                }, "Unable to copy. Check the deadline and clipboard permissions.")
              }
            />
            <Button title="Done" variant="quiet" onPress={home} />
          </View>
        </>
      );
    }

    return (
      <>
        <View style={s.tabs}>
          {(["personal", "knowall"] as const).map((choice) => (
            <Pressable
              key={choice}
              accessibilityRole="tab"
              accessibilityState={{ selected: choice === account }}
              style={[s.tab, account === choice && s.active]}
              onPress={() => run(async () => setProfile(await openProfile(choice)))}
            >
              <Text style={[s.bold, account === choice && s.accent]}>{labels[choice]}</Text>
            </Pressable>
          ))}
        </View>
        <Heading title={desktopCode ? "Ready for requests" : "Pair your workstation"}>
          {desktopCode
            ? "Scan a request or paste the link your agent sent you."
            : "Start pairing in the Passie CLI, then scan the code or paste the pairing link."}
        </Heading>
        <View style={s.card}>
          <View style={s.row}>
            <Icon name="desktop" />
            <Text style={s.bold}>
              {label} · {desktopCode ? "Demo workstation" : "No device paired"}
            </Text>
          </View>
          {desktopCode ? (
            <Code title="Workstation fingerprint" value={desktopCode} />
          ) : (
            <Text style={s.small}>In the CLI folder, run</Text>
          )}
          {!desktopCode && (
            <Text selectable style={[s.code, { fontSize: 15 }]}>
              node index.js pair --account {account}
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
                const granted = permission?.granted || (await requestCamera()).granted;
                if (granted) show({ kind: "scan" });
                else setNotice("Enable camera access in device settings or paste a link instead.");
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
            onPress={() => run(async () => show({ kind: "review", item: practice(account) }))}
          />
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
      <ScrollView ref={scroll} contentContainerStyle={s.content}>
        <Header />
        {notice && (
          <Text accessibilityRole="alert" style={s.error}>
            {notice}
          </Text>
        )}
        {busy && <ActivityIndicator color={lime} />}
        <View style={{ gap: 22 }} pointerEvents={busy ? "none" : "auto"}>
          {profile && render(profile)}
        </View>
        <Text style={[s.small, { marginTop: "auto", textAlign: "center" }]}>
          Offline demo · No real vault access
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
