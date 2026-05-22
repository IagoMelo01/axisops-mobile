import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import api from "../api/api";
import { EntityContext } from "../contexts/EntityContext";
import EntitySelector from "../components/EntitySelector";
import { extractListData, extractRecordData, getApiErrorMessage } from "../utils/apiResponse";
import { idsEqual, matchesCurrentEntity } from "../utils/entity";

const emptyForm = {
  name: "",
  tax_id: "",
  address: "",
};

const formatTaxId = (value = "") => {
  const digits = value.replace(/\D/g, "").slice(0, 14);
  const part1 = digits.slice(0, 2);
  const part2 = digits.slice(2, 5);
  const part3 = digits.slice(5, 8);
  const part4 = digits.slice(8, 12);
  const part5 = digits.slice(12, 14);

  let formatted = part1;
  if (part2) formatted += `.${part2}`;
  if (part3) formatted += `.${part3}`;
  if (part4) formatted += `/${part4}`;
  if (part5) formatted += `-${part5}`;
  return formatted;
};

const normalizeTaxId = (value = "") => value.replace(/\D/g, "");

export default function ManageCompaniesScreen() {
  const {
    isSuperAdmin,
    currentEntityId,
    entities,
    loadingEntities,
    setCurrentEntity,
    refreshEntities,
  } = useContext(EntityContext);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [modalVisible, setModalVisible] = useState(false);
  const [formMode, setFormMode] = useState("create");
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const availableEntities = useMemo(
    () => (Array.isArray(entities) ? entities : []),
    [entities]
  );

  const [selectedEntityId, setSelectedEntityId] = useState(
    currentEntityId ?? null
  );

  useEffect(() => {
    if (isSuperAdmin && availableEntities.length === 0 && !loadingEntities) {
      refreshEntities();
    }
  }, [isSuperAdmin, availableEntities, refreshEntities, loadingEntities]);

  useEffect(() => {
    setSelectedEntityId((prev) =>
      prev === currentEntityId ? prev : currentEntityId ?? null
    );
  }, [currentEntityId]);

  const resolvedEntityId = useMemo(() => {
    if (isSuperAdmin) {
      return selectedEntityId ?? currentEntityId ?? null;
    }
    return currentEntityId;
  }, [isSuperAdmin, selectedEntityId, currentEntityId]);

  const selectedEntityOption = useMemo(
    () =>
      availableEntities.find((item) => idsEqual(item?.id ?? item, resolvedEntityId)) ||
      null,
    [availableEntities, resolvedEntityId]
  );

  const handleSelectEntity = useCallback(
    (entityOption) => {
      if (!entityOption) return;
      const entityId = entityOption?.id ?? entityOption ?? null;
      setSelectedEntityId(entityId);
      const normalizedOption =
        typeof entityOption === "object"
          ? entityOption
          : availableEntities.find((item) => idsEqual(item?.id ?? item, entityId)) || {
              id: entityId,
            };
      setCurrentEntity(normalizedOption);
    },
    [availableEntities, setCurrentEntity]
  );

  const loadCompanies = useCallback(
    async ({
      silent = false,
      refreshing: shouldRefresh = false,
    } = {}) => {
      const entityIdForRequest = resolvedEntityId;

      if (isSuperAdmin && !entityIdForRequest) {
        setCompanies([]);
        if (shouldRefresh) {
          setRefreshing(false);
        } else if (!silent) {
          setLoading(false);
        }
        return;
      }

      const config = {};
      if (entityIdForRequest) {
        config.params = { entity_id: entityIdForRequest };
      }

      try {
        if (shouldRefresh) {
          setRefreshing(true);
        } else if (!silent) {
          setLoading(true);
        }
        const response = await api.get("/companies", config);
        const data = extractListData(response, []);
        const filtered = entityIdForRequest
          ? data.filter((item) =>
              matchesCurrentEntity(item, entityIdForRequest, { allowMissing: true })
            )
          : data;
        setCompanies(filtered);
      } catch (error) {
        console.error("Falha ao carregar empresas", error);
        const message = getApiErrorMessage(
          error,
          "Não foi possível carregar a lista de empresas."
        );
        Alert.alert("Erro", message);
      } finally {
        if (shouldRefresh) {
          setRefreshing(false);
        } else if (!silent) {
          setLoading(false);
        }
      }
    },
    [isSuperAdmin, resolvedEntityId]
  );

  useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);

  const filteredCompanies = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return companies;

    return companies.filter((company) => {
      const nameMatch = company.name?.toLowerCase().includes(term);
      const taxMatch = company.tax_id?.toLowerCase().includes(term);
      const addressMatch = company.address?.toLowerCase().includes(term);
      return nameMatch || taxMatch || addressMatch;
    });
  }, [companies, searchTerm]);

  const openCreateModal = () => {
    if (isSuperAdmin && !resolvedEntityId) {
      Alert.alert(
        "Selecione uma entidade",
        "Escolha uma entidade para cadastrar empresas."
      );
      return;
    }
    setFormMode("create");
    setSelectedCompany(null);
    setFormData(emptyForm);
    setFormError("");
    setModalVisible(true);
  };

  const openEditModal = (company) => {
    setFormMode("edit");
    setSelectedCompany(company);
    setFormData({
      name: company.name || "",
      tax_id: formatTaxId(company.tax_id || ""),
      address: company.address || "",
    });
    setFormError("");
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setSelectedCompany(null);
    setSaving(false);
    setFormError("");
    setFormData(emptyForm);
  };

  const handleDeleteCompany = (company) => {
    Alert.alert(
      "Excluir empresa",
      `Tem certeza que deseja remover ${company.name || "esta empresa"}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              setDeletingId(company.id);
              const config = {};
              if (resolvedEntityId) {
                config.params = { entity_id: resolvedEntityId };
              }
              await api.delete(`/companies/${company.id}`, config);
              setCompanies((prev) => prev.filter((item) => item.id !== company.id));
              Alert.alert("Sucesso", "Empresa excluída com sucesso.");
            } catch (error) {
              console.error("Erro ao excluir empresa", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível excluir a empresa.";
              Alert.alert("Erro", message);
            } finally {
              setDeletingId(null);
            }
          },
        },
      ]
    );
  };

  const handleSubmit = async () => {
    if (!resolvedEntityId) {
      setFormError("Selecione uma entidade para cadastrar ou atualizar empresas.");
      return;
    }

    const payload = {
      name: formData.name.trim(),
      tax_id: formatTaxId(formData.tax_id),
      entity_id: resolvedEntityId,
    };

    const taxDigits = normalizeTaxId(payload.tax_id);

    if (!payload.name) {
      setFormError("Informe o nome da empresa.");
      return;
    }

    if (!taxDigits) {
      setFormError("Informe o CNPJ da empresa.");
      return;
    }

    if (taxDigits.length !== 14) {
      setFormError("O CNPJ deve conter 14 dígitos.");
      return;
    }

    const address = formData.address.trim();
    if (address) {
      payload.address = address;
    }

    setSaving(true);

    try {
      if (formMode === "create") {
        const response = await api.post("/companies", payload);
        const created = extractRecordData(response, payload, ["company"]);
        setCompanies((prev) => [{ ...payload, ...created, entity_id: resolvedEntityId }, ...prev]);
        Alert.alert("Sucesso", "Empresa cadastrada com sucesso.");
      } else if (selectedCompany) {
        const response = await api.put(`/companies/${selectedCompany.id}`, payload);
        const updated = extractRecordData(response, {
          ...selectedCompany,
          ...payload,
        }, ["company"]);
        setCompanies((prev) =>
          prev.map((item) => (item.id === selectedCompany.id ? { ...item, ...updated } : item))
        );
        Alert.alert("Sucesso", "Empresa atualizada com sucesso.");
      }
      closeModal();
      loadCompanies({ silent: true });
    } catch (error) {
      console.error("Erro ao salvar empresa", error);
      const message = getApiErrorMessage(
        error,
        formMode === "create"
          ? "Não foi possível cadastrar a empresa."
          : "Não foi possível atualizar a empresa."
      );
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const renderCompanyItem = ({ item }) => {
    const formattedTaxId = formatTaxId(item.tax_id || "");
    return (
      <View style={styles.companyCard}>
        <View style={styles.companyHeader}>
          <View style={styles.companyTitleWrapper}>
            <View style={styles.companyIcon}>
              <MaterialCommunityIcons name="office-building" size={22} color="#2563EB" />
            </View>
            <View style={styles.companyInfo}>
              <Text style={styles.companyName}>{item.name || "Empresa sem nome"}</Text>
              <Text style={styles.companyTaxId}>{formattedTaxId || "CNPJ não informado"}</Text>
            </View>
          </View>
          <View style={styles.companyActions}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => openEditModal(item)}
              accessibilityRole="button"
              accessibilityLabel={`Editar ${item.name}`}
            >
              <Ionicons name="create-outline" size={22} color="#2563EB" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => handleDeleteCompany(item)}
              accessibilityRole="button"
              accessibilityLabel={`Excluir ${item.name}`}
              disabled={deletingId === item.id}
            >
              {deletingId === item.id ? (
                <ActivityIndicator size="small" color="#DC2626" />
              ) : (
                <MaterialCommunityIcons name="trash-can-outline" size={22} color="#DC2626" />
              )}
            </TouchableOpacity>
          </View>
        </View>
        <Text style={styles.companyAddress}>
          {item.address?.trim() || "Endereço não informado"}
        </Text>
      </View>
    );
  };

  const emptyDescription = useMemo(() => {
    if (isSuperAdmin && !resolvedEntityId) {
      return "Selecione uma entidade para visualizar as empresas.";
    }
    if (resolvedEntityId) {
      const activeEntity =
        availableEntities.find((item) => idsEqual(item?.id ?? item, resolvedEntityId)) ||
        null;
      if (activeEntity?.name) {
        return `Nenhuma empresa cadastrada para ${activeEntity.name}.`;
      }
      return "Nenhuma empresa cadastrada para a entidade selecionada.";
    }
    return "Ajuste a busca ou cadastre uma nova empresa para começar.";
  }, [isSuperAdmin, resolvedEntityId, availableEntities]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Gerenciamento de Empresas</Text>
        <Text style={styles.subtitle}>
          Cadastre, edite e acompanhe as empresas parceiras da sua operação.
        </Text>
      </View>

      {isSuperAdmin && (
        <View style={styles.entityFilter}>
          <Text style={styles.entityFilterLabel}>Filtrar por entidade</Text>
          <EntitySelector
            entities={availableEntities}
            selectedEntity={selectedEntityOption}
            onSelectEntity={handleSelectEntity}
            loading={loadingEntities}
            inputContainerStyle={styles.entitySelectorInput}
            dropdownStyle={styles.entitySelectorDropdown}
          />
        </View>
      )}

      <View style={styles.actionsBar}>
        <View style={styles.searchContainer}>
          <Ionicons name="search" size={18} color="#94A3B8" />
          <TextInput
            style={styles.searchInput}
            placeholder="Buscar por nome, CNPJ ou endereço"
            placeholderTextColor="#94A3B8"
            value={searchTerm}
            onChangeText={setSearchTerm}
            autoCapitalize="none"
          />
        </View>

        <TouchableOpacity
          style={[
            styles.primaryButton,
            isSuperAdmin && !resolvedEntityId && styles.disabledButton,
          ]}
          onPress={openCreateModal}
          disabled={isSuperAdmin && !resolvedEntityId}
        >
          <Ionicons name="add-circle-outline" size={20} color="#FFF" />
          <Text style={styles.primaryButtonText}>Nova empresa</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.listContainer}>
        {loading ? (
          <View style={styles.loadingWrapper}>
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={styles.loadingText}>Carregando empresas...</Text>
          </View>
        ) : (
          <FlatList
            data={filteredCompanies}
            keyExtractor={(item) => String(item.id || item.tax_id || item.name)}
            renderItem={renderCompanyItem}
            contentContainerStyle={
              filteredCompanies.length === 0 ? styles.emptyListContainer : { paddingBottom: 32 }
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadCompanies({ refreshing: true })}
              />
            }
            ListEmptyComponent={() => (
              <View style={styles.emptyState}>
                <MaterialCommunityIcons name="office-building-outline" size={48} color="#D3C8F5" />
                <Text style={styles.emptyTitle}>Nenhuma empresa encontrada</Text>
                <Text style={styles.emptyDescription}>{emptyDescription}</Text>
              </View>
            )}
          />
        )}
      </View>

      <Modal visible={modalVisible} animationType="slide" transparent onRequestClose={closeModal}>
        <View style={styles.modalBackdrop}>
          <KeyboardAvoidingView
            style={styles.modalContainer}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <ScrollView
              style={styles.modalContent}
              contentContainerStyle={{ paddingBottom: 32 }}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  {formMode === "create" ? "Cadastrar empresa" : "Editar empresa"}
                </Text>
                <TouchableOpacity onPress={closeModal} style={styles.closeButton}>
                  <Ionicons name="close" size={24} color="#2563EB" />
                </TouchableOpacity>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Nome da empresa</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: Minha Empresa"
                  placeholderTextColor="#94A3B8"
                  value={formData.name}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, name: text }))
                  }
                  autoCapitalize="words"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>CNPJ</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: 12.345.678/0001-99"
                  placeholderTextColor="#94A3B8"
                  value={formData.tax_id}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, tax_id: formatTaxId(text) }))
                  }
                  keyboardType="number-pad"
                  maxLength={18}
                  autoCapitalize="none"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Endereço (opcional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: Rua Exemplo, 123"
                  placeholderTextColor="#94A3B8"
                  value={formData.address}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, address: text }))
                  }
                  autoCapitalize="words"
                />
              </View>

              {!!formError && <Text style={styles.errorText}>{formError}</Text>}

              <TouchableOpacity
                style={[styles.primaryButton, styles.saveButton, saving && styles.disabledButton]}
                onPress={handleSubmit}
                disabled={saving}
              >
                {saving ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <>
                    <Ionicons name="save-outline" size={20} color="#FFF" />
                    <Text style={styles.primaryButtonText}>
                      {formMode === "create" ? "Salvar empresa" : "Atualizar empresa"}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#E2E8F0",
    paddingHorizontal: 20,
    paddingTop: 36,
  },
  header: {
    marginBottom: 20,
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    color: "#0F172A",
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 15,
    color: "#94A3B8",
    lineHeight: 22,
  },
  entityFilter: {
    marginBottom: 16,
  },
  entityFilterLabel: {
    fontSize: 14,
    color: "#0F172A",
    fontWeight: "600",
    marginBottom: 8,
  },
  entitySelectorInput: {
    backgroundColor: "#FFF",
    borderColor: "#E2E8F0",
  },
  entitySelectorDropdown: {
    borderColor: "#E2E8F0",
  },
  actionsBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
  },
  searchContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFF",
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 15,
    color: "#0F172A",
  },
  primaryButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#2563EB",
    paddingHorizontal: 18,
    height: 44,
    borderRadius: 12,
    gap: 8,
  },
  primaryButtonText: {
    color: "#FFF",
    fontWeight: "600",
    fontSize: 15,
  },
  listContainer: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 4,
  },
  loadingWrapper: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingVertical: 32,
  },
  loadingText: {
    fontSize: 15,
    color: "#94A3B8",
  },
  companyCard: {
    backgroundColor: "#E2E8F0",
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  companyHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  companyTitleWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  companyIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
  },
  companyInfo: {
    flex: 1,
  },
  companyName: {
    fontSize: 17,
    fontWeight: "600",
    color: "#0F172A",
    flexShrink: 1,
  },
  companyTaxId: {
    marginTop: 2,
    fontSize: 13,
    color: "#94A3B8",
  },
  companyActions: {
    flexDirection: "row",
    gap: 6,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#E2E8F0",
  },
  companyAddress: {
    fontSize: 14,
    color: "#94A3B8",
  },
  emptyListContainer: {
    flexGrow: 1,
    justifyContent: "center",
    paddingVertical: 48,
  },
  emptyState: {
    alignItems: "center",
    gap: 12,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: "#0F172A",
  },
  emptyDescription: {
    fontSize: 14,
    color: "#94A3B8",
    textAlign: "center",
    paddingHorizontal: 24,
    lineHeight: 20,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  modalContainer: {
    backgroundColor: "#FFF",
    borderRadius: 20,
    maxHeight: "90%",
    overflow: "hidden",
  },
  modalContent: {
    paddingHorizontal: 20,
    paddingTop: 24,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#0F172A",
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
  },
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 6,
  },
  input: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#94A3B8",
    paddingHorizontal: 14,
    fontSize: 15,
    color: "#0F172A",
    backgroundColor: "#E2E8F0",
  },
  errorText: {
    color: "#DC2626",
    marginBottom: 16,
    fontSize: 14,
  },
  saveButton: {
    justifyContent: "center",
    marginTop: 12,
  },
  disabledButton: {
    opacity: 0.6,
  },
});
