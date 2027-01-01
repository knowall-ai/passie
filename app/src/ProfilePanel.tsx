import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { isProfileId } from "@passie/protocol";
import * as Store from "expo-secure-store";
import {
  activate,
  addProfile,
  profiles,
  removeProfile,
  storage,
} from "./profiles";
import {
  Avatar,
  avatarOptions,
  type AvatarStyle,
  Button,
  Heading,
  Icon,
  lime,
  s,
} from "./ui";

type Appearance = { name: string; username: string; avatar: AvatarStyle };
const initial: Appearance = { name: "", username: "", avatar: "Initials" };
const preferenceKey = (id: string) => "passie.appearance." + id;
const validName = (name: string, max = 40) =>
  name.length <= max &&
  !/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/u.test(
    name,
  );
const identity = (view: Appearance, id: string) =>
  [view.name, view.username, id].filter(Boolean).join(", ");

async function appearance(id: string): Promise<Appearance> {
  const value = await Store.getItemAsync(preferenceKey(id));
  if (!value) return initial;
  const data = JSON.parse(value);
  if (
    typeof data?.name !== "string" ||
    !validName(data.name) ||
    (data.username !== undefined &&
      (typeof data.username !== "string" || !validName(data.username, 254))) ||
    !avatarOptions.includes(data.avatar)
  )
    return initial;
  return {
    name: data.name,
    username: data.username ?? "",
    avatar: data.avatar,
  };
}

export function AccountButton({
  id,
  disabled,
  open,
}: {
  id: string;
  disabled: boolean;
  open: () => void;
}) {
  const [view, setView] = useState(initial);
  useEffect(() => {
    let alive = true;
    appearance(id)
      .then((value) => {
        if (alive) setView(value);
      })
      .catch(() => {
        /* The profile ID remains visible. */
      });
    return () => {
      alive = false;
    };
  }, [id]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        "Switch account, current Passie account " + identity(view, id)
      }
      accessibilityHint="Choose a local Passie profile"
      disabled={disabled}
      style={({ pressed }) => [
        s.row,
        s.card,
        s.accountButton,
        pressed && s.pressed,
      ]}
      onPress={open}
    >
      <Avatar id={view.name || id} variant={view.avatar} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.accountName}>{view.name || id}</Text>
        {!!view.username && <Text style={s.body}>{view.username}</Text>}
        <Text style={s.small}>
          Passie account{view.name ? " · @" + id : ""}
        </Text>
        <Text style={[s.bold, s.accent]}>Switch account</Text>
      </View>
      <View style={s.chevronButton}>
        <View style={s.chevron} />
      </View>
    </Pressable>
  );
}

