// In the embedded debug build, lazy routing can display a raw request on an
// unmatched-route screen. Only the single-screen client's Linking handler
// should see a request, including on cold starts and while reviewing a link.
import { registerRootComponent } from "expo";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Passie from "./src/app";

function PassieLab() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Passie />
    </SafeAreaProvider>
  );
}

registerRootComponent(PassieLab);
