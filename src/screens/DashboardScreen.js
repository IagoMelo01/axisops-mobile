import React, { useContext, useMemo, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { AuthContext } from "../contexts/AuthContext";
import { EntityContext } from "../contexts/EntityContext";
import Screen from "../components/Screen";
import EntitySelector from "../components/EntitySelector";
import SyncStatusBanner from "../components/SyncStatusBanner";
import PendingSyncAlert from "../components/PendingSyncAlert";

export default function DashboardScreen({ navigation }) {
  const [revalidating, setRevalidating] = useState(false);
  const { user, requiresRevalidation, authStrategy, refreshProfile } =
    useContext(AuthContext);
  const {
    isSuperAdmin,
    isAdmin,
    currentEntity,
    entities,
    setCurrentEntity,
    loadingEntities,
  } = useContext(EntityContext);

  const handleRevalidate = async () => {
    if (revalidating) {
      return;
    }

    setRevalidating(true);
    try {
      await refreshProfile();
      Alert.alert("Sessão sincronizada", "Autenticação online revalidada.");
    } catch (error) {
      console.error("Falha ao revalidar sessão", error);
      Alert.alert(
        "Não foi possível revalidar",
        "Verifique sua conexão e tente novamente."
      );
    } finally {
      setRevalidating(false);
    }
  };

  const sessionLabel = useMemo(() => {
    if (authStrategy === "offline-biometric") {
      return "offline (biometria)";
    }
    if (authStrategy === "offline-password") {
      return "offline (senha)";
    }
    if (authStrategy === "online") {
      return "online";
    }
    return "pendente";
  }, [authStrategy]);

  const menuItems = [
    {
      key: "checklist",
      label: "Checklist",
      icon: "playlist-check",
      screen: "ChecklistList",
    },
    {
      key: "rda",
      label: "RDA",
      icon: "map-marker-path",
      screen: "RDAEntry",
    },
    {
      key: "despesa",
      label: "Despesa",
      icon: "cash-register",
      screen: "Expense",
    },
    {
      key: "abastecimento",
      label: "Abastecimento",
      icon: "gas-station",
      screen: "Fuel",
    },
  ];

  if (isAdmin || isSuperAdmin) {
    menuItems.push({
      key: "admin",
      label: "Admin",
      icon: "account-cog",
      screen: "AdminPanel",
    });
  }

  return (
    <Screen bg="#0F172A">
      <View style={styles.header}>
        <View>
          <Text style={styles.greeting}>Olá,</Text>
          <Text style={styles.username}>{user?.name || "AxisOps"}</Text>
          {currentEntity?.name && (
          <Text style={styles.entityBadge}>{currentEntity.name}</Text>
        )}
      </View>

      <View style={styles.headerIcons}>
          <TouchableOpacity
            style={styles.headerButton}
            onPress={() => navigation.navigate("Profile")}
            activeOpacity={0.8}
          >
            <Ionicons name="person-circle-outline" size={26} color="#FFF" />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.syncStatusWrapper}>
        <SyncStatusBanner />
        <PendingSyncAlert style={styles.pendingAlert} />
      </View>

      {requiresRevalidation && (
        <TouchableOpacity
          style={styles.revalidationBanner}
          onPress={handleRevalidate}
          activeOpacity={0.85}
          disabled={revalidating}
        >
          <View style={styles.revalidationIcon}>
            <Ionicons name="cloud-offline" size={22} color="#0F172A" />
          </View>
          <View style={styles.revalidationTextWrapper}>
            <Text style={styles.revalidationTitle}>
              Sessão {sessionLabel}
            </Text>
            <Text style={styles.revalidationSubtitle}>
              {revalidating
                ? "Revalidando..."
                : "Conecte-se à internet e toque para sincronizar."}
            </Text>
          </View>
          <View style={styles.revalidationTrailing}>
            {revalidating ? (
              <ActivityIndicator size="small" color="#0F172A" />
            ) : (
              <Ionicons name="refresh" size={20} color="#0F172A" />
            )}
          </View>
        </TouchableOpacity>
      )}

      {isSuperAdmin && (
        <View style={styles.entitySelectorWrapper}>
          <EntitySelector
            label="Entidades disponíveis"
            entities={entities}
            selectedEntity={currentEntity}
            onSelectEntity={setCurrentEntity}
            loading={loadingEntities}
            labelStyle={styles.entitySelectorLabel}
            inputContainerStyle={styles.entitySelectorInput}
            dropdownStyle={styles.entitySelectorDropdown}
            inputStyle={styles.entitySelectorText}
            iconColor="#FFF"
            placeholderTextColor="rgba(255, 255, 255, 0.65)"
          />
        </View>
      )}

      <Text style={styles.subtitle}>Escolha um módulo para começar</Text>

      <ScrollView
        contentContainerStyle={styles.menuContainer}
        showsVerticalScrollIndicator={false}
      >
        {menuItems.map((item) => (
          <TouchableOpacity
            key={item.key}
            style={styles.button}
            onPress={() => navigation.navigate(item.screen)}
            activeOpacity={0.85}
          >
            <View style={styles.iconWrapper}>
              <MaterialCommunityIcons
                name={item.icon}
                size={24}
                color="#FFF"
              />
            </View>
            <View style={styles.buttonCopy}>
              <Text style={styles.buttonText}>{item.label}</Text>
              <Text style={styles.buttonHint}>Acessar {item.label.toLowerCase()}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 4,
  },
  greeting: {
    color: "#94A3B8",
    fontSize: 14,
    marginBottom: 4,
  },
  username: {
    color: "#FFF",
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  entityBadge: {
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: "flex-start",
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    color: "#FFF",
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  headerIcons: {
    flexDirection: "row",
  },
  headerButton: {
    marginLeft: 12,
    padding: 6,
  },
  subtitle: {
    color: "#E2E8F0",
    fontSize: 15,
    paddingHorizontal: 20,
    marginTop: 8,
    marginBottom: 16,
  },
  entitySelectorWrapper: {
    paddingHorizontal: 20,
    marginBottom: 16,
    position: "relative",
    zIndex: 10,
  },
  entitySelectorLabel: {
    color: "#E2E8F0",
    fontSize: 12,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  entitySelectorInput: {
    backgroundColor: "rgba(255, 255, 255, 0.25)",
    borderColor: "rgba(255, 255, 255, 0.45)",
  },
  entitySelectorDropdown: {
    borderColor: "rgba(255, 255, 255, 0.35)",
  },
  entitySelectorText: {
    color: "#FFF",
  },
  menuContainer: {
    padding: 16,
    paddingBottom: 32,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.92)",
    borderRadius: 18,
    width: "100%",
    paddingVertical: 18,
    paddingHorizontal: 18,
    marginBottom: 16,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  iconWrapper: {
    backgroundColor: "#0F172A",
    borderRadius: 8,
    padding: 12,
    marginRight: 16,
  },
  buttonText: {
    color: "#FFF",
    fontSize: 17,
    fontWeight: "700",
  },
  buttonCopy: {
    flex: 1,
  },
  buttonHint: {
    color: "#94A3B8",
    fontSize: 13,
    marginTop: 2,
  },
  revalidationBanner: {
    marginHorizontal: 20,
    marginBottom: 12,
    backgroundColor: "#FDE68A",
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
  },
  revalidationIcon: {
    marginRight: 12,
  },
  revalidationTextWrapper: {
    flex: 1,
  },
  revalidationTitle: {
    color: "#0F172A",
    fontWeight: "700",
    fontSize: 14,
  },
  revalidationSubtitle: {
    color: "#0F172A",
    fontSize: 13,
    marginTop: 2,
  },
  revalidationTrailing: {
    marginLeft: 12,
  },
  syncStatusWrapper: {
    paddingHorizontal: 20,
    marginTop: 8,
  },
  pendingAlert: {
    marginTop: 8,
  },
});