export function ProfilePanel({
  id,
  done,
  run,
}: {
  id: string;
  done: () => Promise<void>;
  run: (task: () => Promise<void>, reason: string) => Promise<void>;
}) {
  const [ids, setIds] = useState<string[]>();
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"switch" | "add" | "manage" | "edit">(
    "switch",
  );
  const [views, setViews] = useState<Record<string, Appearance>>({});
  const [edit, setEdit] = useState<Appearance>(initial);
  const [remove, setRemove] = useState<string>();
  const manage = mode === "manage";
  useEffect(() => {
    profiles()
      .then(async (data) => {
        const entries = await Promise.all(
          data.ids.map(async (item) => [item, await appearance(item)] as const),
        );
        setViews(Object.fromEntries(entries));
        setIds(data.ids);
      })
      .catch(() => setIds([]));
  }, []);
  function back() {
    if (remove) setRemove(undefined);
    else if (mode !== "switch") {
      setMode("switch");
      setName("");
      setEdit(initial);
    } else void run(done, "Unable to load this account.");
  }
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        back();
        return true;
      },
    );
    return () => subscription.remove();
  });
  if (!ids) return <ActivityIndicator color={lime} />;
  if (!ids.length)
    return (
      <>
        <Text accessibilityRole="alert" style={s.error}>
          Unable to load accounts. Unlock your device and try again.
        </Text>
        <Button title="Back" onPress={back} />
      </>
    );
  if (remove)
    return (
      <>
        <Heading title="Remove account?">
          This removes the local profile and access history. It cannot revoke
          access or delete a Proton account.
        </Heading>
        <View style={[s.row, s.card]}>
          <Avatar
            id={views[remove]?.name || remove}
            variant={views[remove]?.avatar}
          />
          <Text style={s.accountName}>{remove}</Text>
        </View>
        <Text style={s.body}>
          Revoke any live access and disconnect any paired devices first.
        </Text>
        <Button
          title="Remove from this phone"
          onPress={() =>
            run(async () => {
              await removeProfile(remove);
              await Store.deleteItemAsync(preferenceKey(remove));
              if (id !== remove) await activate(id);
              await done();
            }, "Disconnect any paired devices before removing this account.")
          }
        />
        <Button title="Cancel" variant="quiet" onPress={back} />
      </>
    );
  if (mode === "add" || mode === "edit") {
    const adding = mode === "add";
    const target = adding ? name : id;
    return (
      <>
        <Heading title={adding ? "Add account" : "Edit profile"}>
          {adding
            ? "Create a local Passie profile on this phone."
            : "Customise @" +
              id +
              " on this phone. Your pairings stay the same."}
        </Heading>
        <View style={s.card}>
          {adding && (
            <>
              <Text style={s.bold}>Profile ID</Text>
              <TextInput
                accessibilityLabel="Profile ID"
                value={name}
                onChangeText={setName}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="studio"
                placeholderTextColor="#8494ac"
                style={[s.codeBlock, s.bold]}
              />
              <Text style={s.small}>
                Use 1–32 lowercase letters, digits or hyphens. Start with a
                letter. Request links show this name, so avoid personal details.
              </Text>
              {ids.includes(name) && (
                <Text style={s.error}>This name is already in use.</Text>
              )}
            </>
          )}
          <Text style={s.bold}>Display name</Text>
          <TextInput
            accessibilityLabel="Display name"
            value={edit.name}
            onChangeText={(value) => setEdit({ ...edit, name: value })}
            placeholder="Optional · only on this phone"
            placeholderTextColor="#8494ac"
            maxLength={40}
            style={[s.codeBlock, s.bold]}
          />
          <Text style={s.bold}>Username</Text>
          <TextInput
            accessibilityLabel="Username"
            value={edit.username}
            onChangeText={(value) => setEdit({ ...edit, username: value })}
            placeholder="Username or Proton email"
            placeholderTextColor="#8494ac"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            maxLength={254}
            style={[s.codeBlock, s.bold]}
          />
          <Text style={s.small}>
            Your display name and username are optional labels on this phone.
            They do not sign you into Proton.
          </Text>
          <Text style={s.bold}>Avatar</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {avatarOptions.map((variant) => (
              <Pressable
                key={variant}
                accessibilityRole="radio"
                accessibilityLabel={variant + " avatar"}
                accessibilityState={{ checked: variant === edit.avatar }}
                onPress={() => setEdit({ ...edit, avatar: variant })}
                style={{
                  borderRadius: 29,
                  padding: 3,
                  borderWidth: 2,
                  borderColor: variant === edit.avatar ? lime : "transparent",
                }}
              >
                <Avatar
                  id={edit.name.trim() || target || "P"}
                  variant={variant}
                />
              </Pressable>
            ))}
          </View>
          <Button
            title={adding ? "Create account" : "Save profile"}
            disabled={
              !validName(edit.name) ||
              !validName(edit.username, 254) ||
              (adding &&
                (!isProfileId(name) || ids.includes(name) || ids.length >= 32))
            }
            variant="primary"
            onPress={() =>
              run(async () => {
                if (adding) await addProfile(name);
                await Store.setItemAsync(
                  preferenceKey(target),
                  JSON.stringify({
                    ...edit,
                    name: edit.name.trim(),
                    username: edit.username.trim(),
                  }),
                  storage,
                );
                await done();
              }, "Unable to save profile. Return to the account list and retry.")
            }
          />
        </View>
        <Button title="Cancel" variant="quiet" onPress={back} />
      </>
    );
  }
  return (
    <>
      <Heading title={manage ? "Manage accounts" : "Switch account"}>
        {manage
          ? "Remove a local profile from this phone. Keep at least one account."
          : "Choose a local Passie profile. Switching leaves your Proton sign-in and existing grants unchanged."}
      </Heading>
      <View style={[s.card, s.accountList]}>
        {[id, ...ids.filter((choice) => choice !== id)].map((choice, index) => {
          const selected = choice === id;
          const view = views[choice] ?? initial;
          return (
            <Pressable
              key={choice}
              accessibilityRole={manage ? "button" : "radio"}
              accessibilityLabel={
                (manage ? "Remove " : "") + identity(view, choice)
              }
              accessibilityState={manage ? {} : { checked: selected }}
              style={({ pressed }) => [
                s.row,
                s.accountRow,
                index > 0 && s.accountDivider,
                selected && !manage && s.selectedAccount,
                pressed && s.pressed,
              ]}
              onPress={() => {
                if (manage) {
                  setRemove(choice);
                  return;
                }
                void run(async () => {
                  if (!selected) await activate(choice);
                  await done();
                }, "Unable to switch accounts.");
              }}
            >
              <Avatar id={view.name || choice} variant={view.avatar} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={s.bold}>{view.name || choice}</Text>
                {!!view.username && <Text style={s.body}>{view.username}</Text>}
                {!!view.name && <Text style={s.small}>@{choice}</Text>}
                {selected && <Text style={[s.small, s.accent]}>Active</Text>}
              </View>
              {manage ? (
                <Text style={s.error}>Remove</Text>
              ) : (
                selected && <Icon name="check" />
              )}
            </Pressable>
          );
        })}
      </View>
      {!manage && (
        <View style={s.stack}>
          {ids.length < 32 ? (
            <Button
              title="Add account"
              variant="primary"
              onPress={() => setMode("add")}
            />
          ) : (
            <Text style={s.small}>Remove an account to make room.</Text>
          )}
          <Button
            title="Edit profile"
            onPress={() => {
              setEdit(views[id] ?? initial);
              setMode("edit");
            }}
          />
          {ids.length > 1 && (
            <Button title="Manage accounts" onPress={() => setMode("manage")} />
          )}
        </View>
      )}
      <Button
        title={manage ? "Done" : "Cancel"}
        variant="quiet"
        onPress={back}
      />
    </>
  );
}
