import { useState } from "react";
import { Text, View } from "react-native";
import { Button, Row, s } from "./ui";
import {
  inventory,
  revoke,
  signOut,
  signIn,
  type Owner,
  type Inventory,
} from "./proton";
export function ProtonPanel({
  profile,
  owner,
  setOwner,
  busy,
  run,
}: {
  profile: string;
  owner?: Owner;
  setOwner: (value?: Owner) => void;
  busy: boolean;
  run: (task: () => Promise<void>, reason: string) => Promise<void>;
}) {
  const [list, setList] = useState<Inventory>();
  if (!owner || owner.profile !== profile)
    return (
      <View style={s.card}>
        <Text style={s.bold}>Proton Pass · Android research build</Text>
        <Text style={s.body}>
          Use a disposable test account only. Sign in through Proton in your
          browser, then return here to confirm with biometrics. This phone
          receives owner access for this session.
        </Text>
        <Button
          title="Sign in with Proton"
          disabled={busy}
          onPress={() =>
            void run(async () => {
              setOwner(await signIn(profile));
            }, "Sign-in unavailable. Check your Proton sessions before retrying.")
          }
        />
      </View>
    );
  const refresh = async () => {
    setList(undefined);
    setList(await inventory(profile));
  };
  return (
    <View style={s.card}>
      <Row title="Proton account" value={owner.email} />
      <Text style={s.small}>
        Disconnecting or opening the profile switcher ends this local session.
        Issued tokens stay active until deleted or expired.
      </Text>
      <Button
        title="Refresh Proton agents"
        disabled={busy}
        onPress={() =>
          void run(
            refresh,
            "Could not read the full inventory. Check Proton Pass.",
          )
        }
      />
      {list?.uncertain && (
        <Text accessibilityRole="alert" style={s.body}>
          An issuance could not be confirmed. Check Proton Pass for unexpected
          Passie tokens. Further grants may be blocked for one hour.
        </Text>
      )}
      {list?.agents.length === 0 && (
        <Text style={s.body}>No agent tokens found.</Text>
      )}
      {list?.agents.map((a) => (
        <View key={a.handle}>
          <Row
            title={a.label}
            value={
              a.expires === null
                ? "No expiry"
                : "Expires " + new Date(a.expires * 1000).toLocaleString()
            }
          />
          <Button
            title={"Revoke " + a.label}
            disabled={busy}
            onPress={() =>
              void run(async () => {
                setList(undefined);
                await revoke(profile, a.handle);
                await refresh();
              }, "Revocation unconfirmed. Check this agent in Proton Pass.")
            }
          />
        </View>
      ))}
      <Button
        title="Disconnect Proton"
        disabled={busy}
        onPress={() =>
          void run(async () => {
            await signOut();
            setList(undefined);
            setOwner(undefined);
          }, "Disconnect unconfirmed. Check your Proton sessions.")
        }
      />
    </View>
  );
}
