import { useEffect, useState, useRef } from "react";
import { Text, View } from "react-native";
import { ProtonPanel } from "./ProtonPanel";
import { grantItems, type Owner } from "./proton";
import { Button, Heading, Row, s } from "./ui";

// Display-only parsing. Native code authenticates the agent and all fields.
export function inspectItems(link: string, profile: string) {
  if (link.length > 512 || /[^a-zA-Z0-9:/.~_-]/.test(link)) throw Error();
  const fields = link.split(".");
  const [version, account, nonce, until, expiry, n, purpose, query, tag] =
    fields;
  const deadline = Number(until),
    expires = Number(expiry),
    count = Number(n);
  const now = Math.floor(Date.now() / 1000);
  if (
    fields.length !== 9 ||
    !nonce ||
    !tag ||
    !until ||
    !expiry ||
    !n ||
    !purpose ||
    !query ||
    version !== "passie:items/v1" ||
    account !== profile ||
    !/^[a-z][a-z0-9-]{0,31}$/.test(account) ||
    !/^[a-f0-9]{32}$/.test(nonce) ||
    !/^[a-f0-9]{64}$/.test(tag) ||
    !/^\d{10}$/.test(until) ||
    !/^\d{10}$/.test(expiry) ||
    deadline <= now ||
    deadline > now + 300 ||
    expires < deadline ||
    expires > now + 3600 ||
    !/^([1-9]|1\d|2[0-5])$/.test(n)
  )
    throw Error();
  function decode(t: string, max: number) {
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(t) ||
      t.endsWith("_") ||
      t.length > max
    )
      throw Error();
    return t.replaceAll("_", " ");
  }
  const terms = query.split("~").map((t) => decode(t, 32));
  if (terms.length > 5 || terms.some((t) => t.length < 3)) throw Error();
  return {
    account,
    nonce,
    deadline,
    expires,
    count,
    purpose: decode(purpose, 80),
    terms,
  };
}

export function ItemPanel({
  request,
  link,
  owner,
  setOwner,
  close,
}: {
  request: ReturnType<typeof inspectItems>;
  link: string;
  owner?: Owner;
  setOwner: (value?: Owner) => void;
  close: () => void;
}) {
  const { deadline, expires, count, purpose, terms, account } = request;
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const lock = useRef(false);
  const remaining = deadline - Math.floor(now / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  async function run(task: () => Promise<void>, reason: string) {
    if (lock.current || done || remaining <= 0) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      inspectItems(link, account);
      await task();
    } catch {
      setNotice(reason);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <>
      <Heading title="Choose logins">
        Search your existing Proton Pass vaults on this phone. Only the logins
        you approve become available to the agent.
      </Heading>
      <View style={s.card}>
        <Row title="Passie profile" value={account} />
        {owner?.profile === account && (
          <Row title="Proton account" value={owner.email} />
        )}
        <Row title="Requested task" value={purpose} />
        <Row title="Login titles containing" value={terms.join(" or ")} />
        <Row
          title="Viewer access"
          value={count + " full " + (count === 1 ? "login" : "logins")}
        />
        <Row
          title="Agent expires"
          value={new Date(expires * 1000).toLocaleString()}
        />
        {!done && (
          <Row
            title="Time to approve"
            value={remaining > 0 ? remaining + " seconds" : "Expired"}
          />
        )}
      </View>
      {!!notice && (
        <Text accessibilityRole="alert" style={s.body}>
          {notice}
        </Text>
      )}
      {!done && remaining > 0 && (
        <>
          <Text style={s.body}>
            Viewer includes passwords, notes and any saved codes. Check the
            agent on the next screens. If a grant fails, Passie may delete this
            dedicated agent.
          </Text>
          {owner?.profile === account ? (
            <Button
              title="Verify agent and search"
              variant="primary"
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  await grantItems(account, link);
                  setDone(true);
                  setNotice(
                    "Proton confirmed access to the selected logins. Revoke the agent when the job ends.",
                  );
                }, "Access uncertain. The search may have been cancelled, but grants could already be live. Check the agent and revoke unexpected access in Proton Pass.")
              }
            />
          ) : (
            <ProtonPanel
              profile={account}
              setOwner={setOwner}
              busy={busy}
              run={run}
            />
          )}
          <Text style={s.small}>
            Rejecting closes this request. The agent will time out.
          </Text>
        </>
      )}
      <Button
        title={done || remaining <= 0 ? "Done" : "Reject"}
        variant="quiet"
        disabled={busy}
        onPress={close}
      />
    </>
  );
}
