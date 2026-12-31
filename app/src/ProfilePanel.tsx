import { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { isProfileId } from "@passie/protocol";
import { activate, addProfile, profiles, removeProfile } from "./profiles";
import { Button, Heading, s } from "./ui";

export function ProfilePanel({
  id,
  done,
  run,
}: {
  id: string;
  done: () => Promise<void>;
  run: (task: () => Promise<void>, reason: string) => Promise<void>;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [remove, setRemove] = useState(false);
  useEffect(() => {
    profiles()
      .then((data) => setIds(data.ids))
      .catch(() => setIds([]));
  }, []);
  if (remove)
    return (
      <>
        <Heading title="Remove profile?">
          Remove {id} from this phone. Disconnect its bridge and forget its demo workstation first.
          Removing a profile cannot revoke agent access.
        </Heading>
        <Button
          title="Remove this profile"
          onPress={() =>
            run(async () => {
              await removeProfile(id);
              await done();
            }, "Disconnect the bridge and forget the demo workstation first.")
          }
        />
        <Button title="Cancel" onPress={() => setRemove(false)} />
      </>
    );
  return (
    <>
      <Heading title="Profiles">Each profile has a separate bridge and demo pairing.</Heading>
      <View style={s.stack}>
        {ids.map((choice) => (
          <Button
            key={choice}
            title={choice}
            icon={choice === id ? "check" : undefined}
            onPress={() =>
              run(async () => {
                await activate(choice);
                await done();
              }, "Unable to switch profiles.")
            }
          />
        ))}
      </View>
      <View style={s.card}>
        <Text style={s.bold}>Add a profile</Text>
        <Text style={s.small}>
          Use 1–32 lowercase letters, digits or hyphens. Start with a letter. Demo links show this
          name, so avoid personal details.
        </Text>
        <TextInput
          accessibilityLabel="Profile name"
          value={name}
          onChangeText={setName}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="studio"
          placeholderTextColor="#8494ac"
          style={[s.codeBlock, s.bold]}
        />
        {ids.includes(name) && <Text style={s.error}>This name is already in use.</Text>}
        {ids.length >= 32 && <Text style={s.error}>Remove a profile to make room.</Text>}
        <Button
          title="Add profile"
          disabled={!isProfileId(name) || ids.includes(name) || ids.length >= 32}
          variant="primary"
          onPress={() =>
            run(async () => {
              await addProfile(name);
              await done();
            }, "Unable to add profile.")
          }
        />
      </View>
      {ids.length > 1 && (
        <Button title={"Remove " + id} variant="quiet" onPress={() => setRemove(true)} />
      )}
      <Button title="Back" onPress={() => run(done, "Unable to load profile.")} />
    </>
  );
}
