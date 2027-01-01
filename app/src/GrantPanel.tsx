import { useEffect, useRef, useState } from "react";
import { Linking, Text, TextInput, View } from "react-native";
import { getRandomValues } from "expo-crypto";
import { authenticateAsync } from "expo-local-authentication";
import {
  inspectGrant,
  matchesGrantCode,
  sealGrant,
  validAgentToken,
  type GrantRequest,
} from "@passie/protocol";
import { appendDecision, checkHistorySpace, reportAccess } from "./accessLog";
import { profiles } from "./profiles";
import { sendEnvelope } from "./returnDecision";
import { Button, Heading, Row, s } from "./ui";

const field = [s.card, s.bold];
export function GrantPanel({
  account,
  link,
  request,
  close,
}: {
  account: string;
  link: string;
  request: GrantRequest;
  close: () => void;
}) {
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const [now, setNow] = useState(Date.now);
  const lock = useRef(false);
  const alive = useRef(true);
  const id = "grant-" + request.id;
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
    if (remaining <= 0) {
      setToken("");
      setCode("");
    }
  }, [remaining]);
  const matches = matchesGrantCode(request, code);
  async function decide(approve: boolean) {
    if (
      lock.current ||
      done ||
      remaining <= 0 ||
      !matches ||
      (approve && !validAgentToken(token))
    )
      return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    setToken("");
    try {
      await checkHistorySpace(account, id);
      const confirmed = await authenticateAsync({
        promptMessage: approve
          ? "Release token for " + request.vault
          : "Reject vault request",
        disableDeviceFallback: true,
        fallbackLabel: "",
        biometricsSecurityLevel: "strong",
      });
      if (!confirmed.success) {
        if (
          ["not_enrolled", "not_available", "passcode_not_set"].includes(
            confirmed.error,
          )
        ) {
          setNotice(
            "Strong biometrics are unavailable. Check device enrolment. No reply sent.",
          );
          return;
        }
        setNotice(
          "Biometric check cancelled. Nothing sent. Paste the token again to approve.",
        );
        return;
      }
      const checked = inspectGrant(link, account);
      if (
        !alive.current ||
        checked.id !== request.id ||
        checked.sender !== request.sender ||
        checked.key !== request.key ||
        (await profiles()).active !== account
      )
        throw Error();
      const body = sealGrant(link, account, code, approve ? token : null, (n) =>
        getRandomValues(new Uint8Array(n)),
      );
      await appendDecision(
        account,
        {
          id,
          agent: checked.agent,
          vault: checked.vault,
          purpose: checked.purpose,
          minutes: 60,
          approved: approve,
        },
        checked.expiresAt * 1000,
        true,
      );

      setDone(true);
      setCode("");
      if (
        !alive.current ||
        (await profiles()).active !== account ||
        Date.now() >= checked.expiresAt * 1000
      )
        throw Error();
      const sent = await sendEnvelope(checked.topic, body);
      if (approve && sent) {
        try {
          await reportAccess(account, id, "grant");
        } catch {
          setNotice(
            "Token sent. History update failed. The job may be running. Check Proton and delete the token after use.",
          );
          return;
        }
      }
      setNotice(
        !sent
          ? "Delivery uncertain. Delete any token in Proton now."
          : approve
            ? "Encrypted token sent. Check the job for confirmation from Proton. Delete the token in Proton when finished."
            : "Rejection sent. No token was released.",
      );
    } catch {
      setNotice(
        "Could not complete the request. Remove any issued token in Proton and start again.",
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const expired = remaining <= 0;
  return (
    <>
      <Heading title="One-job access">
        Verify the job in a trusted terminal. Encrypted replies use ntfy.sh. The
        agent name is unverified.
      </Heading>
      <View style={s.card}>
        <Row title="Passie profile" value={account} />
        <Row title="Agent" value={request.agent} />
        <Row title="Purpose" value={request.purpose} />
        <Row title="Proton vault" value={request.vault} />
        <Row
          title="Requested access"
          value="Viewer · all items · 1 hour maximum"
        />
        <Row
          title="Reply deadline"
          value={expired ? "Expired" : remaining + " seconds"}
        />
      </View>
      {!!notice && (
        <Text accessibilityRole="alert" style={s.body}>
          {notice}
        </Text>
      )}
      {!done && !expired && (
        <>
          <Text style={s.body}>
            Enter the 22-character code from the trusted terminal. Never use a
            code sent with an unsolicited link.
          </Text>
          <TextInput
            accessibilityLabel="Terminal code"
            style={field}
            placeholder="Terminal code"
            placeholderTextColor="#94a3b8"
            autoCorrect={false}
            autoCapitalize="none"
            secureTextEntry
            autoComplete="off"
            importantForAutofill="noExcludeDescendants"
            maxLength={22}
            value={code}
            editable={!busy}
            onChangeText={(text) => {
              setCode(text);
              setToken("");
            }}
          />
          {matches && (
            <>
              <Text style={s.body}>
                In Proton Pass, check your account. Under Settings → Access
                tokens, create a fresh AI agent token for {request.vault} only,
                Viewer, one hour. Paste only that token here.
              </Text>
              <Button
                title="Open Proton Pass"
                disabled={busy}
                onPress={() =>
                  void Linking.openURL("https://pass.proton.me/").catch(() =>
                    setNotice("Open pass.proton.me on this phone."),
                  )
                }
              />
              <TextInput
                accessibilityLabel="One-hour agent token"
                secureTextEntry
                autoComplete="off"
                importantForAutofill="noExcludeDescendants"
                autoCorrect={false}
                autoCapitalize="none"
                style={field}
                placeholder="Agent token"
                placeholderTextColor="#94a3b8"
                value={token}
                editable={!busy}
                onChangeText={(value) => setToken(value.trim())}
              />
              <Text style={s.small}>
                Passie cannot check the token’s permissions or expiry before
                sending it. The job can copy the token. The encrypted reply
                travels via ntfy.sh. Clear your clipboard and delete the token
                in Proton after use.
              </Text>
              <Button
                title="Approve and send token"
                variant="primary"
                disabled={busy || !validAgentToken(token)}
                onPress={() => void decide(true)}
              />
            </>
          )}
          <Button
            title="Reject"
            disabled={busy || !matches}
            onPress={() => void decide(false)}
          />
        </>
      )}
      <Button
        title={done || expired ? "Done" : "Cancel"}
        disabled={busy}
        variant="quiet"
        onPress={close}
      />
    </>
  );
}
