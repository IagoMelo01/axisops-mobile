import "react-native-gesture-handler";

import React from "react";
import { StyleSheet, Text, View, SafeAreaView } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { enableScreens } from "react-native-screens";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AuthProvider } from "./src/contexts/AuthContext";
import { EntityProvider } from "./src/contexts/EntityContext";
import { SyncProvider } from "./src/contexts/SyncContext";
import AuthStack from "./src/navigation/AuthStack";

import Screen from "./src/components/Screen";

// ativa telas nativas para performance
enableScreens();

export default function App() {
  return (
    <SafeAreaProvider>
        <Screen>
          <SyncProvider>
            <AuthProvider>
              <EntityProvider>
                <NavigationContainer>
                  <AuthStack />
                </NavigationContainer>
              </EntityProvider>
            </AuthProvider>
          </SyncProvider>
        </Screen>
    </SafeAreaProvider>
  );
}