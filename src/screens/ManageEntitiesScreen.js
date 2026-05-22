import React, { useContext, useEffect, useMemo, useState } from "react";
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
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import api from "../api/api";
import { EntityContext } from "../contexts/EntityContext";
import { extractListData, extractRecordData, getApiErrorMessage } from "../utils/apiResponse";
import { idsEqual } from "../utils/entity";

const emptyForm = {
  name: "",
  slug: "",
  is_active: true,
};

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const normalizeSlug = (value = "") =>
  String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

const normalizeEntityResponse = (entity = {}) => ({
  ...entity,
  slug: entity?.slug ? String(entity.slug) : "",
  is_active: entity?.is_active !== false,
});

export default function ManageEntitiesScreen() {
  const { currentEntity, refreshEntities, setCurrentEntity } = useContext(EntityContext);
  const [entities, setEntities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [modalVisible, setModalVisible] = useState(false);
  const [formMode, setFormMode] = useState("create");
  const [selectedEntity, setSelectedEntity] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const currentEntityId = currentEntity?.id ?? currentEntity ?? null;

  const loadEntities = async ({ silent = false, refreshing: shouldRefresh = false } = {}) => {
    try {
      if (shouldRefresh) {
        setRefreshing(true);
      } else if (!silent) {
        setLoading(true);
      }
      const response = await api.get("/entities");
      const data = extractListData(response, []);
      setEntities(data.map((item) => normalizeEntityResponse(item)));
    } catch (error) {
      console.error("Falha ao carregar entidades", error);
      const message = getApiErrorMessage(
        error,
        "Nao foi possivel carregar a lista de entidades."
      );
      Alert.alert("Erro", message);
    } finally {
      if (shouldRefresh) {
        setRefreshing(false);
      } else if (!silent) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    loadEntities();
  }, []);

  const filteredEntities = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return entities;

    return entities.filter((entity) => {
      const nameMatch = entity.name?.toLowerCase().includes(term);
      const slugMatch = String(entity.slug || "")
        .toLowerCase()
        .includes(term);
      return nameMatch || slugMatch;
    });
  }, [entities, searchTerm]);

  const openCreateModal = () => {
    setFormMode("create");
    setSelectedEntity(null);
    setFormData(emptyForm);
    setFormError("");
    setModalVisible(true);
  };

  const openEditModal = (entity) => {
    setFormMode("edit");
    setSelectedEntity(entity);
    setFormData({
      name: entity.name || "",
      slug: normalizeSlug(entity.slug || ""),
      is_active: entity.is_active !== false,
    });
    setFormError("");
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setSelectedEntity(null);
    setSaving(false);
    setFormError("");
    setFormData(emptyForm);
  };

  const handleDeleteEntity = (entity) => {
    const entityId = entity?.id ?? entity?.entity_id;
    if (!entityId) {
      Alert.alert("Erro", "Nao foi possivel identificar a entidade selecionada.");
      return;
    }

    Alert.alert(
      "Excluir entidade",
      `Tem certeza que deseja remover ${entity.name || "esta entidade"}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              setDeletingId(entityId);
              await api.delete(`/entities/${entityId}`);
              setEntities((prev) => prev.filter((item) => !idsEqual(item.id, entityId)));
              if (idsEqual(currentEntityId, entityId)) {
                setCurrentEntity(null);
              }
              Alert.alert("Sucesso", "Entidade excluida com sucesso.");
              await refreshEntities();
              await loadEntities({ silent: true });
            } catch (error) {
              console.error("Erro ao excluir entidade", error);
              const message =
                error.response?.data?.message || "Nao foi possivel excluir a entidade.";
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
    const normalizedSlug = normalizeSlug(formData.slug || formData.name);
    const payload = {
      name: formData.name.trim(),
      slug: normalizedSlug,
      is_active: Boolean(formData.is_active),
    };

    if (!payload.name) {
      setFormError("Informe o nome da entidade.");
      return;
    }

    if (payload.name.length < 3) {
      setFormError("O nome deve conter ao menos 3 caracteres.");
      return;
    }

    if (!payload.slug) {
      setFormError("Informe o slug da entidade.");
      return;
    }

    if (!slugPattern.test(payload.slug)) {
      setFormError(
        "Slug invalido. Use letras minusculas, numeros e hifen (ex: operacao-norte)."
      );
      return;
    }

    setSaving(true);

    try {
      if (formMode === "create") {
        const response = await api.post("/entities", payload);
        const created = extractRecordData(response, payload, ["entity"]);
        const entityResult = normalizeEntityResponse({
          ...payload,
          ...created,
        });
        setEntities((prev) => [entityResult, ...prev]);
        Alert.alert("Sucesso", "Entidade cadastrada com sucesso.");
        closeModal();
        await loadEntities({ silent: true });
        await refreshEntities();
      } else if (selectedEntity) {
        const response = await api.put(`/entities/${selectedEntity.id}`, payload);
        const updatedPayload = extractRecordData(response, {}, ["entity"]);
        const updatedEntity = normalizeEntityResponse({
          ...selectedEntity,
          ...payload,
          ...updatedPayload,
        });
        setEntities((prev) =>
          prev.map((item) =>
            idsEqual(item.id, selectedEntity.id) ? updatedEntity : item
          )
        );
        Alert.alert("Sucesso", "Entidade atualizada com sucesso.");
        if (idsEqual(currentEntityId, selectedEntity.id)) {
          setCurrentEntity(updatedEntity);
        }
        closeModal();
        await loadEntities({ silent: true });
        await refreshEntities();
      }
    } catch (error) {
      console.error("Erro ao salvar entidade", error);
      const message = getApiErrorMessage(
        error,
        formMode === "create"
          ? "Nao foi possivel cadastrar a entidade."
          : "Nao foi possivel atualizar a entidade."
      );
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const renderEntityItem = ({ item }) => {
    const entityId = item.id ?? item.entity_id ?? null;
    const isCurrent = currentEntityId != null && idsEqual(entityId, currentEntityId);

    return (
      <View style={styles.entityCard}>
        <View style={styles.entityHeader}>
          <View style={styles.entityTitleWrapper}>
            <View style={styles.entityIcon}>
              <MaterialCommunityIcons name="domain" size={22} color="#2563EB" />
            </View>
            <View style={styles.entityInfo}>
              <Text style={styles.entityName}>{item.name || "Entidade sem nome"}</Text>
              <View style={styles.metaRow}>
                <View style={styles.slugBadge}>
                  <Text style={styles.slugBadgeText}>
                    {item.slug || "slug nao informado"}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    item.is_active === false && styles.statusBadgeInactive,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusBadgeText,
                      item.is_active === false && styles.statusBadgeTextInactive,
                    ]}
                  >
                    {item.is_active === false ? "Inativa" : "Ativa"}
                  </Text>
                </View>
              </View>
            </View>
          </View>
          <View style={styles.entityActions}>
            {isCurrent && (
              <View style={styles.currentBadge}>
                <Text style={styles.currentBadgeText}>Atual</Text>
              </View>
            )}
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
              onPress={() => handleDeleteEntity(item)}
              accessibilityRole="button"
              accessibilityLabel={`Excluir ${item.name}`}
              disabled={deletingId === entityId}
            >
              {deletingId === entityId ? (
                <ActivityIndicator size="small" color="#DC2626" />
              ) : (
                <MaterialCommunityIcons name="trash-can-outline" size={22} color="#DC2626" />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Gerenciamento de Entidades</Text>
        <Text style={styles.subtitle}>
          Cadastre, edite e acompanhe as entidades disponiveis na plataforma.
        </Text>
      </View>

      <View style={styles.actionsBar}>
        <View style={styles.searchContainer}>
          <Ionicons name="search" size={18} color="#94A3B8" />
          <TextInput
            style={styles.searchInput}
            placeholder="Buscar por nome ou slug"
            placeholderTextColor="#94A3B8"
            value={searchTerm}
            onChangeText={setSearchTerm}
            autoCapitalize="none"
          />
        </View>

        <TouchableOpacity style={styles.primaryButton} onPress={openCreateModal}>
          <Ionicons name="add-circle-outline" size={20} color="#FFF" />
          <Text style={styles.primaryButtonText}>Nova entidade</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.listContainer}>
        {loading ? (
          <View style={styles.loadingWrapper}>
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={styles.loadingText}>Carregando entidades...</Text>
          </View>
        ) : (
          <FlatList
            data={filteredEntities}
            keyExtractor={(item) => String(item.id || item.name)}
            renderItem={renderEntityItem}
            contentContainerStyle={
              filteredEntities.length === 0 ? styles.emptyListContainer : { paddingBottom: 32 }
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadEntities({ refreshing: true })}
              />
            }
            ListEmptyComponent={() => (
              <View style={styles.emptyState}>
                <MaterialCommunityIcons name="domain-off" size={48} color="#D3C8F5" />
                <Text style={styles.emptyTitle}>Nenhuma entidade encontrada</Text>
                <Text style={styles.emptyDescription}>
                  Ajuste a busca ou cadastre uma nova entidade para comecar.
                </Text>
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
                  {formMode === "create" ? "Cadastrar entidade" : "Editar entidade"}
                </Text>
                <TouchableOpacity onPress={closeModal} style={styles.closeButton}>
                  <Ionicons name="close" size={24} color="#2563EB" />
                </TouchableOpacity>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Nome da entidade</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: Operacao Norte"
                  placeholderTextColor="#94A3B8"
                  value={formData.name}
                  onChangeText={(text) => setFormData((prev) => ({ ...prev, name: text }))}
                  autoCapitalize="words"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Slug</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: operacao-norte"
                  placeholderTextColor="#94A3B8"
                  value={formData.slug}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, slug: normalizeSlug(text) }))
                  }
                  autoCapitalize="none"
                />
              </View>

              <View style={styles.switchRow}>
                <Text style={styles.label}>Entidade ativa</Text>
                <Switch
                  value={Boolean(formData.is_active)}
                  onValueChange={(value) =>
                    setFormData((prev) => ({ ...prev, is_active: value }))
                  }
                  trackColor={{ false: "#94A3B8", true: "#2563EB" }}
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
                      {formMode === "create" ? "Salvar entidade" : "Atualizar entidade"}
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
  entityCard: {
    backgroundColor: "#E2E8F0",
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  entityHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  entityTitleWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  entityIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
  },
  entityInfo: {
    flex: 1,
  },
  entityName: {
    fontSize: 17,
    fontWeight: "600",
    color: "#0F172A",
    flexShrink: 1,
  },
  metaRow: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  slugBadge: {
    backgroundColor: "#E2E8F0",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  slugBadgeText: {
    color: "#2563EB",
    fontSize: 12,
    fontWeight: "600",
  },
  statusBadge: {
    backgroundColor: "#EAF7EE",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusBadgeInactive: {
    backgroundColor: "#FDE8EE",
  },
  statusBadgeText: {
    color: "#22C55E",
    fontSize: 12,
    fontWeight: "600",
  },
  statusBadgeTextInactive: {
    color: "#DC2626",
  },
  entityActions: {
    flexDirection: "row",
    alignItems: "center",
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
  currentBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
    marginRight: 6,
  },
  currentBadgeText: {
    fontSize: 12,
    color: "#2563EB",
    fontWeight: "600",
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
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#94A3B8",
    paddingHorizontal: 14,
    fontSize: 15,
    color: "#0F172A",
    backgroundColor: "#E2E8F0",
    paddingTop: 12,
    paddingBottom: 12,
  },
  switchRow: {
    marginBottom: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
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

