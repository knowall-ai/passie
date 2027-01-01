import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  Text,
  View,
} from "react-native";
import {
  accessStatus,
  historyLimit,
  readAccessLog,
  reportAccess,
  scheduledExpiry,
  watchHistory,
  type AccessRecord,
} from "./accessLog";
import { Button, Icon, Row, lime, s } from "./ui";

const date = (time: number) => new Date(time).toLocaleString();

function Status({ item, now }: { item: AccessRecord; now: number }) {
  const expiry = scheduledExpiry(item);
  const attention =
    expiry !== undefined && now >= expiry && !item.revocationReportedAt;
  return (
    <Text
      style={[
        s.bold,
        {
          color: attention ? "#ffc396" : item.approved ? "#94e7ff" : "#b1c2d7",
        },
      ]}
    >
      {accessStatus(item, now)}
    </Text>
  );
}

function Details({
  id,
  item,
  now,
  back,
}: {
  id: string;
  item: AccessRecord;
  now: number;
  back: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const expiry = scheduledExpiry(item);
  const transfer = item.id.startsWith("grant-");
  const reported = item.grantReportedAt !== undefined;

  async function openProton() {
    setError("");
    try {
      await Linking.openURL("https://pass.proton.me/");
    } catch {
      setError(
        "Open pass.proton.me in your browser and sign in to the correct Proton account.",
      );
    }
  }

  async function update() {
    if (!confirm || busy) return;
    setBusy(true);
    setError("");
    try {
      await reportAccess(id, item.id, reported ? "revoke" : "grant");
      setConfirm(false);
    } catch {
      setError(
        "Could not save this report. Check your access history and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.card}>
      <Button
        title="Back to history"
        variant="quiet"
        disabled={busy}
        onPress={back}
      />
      <Text accessibilityRole="header" style={s.accountName}>
        {item.agent}
      </Text>
      {item.oneOffExpiresAt && (
        <Text style={s.small}>One-off · Unverified agent</Text>
      )}
      <Status item={item} now={now} />
      <Text style={s.body}>{item.purpose}</Text>
      <Row title="Passie profile" value={id} />
      <Row title="Vault" value={item.vault} />
      <Row title="Requested scope" value="Viewer · entire vault" />
      <Row title="Requested duration" value={item.minutes + " minutes"} />
      <Row
        title={item.approved ? "Request approved" : "Request declined"}
        value={date(item.decidedAt)}
      />
      {item.approved && (
        <>
          <Row
            title={transfer ? "Relay accepted" : "Grant self-confirmed"}
            value={
              item.grantReportedAt ? date(item.grantReportedAt) : "Not reported"
            }
          />
          <Row
            title="Scheduled expiry"
            value={expiry ? date(expiry) : "Not scheduled"}
          />
          {item.revocationReportedAt && (
            <Row
              title="Revocation reported"
              value={date(item.revocationReportedAt)}
            />
          )}
          <Text style={s.small}>
            {item.revocationReportedAt
              ? "You reported deleting the token. Check Proton Pass to verify."
              : transfer
                ? "Check the agent in Proton and delete its token, even if delivery failed. Relay acceptance cannot confirm access or expiry."
                : reported
                  ? "The schedule uses your confirmation time and the requested duration. Passie cannot verify expiry or end access."
                  : "Approving a request does not grant access. Only record a grant after you have set up viewer access in Proton Pass."}
          </Text>
          {!reported && !transfer && (
            <>
              <Text style={s.body}>
                Check the signed-in Proton account. Under Settings → Access
                tokens, create an agent token with Viewer access to this vault
                only. Set the expiry no later than requested. Keep the token out
                of chat.
              </Text>
              <Button
                title="Open Proton Pass"
                icon="arrow"
                onPress={() => void openProton()}
              />
            </>
          )}
          {!item.revocationReportedAt && (reported || transfer) && (
            <>
              <Text style={s.bold}>Revoke in Proton Pass</Text>
              <Text style={s.body}>
                Check the Proton account, agent and vault. Go to Settings →
                Access tokens. Open ⋮ beside the matching token, select Delete
                and confirm.
              </Text>
              <Button
                title="Open Proton Pass to revoke"
                icon="arrow"
                onPress={() => void openProton()}
              />
            </>
          )}
          {!item.revocationReportedAt &&
            (!transfer || reported) &&
            (confirm ? (
              <View style={s.codeBlock}>
                <Text style={s.bold}>
                  {reported
                    ? "Did you delete the matching token in Proton Pass?"
                    : "Did you grant viewer access to this vault in Proton Pass?"}
                </Text>
                <Text style={s.small}>
                  This records your report on this phone only. It changes
                  nothing in Proton Pass.
                </Text>
                <Button
                  title={
                    reported ? "I deleted the token" : "I granted viewer access"
                  }
                  variant="primary"
                  disabled={busy}
                  onPress={() => void update()}
                />
                <Button
                  title="Cancel"
                  disabled={busy}
                  onPress={() => setConfirm(false)}
                />
              </View>
            ) : (
              <Button
                title={reported ? "Report revocation" : "Report a grant"}
                disabled={busy}
                onPress={() => setConfirm(true)}
              />
            ))}
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
    </View>
  );
}

function ProfileHistory({ id }: { id: string }) {
  const [items, setItems] = useState<AccessRecord[]>();
  const [selected, setSelected] = useState<string>();
  const [now, setNow] = useState(Date.now);
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let generation = 0;
    async function load() {
      const version = ++generation;
      try {
        const records = await readAccessLog(id);
        if (version === generation) {
          setItems(records);
          setFailed(false);
        }
      } catch {
        if (version === generation) {
          setItems(undefined);
          setFailed(true);
        }
      }
    }
    void load();
    const stop = watchHistory((account) => {
      if (account === id) void load();
    });
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setNow(Date.now());
        void load();
      }
    });
    return () => {
      generation++;
      stop();
      foreground.remove();
    };
  }, [id, attempt]);

  useEffect(() => {
    const next = Math.min(
      ...(items ?? [])
        .filter((r) => !r.revocationReportedAt)
        .map(scheduledExpiry)
        .filter((v): v is number => v !== undefined && v > now),
    );
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(2147483647, Math.max(1, next - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [items, now]);

  const active = items?.find((item) => item.id === selected);
  return (
    <View style={s.stack}>
      <Text accessibilityRole="header" style={s.accountName}>
        Access history
      </Text>
      <Text style={s.small}>
        Local decisions and self-reports for {id}. Verify current access in
        Proton Pass.
      </Text>
      {failed ? (
        <View style={s.card}>
          <Text accessibilityRole="alert" style={s.error}>
            Could not read this profile’s access history.
          </Text>
          <Button title="Retry history" onPress={() => retry((n) => n + 1)} />
        </View>
      ) : !items ? (
        <ActivityIndicator
          accessibilityLabel="Loading access history"
          color={lime}
        />
      ) : active ? (
        <Details
          key={active.id}
          id={id}
          item={active}
          now={now}
          back={() => setSelected(undefined)}
        />
      ) : !items.length ? (
        <Text style={s.body}>No requests recorded on this phone.</Text>
      ) : (
        <>
          <View style={[s.card, s.accountList]}>
            {items.map((item, index) => {
              const expiry = scheduledExpiry(item);
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityHint="View request details"
                  onPress={() => setSelected(item.id)}
                  style={({ pressed }) => [
                    s.row,
                    s.accountRow,
                    index > 0 && s.accountDivider,
                    pressed && s.pressed,
                  ]}
                >
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text style={s.bold}>{item.agent}</Text>
                    {!!item.oneOffExpiresAt && (
                      <Text style={s.small}>One-off · Unverified agent</Text>
                    )}
                    <Text style={s.small}>
                      {item.vault} · Viewer · entire vault
                    </Text>
                    <Status item={item} now={now} />
                    <Text style={s.small}>
                      {item.approved ? "Approved" : "Declined"} ·{" "}
                      {date(item.decidedAt)}
                    </Text>
                    {item.grantReportedAt && expiry && (
                      <>
                        <Text style={s.small}>
                          Grant self-confirmed · {date(item.grantReportedAt)}
                        </Text>
                        <Text style={s.small}>
                          Scheduled expiry · {date(expiry)}
                        </Text>
                      </>
                    )}
                  </View>
                  <Icon name="arrow" />
                </Pressable>
              );
            })}
          </View>
          <Text style={s.small}>
            Stores up to {historyLimit} records. Self-confirmed grants stay
            until you report revocation or remove this profile.
          </Text>
        </>
      )}
    </View>
  );
}

export function AccessHistory({ id }: { id: string }) {
  return <ProfileHistory key={id} id={id} />;
}
