import React, { useContext } from "react";
import {
  SafeAreaView,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { EntityContext } from "../contexts/EntityContext";
import EntitySelector from "../components/EntitySelector";

const adminOptions = [
  {
    key: "users",
    label: "Gerenciar Usuários",
    description: "Adicione, edite ou desative contas de colaboradores.",
    icon: "account-group",
    screen: "ManageUsers",
    requiresSuperAdmin: false,
  },
  {
    key: "cities",
    label: "Gerenciar Cidades",
    description: "Atualize a lista de cidades atendidas pela operação.",
    icon: "city",
    screen: "ManageCities",
    requiresSuperAdmin: false,
  },
  {
    key: "contracts",
    label: "Gerenciar Contratos",
    description: "Controle contratos ativos e seus detalhes.",
    icon: "file-document-edit",
    screen: "ManageContracts",
    requiresSuperAdmin: false,
  },
  {
    key: "entities",
    label: "Gerenciar Entidades",
    description: "Mantenha atualizada a lista global de entidades do sistema.",
    icon: "domain",
    screen: "ManageEntities",
    requiresSuperAdmin: true,
  },
  {
    key: "companies",
    label: "Gerenciar Empresas",
    description: "Administre empresas parceiras e suas informações.",
    icon: "office-building-cog",
    screen: "ManageCompanies",
    requiresSuperAdmin: false,
  },
  {
    key: "checklists",
    label: "Gerenciar Checklists",
    description: "Configure perguntas e regras dos checklists.",
    icon: "playlist-edit",
    screen: "ManageChecklists",
    requiresSuperAdmin: false,
  },
  {
    key: "vehicles",
    label: "Gerenciar Veículos",
    description: "Cadastre e acompanhe a frota da empresa.",
    icon: "car-cog",
    screen: "ManageVehicles",
    requiresSuperAdmin: false,
  },
];

export default function AdminPanelScreen({ navigation }) {
  const {
    isSuperAdmin,
    currentEntity,
    entities,
    setCurrentEntity,
    loadingEntities,
  } = useContext(EntityContext);
  const canGoBack =
    typeof navigation.canGoBack === "function" ? navigation.canGoBack() : false;

  const visibleOptions = adminOptions.filter(
    (option) => isSuperAdmin || !option.requiresSuperAdmin
  );

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        {canGoBack && (
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => navigation.goBack()}
            activeOpacity={0.8}
          >
            <MaterialCommunityIcons name="arrow-left" size={22} color="#FFF" />
            <Text style={styles.backButtonText}>Voltar</Text>
          </TouchableOpacity>
        )}
        <Text style={styles.title}>Painel Administrativo</Text>
        <Text style={styles.subtitle}>
          Selecione uma das opções abaixo para acessar as áreas de gestão.
        </Text>
        {!isSuperAdmin && currentEntity?.name && (
          <Text style={styles.scopeHint}>
            Você está administrando a entidade {currentEntity.name}.
          </Text>
        )}
        {!isSuperAdmin && (
          <Text style={styles.scopeHintMuted}>
            Opções globais estão disponíveis apenas para super administradores.
          </Text>
        )}
        {isSuperAdmin && (
          <View style={styles.entitySelectorWrapper}>
            <EntitySelector
              label="Selecionar entidade"
              placeholder="Digite para filtrar..."
              entities={entities}
              selectedEntity={currentEntity}
              onSelectEntity={setCurrentEntity}
              loading={loadingEntities}
              labelStyle={styles.entitySelectorLabel}
              inputContainerStyle={styles.entitySelectorInput}
              dropdownStyle={styles.entitySelectorDropdown}
              inputStyle={styles.entitySelectorText}
              placeholderTextColor="rgba(255, 255, 255, 0.7)"
              iconColor="#FFF"
            />
          </View>
        )}
      </View>

      <ScrollView
        style={styles.menu}
        contentContainerStyle={styles.menuContentContainer}
        showsVerticalScrollIndicator={false}
      >
        {visibleOptions.map((option) => (
          <TouchableOpacity
            key={option.key}
            style={styles.menuItem}
            activeOpacity={0.85}
            onPress={() => navigation.navigate(option.screen)}
          >
            <View style={styles.iconWrapper}>
              <MaterialCommunityIcons
                name={option.icon}
                size={28}
                color="#2563EB"
              />
            </View>
            <View style={styles.menuContent}>
              <Text style={styles.menuLabel}>{option.label}</Text>
              <Text style={styles.menuDescription}>{option.description}</Text>
            </View>
            <MaterialCommunityIcons
              name="chevron-right"
              size={26}
              color="#94A3B8"
            />
          </TouchableOpacity>
        ))}
        {visibleOptions.length === 0 && (
          <View style={styles.emptyState}>
            <MaterialCommunityIcons
              name="shield-lock-outline"
              size={36}
              color="#94A3B8"
            />
            <Text style={styles.emptyStateTitle}>Sem permissões globais</Text>
            <Text style={styles.emptyStateCopy}>
              Entre em contato com um super administrador para solicitar acesso às
              ferramentas globais.
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#E2E8F0",
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 32,
    paddingBottom: 12,
    backgroundColor: "#2563EB",
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
  },
  backButtonText: {
    marginLeft: 8,
    color: "#FFF",
    fontSize: 15,
    fontWeight: "600",
  },
  title: {
    color: "#FFF",
    fontSize: 24,
    fontWeight: "700",
  },
  subtitle: {
    marginTop: 8,
    color: "#E2E8F0",
    fontSize: 14,
    lineHeight: 20,
  },
  scopeHint: {
    marginTop: 10,
    color: "#E2E8F0",
    fontSize: 13,
    fontWeight: "500",
  },
  scopeHintMuted: {
    marginTop: 4,
    color: "#94A3B8",
    fontSize: 12,
  },
  entitySelectorWrapper: {
    marginTop: 18,
    position: "relative",
    zIndex: 10,
  },
  entitySelectorLabel: {
    color: "#E2E8F0",
    fontSize: 13,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  entitySelectorInput: {
    backgroundColor: "rgba(255, 255, 255, 0.12)",
    borderColor: "rgba(255, 255, 255, 0.35)",
  },
  entitySelectorText: {
    color: "#FFF",
  },
  entitySelectorDropdown: {
    borderColor: "#E2E8F0",
  },
  menu: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 24,
  },
  menuContentContainer: {
    paddingBottom: 32,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFF",
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 18,
    marginBottom: 16,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 4,
  },
  iconWrapper: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 16,
  },
  menuContent: {
    flex: 1,
  },
  menuLabel: {
    fontSize: 16,
    fontWeight: "600",
    color: "#0F172A",
  },
  menuDescription: {
    marginTop: 4,
    fontSize: 13,
    color: "#94A3B8",
  },
  emptyState: {
    marginTop: 48,
    paddingHorizontal: 24,
    alignItems: "center",
  },
  emptyStateTitle: {
    marginTop: 16,
    fontSize: 16,
    fontWeight: "600",
    color: "#0F172A",
  },
  emptyStateCopy: {
    marginTop: 8,
    fontSize: 13,
    lineHeight: 18,
    color: "#94A3B8",
    textAlign: "center",
  },
});
