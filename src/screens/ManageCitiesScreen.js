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

const stateLabels = {
  AC: "Acre",
  AL: "Alagoas",
  AM: "Amazonas",
  AP: "Amapá",
  BA: "Bahia",
  CE: "Ceará",
  DF: "Distrito Federal",
  ES: "Espírito Santo",
  GO: "Goiás",
  MA: "Maranhão",
  MG: "Minas Gerais",
  MS: "Mato Grosso do Sul",
  MT: "Mato Grosso",
  PA: "Pará",
  PB: "Paraíba",
  PE: "Pernambuco",
  PI: "Piauí",
  PR: "Paraná",
  RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte",
  RO: "Rondônia",
  RR: "Roraima",
  RS: "Rio Grande do Sul",
  SC: "Santa Catarina",
  SE: "Sergipe",
  SP: "São Paulo",
  TO: "Tocantins",
};

export default function ManageCitiesScreen() {
  const {
    isSuperAdmin,
    currentEntityId,
    entities,
    loadingEntities,
    setCurrentEntity,
    refreshEntities,
  } = useContext(EntityContext);
  const [cities, setCities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [modalVisible, setModalVisible] = useState(false);
  const [formMode, setFormMode] = useState("create");
  const [selectedCity, setSelectedCity] = useState(null);
  const [formData, setFormData] = useState({
    name: "",
    state: "",
    country: "Brasil",
  });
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

  const loadCities = useCallback(
    async ({ silent = false, refreshing: shouldRefresh = false } = {}) => {
      const entityIdForRequest = resolvedEntityId;

      if (isSuperAdmin && !entityIdForRequest) {
        setCities([]);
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
        const response = await api.get("/cities", config);
        const data = extractListData(response, []);
        const filtered = entityIdForRequest
          ? data.filter((item) =>
              matchesCurrentEntity(item, entityIdForRequest, { allowMissing: true })
            )
          : data;
        setCities(filtered);
      } catch (error) {
        console.error("Falha ao carregar cidades", error);
        const message = getApiErrorMessage(
          error,
          "Não foi possível carregar a lista de cidades."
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
    loadCities();
  }, [loadCities]);

  const filteredCities = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return cities;
    return cities.filter((city) => {
      const nameMatch = city.name?.toLowerCase().includes(term);
      const stateMatch = city.state?.toLowerCase().includes(term);
      const countryMatch = city.country?.toLowerCase().includes(term);
      return nameMatch || stateMatch || countryMatch;
    });
  }, [cities, searchTerm]);

  const openCreateModal = () => {
    if (isSuperAdmin && !resolvedEntityId) {
      Alert.alert(
        "Selecione uma entidade",
        "Escolha uma entidade para cadastrar cidades."
      );
      return;
    }
    setFormMode("create");
    setSelectedCity(null);
    setFormData({
      name: "",
      state: "",
      country: "Brasil",
    });
    setFormError("");
    setModalVisible(true);
  };

  const openEditModal = (city) => {
    setFormMode("edit");
    setSelectedCity(city);
    setFormData({
      name: city.name || "",
      state: city.state || "",
      country: city.country || "",
    });
    setFormError("");
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setSelectedCity(null);
    setSaving(false);
    setFormError("");
    setFormData({
      name: "",
      state: "",
      country: "Brasil",
    });
  };

  const handleDeleteCity = (city) => {
    Alert.alert(
      "Excluir cidade",
      `Tem certeza que deseja remover ${city.name || "esta cidade"}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              setDeletingId(city.id);
              const config = {};
              if (resolvedEntityId) {
                config.params = { entity_id: resolvedEntityId };
              }
              await api.delete(`/cities/${city.id}`, config);
              setCities((prev) => prev.filter((item) => item.id !== city.id));
              Alert.alert("Sucesso", "Cidade excluída com sucesso.");
            } catch (error) {
              console.error("Erro ao excluir cidade", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível excluir a cidade.";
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
      setFormError(
        "Selecione uma entidade para cadastrar ou atualizar cidades."
      );
      return;
    }

    const payload = {
      name: formData.name.trim(),
      state: formData.state.trim().toUpperCase(),
      country: formData.country.trim(),
      entity_id: resolvedEntityId,
    };

    if (!payload.name) {
      setFormError("Informe o nome da cidade.");
      return;
    }

    if (!payload.state) {
      setFormError("Informe o estado da cidade.");
      return;
    }

    if (payload.state.length !== 2) {
      setFormError("Utilize a sigla com 2 letras para o estado.");
      return;
    }

    if (!payload.country) {
      setFormError("Informe o país.");
      return;
    }

    setSaving(true);

    try {
      if (formMode === "create") {
        const response = await api.post("/cities", payload);
        const created = extractRecordData(response, payload, ["city"]);
        setCities((prev) => [{ ...payload, ...created, entity_id: resolvedEntityId }, ...prev]);
        Alert.alert("Sucesso", "Cidade cadastrada com sucesso.");
      } else if (selectedCity) {
        const response = await api.put(`/cities/${selectedCity.id}`, payload);
        const updated = extractRecordData(response, {
          ...selectedCity,
          ...payload,
        }, ["city"]);
        setCities((prev) =>
          prev.map((item) => (item.id === selectedCity.id ? { ...item, ...updated } : item))
        );
        Alert.alert("Sucesso", "Cidade atualizada com sucesso.");
      }
      closeModal();
      loadCities({ silent: true });
    } catch (error) {
      console.error("Erro ao salvar cidade", error);
      const message = getApiErrorMessage(
        error,
        formMode === "create"
          ? "Não foi possível cadastrar a cidade."
          : "Não foi possível atualizar a cidade."
      );
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const renderCityItem = ({ item }) => {
    const stateLabel = stateLabels[item.state?.toUpperCase()] || item.state;
    return (
      <View style={styles.cityCard}>
        <View style={styles.cityHeader}>
          <View style={styles.cityTitleWrapper}>
            <Text style={styles.cityName}>{item.name}</Text>
            {!!item.state && (
              <View style={styles.stateBadge}>
                <Text style={styles.stateBadgeText}>{stateLabel || "-"}</Text>
              </View>
            )}
          </View>
          <View style={styles.cityActions}>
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
              onPress={() => handleDeleteCity(item)}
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
        <Text style={styles.cityMeta}>
          {item.country || "País não informado"}
        </Text>
      </View>
    );
  };

  const emptyDescription = useMemo(() => {
    if (isSuperAdmin && !resolvedEntityId) {
      return "Selecione uma entidade para visualizar as cidades.";
    }
    if (resolvedEntityId) {
      const activeEntity =
        availableEntities.find((item) => idsEqual(item?.id ?? item, resolvedEntityId)) ||
        null;
      if (activeEntity?.name) {
        return `Nenhuma cidade cadastrada para ${activeEntity.name}.`;
      }
      return "Nenhuma cidade cadastrada para a entidade selecionada.";
    }
    return "Ajuste a busca ou cadastre uma nova cidade para começar.";
  }, [isSuperAdmin, resolvedEntityId, availableEntities]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Gerenciamento de Cidades</Text>
        <Text style={styles.subtitle}>
          Cadastre, atualize e gerencie as cidades de atuação da sua empresa.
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
            placeholder="Buscar por nome, estado ou país"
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
          <Text style={styles.primaryButtonText}>Nova cidade</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.listContainer}>
        {loading ? (
          <View style={styles.loadingWrapper}>
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={styles.loadingText}>Carregando cidades...</Text>
          </View>
        ) : (
          <FlatList
            data={filteredCities}
            keyExtractor={(item) => String(item.id || item.name)}
            renderItem={renderCityItem}
            contentContainerStyle={
              filteredCities.length === 0 ? styles.emptyListContainer : { paddingBottom: 32 }
            }
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={() => loadCities({ refreshing: true })} />
            }
            ListEmptyComponent={() => (
              <View style={styles.emptyState}>
                <Ionicons name="business-outline" size={48} color="#D3C8F5" />
                <Text style={styles.emptyTitle}>Nenhuma cidade encontrada</Text>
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
                  {formMode === "create" ? "Cadastrar cidade" : "Editar cidade"}
                </Text>
                <TouchableOpacity onPress={closeModal} style={styles.closeButton}>
                  <Ionicons name="close" size={24} color="#2563EB" />
                </TouchableOpacity>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Nome da cidade</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: São Paulo"
                  placeholderTextColor="#94A3B8"
                  value={formData.name}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, name: text }))
                  }
                  autoCapitalize="words"
                />
              </View>

              <View style={styles.row}>
                <View style={[styles.inputGroup, styles.halfInput]}>
                  <Text style={styles.label}>Estado (UF)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Ex: SP"
                    placeholderTextColor="#94A3B8"
                    value={formData.state}
                    onChangeText={(text) =>
                      setFormData((prev) => ({ ...prev, state: text }))
                    }
                    autoCapitalize="characters"
                    maxLength={2}
                  />
                </View>

                <View style={[styles.inputGroup, styles.halfInput]}>
                  <Text style={styles.label}>País</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Ex: Brasil"
                    placeholderTextColor="#94A3B8"
                    value={formData.country}
                    onChangeText={(text) =>
                      setFormData((prev) => ({ ...prev, country: text }))
                    }
                    autoCapitalize="words"
                  />
                </View>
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
                      {formMode === "create" ? "Salvar cidade" : "Atualizar cidade"}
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
  cityCard: {
    backgroundColor: "#E2E8F0",
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  cityHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  cityTitleWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  cityName: {
    fontSize: 17,
    fontWeight: "600",
    color: "#0F172A",
    flexShrink: 1,
  },
  stateBadge: {
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  stateBadgeText: {
    color: "#2563EB",
    fontSize: 13,
    fontWeight: "600",
  },
  cityActions: {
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
  cityMeta: {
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
  row: {
    flexDirection: "row",
    gap: 12,
  },
  halfInput: {
    flex: 1,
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
