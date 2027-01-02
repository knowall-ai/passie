import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { authenticateAsync } from "expo-local-authentication";
import { getRandomValues } from "expo-crypto";
import {
  inspectDiscovery,
  matchesGrantCode,
  rejectDiscovery,
  type DiscoveryRequest,
} from "@passie/protocol";
import { ProtonPanel } from "./ProtonPanel";
import { discover, type Owner } from "./proton";
import { profiles } from "./profiles";
import { sendEnvelope } from "./returnDecision";
import { Button, Heading, Row, s } from "./ui";

const scope = {
  vaults: "Vault names only",
  labels: "Vault names and item labels",
  usernames: "Vault names, item labels and login usernames",
};

export function DiscoveryPanel({
  link,
  request,
  owner,
  setOwner,
  close,
}: {
  link: string;
  request: DiscoveryRequest;
  owner?: Owner;
  setOwner: (owner?: Owner) => void;
  close: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const [now, setNow] = useState(Date.now);
  const lock = useRef(false);
  const alive = useRef(true);
  const { account, mode, terms } = request;
  const remaining = Math.ceil((request.expiresAt * 1000 - now) / 1000);
  useEffect(() => {
    alive.current = true;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (remaining <= 0) setCode("");
  }, [remaining]);
  const matches = matchesGrantCode(request, code);

  async function run(task: () => Promise<void>, reason: string) {
    if (lock.current || done || remaining <= 0 || !matches) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await task();
    } catch {
      setNotice(reason);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function check() {
    if (
      !alive.current ||
      (await profiles()).active !== account ||
      inspectDiscovery(link, account).topic !== request.topic
    )
      throw Error();
  }
  function respond(approve: boolean) {
    void run(async () => {
      await check();
      let body: string;
      if (approve) {
        if (owner?.profile !== account) throw Error();
        body = await discover(account, link, code);
      } else {
        const result = await authenticateAsync({
          promptMessage: "Decline metadata request",
          disableDeviceFallback: true,
          fallbackLabel: "",
          biometricsSecurityLevel: "strong",
        });
        if (!result.success) throw Error();
        body = rejectDiscovery(link, account, code, (n) =>
          getRandomValues(new Uint8Array(n)),
        );
      }
      await check();
      setDone(true);
      setCode("");
      const sent = await sendEnvelope(request.topic, body).catch(() => false);
      setNotice(
        !sent
          ? "Delivery uncertain. Ask for a new request if needed."
          : approve
            ? "Encrypted selection sent. No vault access granted."
            : "Declined. No results shared.",
      );
    }, "Nothing sent. Check the account, search terms and deadline. Select fewer results if needed.");
  }
  return (
    <>
      <Heading title="Find credentials">
        Share selected names once. This gives the agent no password access or
        ongoing permission.
      </Heading>
      <View style={s.card}>
        <Row title="Passie profile" value={account} />
        <Row title="Agent (unverified)" value={request.agent} />
        <Row title="Purpose" value={request.purpose} />
        <Row title="Requested fields" value={scope[mode]} />
        <Row
          title={mode === "vaults" ? "Match vault names" : "Match item labels"}
          value={terms.length ? terms.join(" or ") : "Any"}
        />
        <Row
          title="Reply deadline"
          value={remaining > 0 ? remaining + " seconds" : "Expired"}
        />
      </View>
      {!!notice && (
        <Text accessibilityRole="alert" style={s.body}>
          {notice}
        </Text>
      )}
      {!done && remaining > 0 && (
        <>
          <Text style={s.body}>
            Check the job in a trusted terminal. Enter its separate 22-character
            code.
          </Text>
          <TextInput
            accessibilityLabel="Terminal code"
            style={[s.card, s.bold]}
            editable={!busy}
            value={code}
            onChangeText={setCode}
            secureTextEntry
            autoComplete="off"
            importantForAutofill="noExcludeDescendants"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={22}
          />
          {matches && (
            <>
              {owner?.profile === account ? (
                <View style={s.card}>
                  <Row title="Proton account" value={owner.email} />
                  <Text style={s.body}>
                    Choose up to 25 results. Check for sensitive information in
                    names before sharing. The agent can keep a copy of anything
                    you select.
                  </Text>
                  <Text style={s.small}>
                    Passie sends the encrypted selection via ntfy.sh only after
                    biometric confirmation.
                  </Text>
                  <Button
                    title={
                      mode === "vaults"
                        ? "Choose vault names"
                        : "Choose vaults to search"
                    }
                    variant="primary"
                    disabled={busy}
                    onPress={() => respond(true)}
                  />
                </View>
              ) : (
                <ProtonPanel
                  profile={account}
                  setOwner={setOwner}
                  busy={busy}
                  run={run}
                />
              )}
              <Button
                title="Reject"
                disabled={busy}
                onPress={() => respond(false)}
              />
            </>
          )}
        </>
      )}
      <Button
        title={done || remaining <= 0 ? "Done" : "Cancel"}
        disabled={busy}
        variant="quiet"
        onPress={close}
      />
    </>
  );
}
