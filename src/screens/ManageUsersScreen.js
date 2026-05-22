import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  SafeAreaView,
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  Modal,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import api from "../api/api";
import { AuthContext } from "../contexts/AuthContext";
import { EntityContext } from "../contexts/EntityContext";
import EntitySelector from "../components/EntitySelector";
import { extractListData, extractRecordData, getApiErrorMessage } from "../utils/apiResponse";
import { idsEqual } from "../utils/entity";

const SUPER_ADMIN_ENTITY_SLUG = "super-admin";

const roleLabels = {
  SUPER_ADMIN: "Super administrador",
  ADMIN: "Administrador",
  DRIVER: "Motorista",
  MECHANIC: "Mecânico",
};

const roleOptions = [
  { value: "ADMIN", label: "Administrador" },
  { value: "DRIVER", label: "Motorista" },
  { value: "MECHANIC", label: "Mecânico" },
];

const roleStyles = {
  SUPER_ADMIN: { bg: "#FFF0E5", text: "#C15A00" },
  ADMIN: { bg: "#FCE8EE", text: "#DC2626" },
  DRIVER: { bg: "#E2E8F0", text: "#2563EB" },
  MECHANIC: { bg: "#EAF7EE", text: "#22C55E" },
  DEFAULT: { bg: "#E2E8F0", text: "#2563EB" },
};

export default function ManageUsersScreen() {
  const { entityId: authEntityId } = useContext(AuthContext);
  const {
    isSuperAdmin,
    currentEntity,
    entities,
    loadingEntities,
    setCurrentEntity,
    refreshEntities,
  } = useContext(EntityContext);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [modalVisible, setModalVisible] = useState(false);
  const [formMode, setFormMode] = useState("create");
  const [selectedUser, setSelectedUser] = useState(null);
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    role: "DRIVER",
    password: "",
    password_confirmation: "",
    entity_id: null,
    company_id: null,
  });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const derivedEntityId = useMemo(() => {
    const contextId = currentEntity?.id ?? currentEntity ?? null;
    return contextId ?? authEntityId ?? null;
  }, [currentEntity, authEntityId]);

  const availableEntities = useMemo(
    () => (Array.isArray(entities) ? entities : []),
    [entities]
  );

  const extractEntityFromUser = useCallback(
    (userLike) => {
      if (!userLike) return null;

      if (userLike.entity && typeof userLike.entity === "object") {
        return userLike.entity;
      }

      if (userLike.entity_data && typeof userLike.entity_data === "object") {
        return userLike.entity_data;
      }

      const candidateId =
        userLike.entity_id ?? userLike.entityId ?? userLike.entity?.id ?? null;
      if (candidateId == null) {
        return null;
      }

      const match = availableEntities.find((entityOption) => {
        if (!entityOption) return false;
        const optionId = entityOption?.id ?? entityOption;
        return idsEqual(optionId, candidateId);
      });

      return match && typeof match === "object" ? match : null;
    },
    [availableEntities]
  );

  const isUserSuperAdmin = useCallback(
    (userLike) => {
      if (!userLike) return false;

      const normalizedRole = userLike.role
        ? String(userLike.role).toUpperCase()
        : null;
      if (normalizedRole !== "ADMIN") {
        return false;
      }

      const entityRecord = extractEntityFromUser(userLike);
      const slugCandidate =
        entityRecord?.slug ??
        userLike?.entity_slug ??
        userLike?.entity?.slug ??
        null;

      if (!slugCandidate) {
        return false;
      }

      return String(slugCandidate).toLowerCase() === SUPER_ADMIN_ENTITY_SLUG;
    },
    [extractEntityFromUser]
  );

  const [selectedEntityId, setSelectedEntityId] = useState(derivedEntityId);

  useEffect(() => {
    if (isSuperAdmin && availableEntities.length === 0) {
      refreshEntities();
    }
  }, [isSuperAdmin, availableEntities, refreshEntities]);

  useEffect(() => {
    if (derivedEntityId == null) {
      setSelectedEntityId((prev) => (prev === null ? prev : null));
      return;
    }
    setSelectedEntityId((prev) => (prev === derivedEntityId ? prev : derivedEntityId));
  }, [derivedEntityId]);

  const selectedEntityOption = useMemo(
    () =>
      availableEntities.find((item) => idsEqual(item?.id ?? item, selectedEntityId)) ||
      null,
    [availableEntities, selectedEntityId]
  );

  const selectedFormEntity = useMemo(
    () =>
      availableEntities.find(
        (item) => idsEqual(item?.id ?? item, formData?.entity_id ?? null)
      ) || null,
    [availableEntities, formData?.entity_id]
  );

  const handleSelectEntity = useCallback(
    (entityOption) => {
      if (!entityOption) return;
      const entityId = entityOption?.id ?? entityOption;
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

  const loadUsers = useCallback(
    async ({ silent = false, refreshing: shouldRefresh = false } = {}) => {
      const entityIdForRequest = isSuperAdmin
        ? selectedEntityId ?? null
        : derivedEntityId ?? null;

      if (isSuperAdmin && !entityIdForRequest) {
        setUsers([]);
        if (shouldRefresh) {
          setRefreshing(false);
        } else if (!silent) {
          setLoading(false);
        }
        return;
      }

      try {
        if (shouldRefresh) {
          setRefreshing(true);
        } else if (!silent) {
          setLoading(true);
        }

        const config = {};
        if (entityIdForRequest) {
          config.params = { entity_id: entityIdForRequest };
        }

        const response = await api.get("/users", config);
        const data = extractListData(response, []);
        setUsers(data);
      } catch (error) {
        console.error("Falha ao carregar usuários", error);
        const message = getApiErrorMessage(
          error,
          "Não foi possível carregar a lista de usuários."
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
    [derivedEntityId, isSuperAdmin, selectedEntityId]
  );

  useEffect(() => {
    if (isSuperAdmin && !selectedEntityId) {
      setUsers([]);
      setLoading(false);
      return;
    }
    loadUsers();
  }, [isSuperAdmin, selectedEntityId, loadUsers]);

  const filteredUsers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return users;
    return users.filter((user) => {
      const nameMatch = user.name?.toLowerCase().includes(term);
      const emailMatch = user.email?.toLowerCase().includes(term);
      const roleMatch =
        user.role?.toLowerCase().includes(term) ||
        (isUserSuperAdmin(user) && "super administrador".includes(term));
      return nameMatch || emailMatch || roleMatch;
    });
  }, [users, searchTerm, isUserSuperAdmin]);

  const openCreateModal = () => {
    setFormMode("create");
    setSelectedUser(null);
    setFormData({
      name: "",
      email: "",
      role: "DRIVER",
      password: "",
      password_confirmation: "",
      entity_id: isSuperAdmin
        ? selectedEntityId ?? derivedEntityId ?? null
        : derivedEntityId ?? null,
      company_id: null,
    });
    setFormError("");
    setModalVisible(true);
  };

  const openEditModal = (user) => {
    if (!isSuperAdmin && isUserSuperAdmin(user)) {
      Alert.alert(
        "Permissão negada",
        "Você não tem permissão para editar um super administrador."
      );
      return;
    }
    setFormMode("edit");
    setSelectedUser(user);
    setFormData({
      name: user.name || "",
      email: user.email || "",
      role: user.role ? String(user.role).toUpperCase() : "DRIVER",
      password: "",
      password_confirmation: "",
      entity_id:
        user.entity_id ??
        user.entity?.id ??
        (isSuperAdmin ? selectedEntityId ?? derivedEntityId ?? null : derivedEntityId ?? null),
      company_id: user.company_id ?? user.company?.id ?? null,
    });
    setFormError("");
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setSelectedUser(null);
    setSaving(false);
    setFormError("");
    setFormData({
      name: "",
      email: "",
      role: "DRIVER",
      password: "",
      password_confirmation: "",
      entity_id: isSuperAdmin
        ? selectedEntityId ?? derivedEntityId ?? null
        : derivedEntityId ?? null,
      company_id: null,
    });
  };

  const handleDeleteUser = (user) => {
    if (!isSuperAdmin && isUserSuperAdmin(user)) {
      Alert.alert(
        "Permissão negada",
        "Você não tem permissão para excluir um super administrador."
      );
      return;
    }
    Alert.alert(
      "Excluir usuário",
      `Tem certeza que deseja remover ${user.name || "este usuário"}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              setDeletingId(user.id);
              const entityIdForRequest = isSuperAdmin
                ? selectedEntityId ?? null
                : derivedEntityId ?? null;
              const config = {};
              if (entityIdForRequest) {
                config.params = { entity_id: entityIdForRequest };
              }
              await api.delete(`/users/${user.id}`, config);
              setUsers((prev) => prev.filter((item) => item.id !== user.id));
              Alert.alert("Sucesso", "Usuário excluído com sucesso.");
            } catch (error) {
              console.error("Erro ao excluir usuário", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível excluir o usuário.";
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
    const payload = {
      name: formData.name.trim(),
      email: formData.email.trim(),
      role: formData.role ? String(formData.role).toUpperCase() : null,
    };

    const resolvedEntityId = isSuperAdmin
      ? formData.entity_id
      : derivedEntityId ?? selectedEntityId ?? null;

    if (isSuperAdmin && !resolvedEntityId) {
      setFormError("Selecione uma entidade para o usuário.");
      return;
    }

    if (resolvedEntityId) {
      payload.entity_id = resolvedEntityId;
    }

    if (formData.company_id !== undefined) {
      payload.company_id = formData.company_id ?? null;
    }

    const payloadWithEntity = {
      ...payload,
      entity_id: resolvedEntityId ?? payload.entity_id ?? null,
    };

    if (!payload.name) {
      setFormError("Informe o nome do usuário.");
      return;
    }
    if (!payload.email) {
      setFormError("Informe o e-mail do usuário.");
      return;
    }
    if (!payload.role) {
      setFormError("Selecione um nível de acesso.");
      return;
    }
    if (formMode === "create" && !formData.password.trim()) {
      setFormError("Defina uma senha para o novo usuário.");
      return;
    }
    if (formData.password !== formData.password_confirmation) {
      setFormError("As senhas informadas não conferem.");
      return;
    }

    if (!isSuperAdmin && isUserSuperAdmin(payloadWithEntity)) {
      setFormError("Você não tem permissão para definir um super administrador.");
      return;
    }

    if (!isSuperAdmin && selectedUser && isUserSuperAdmin(selectedUser)) {
      setFormError("Você não tem permissão para alterar um super administrador.");
      return;
    }

    if (formData.password.trim()) {
      payload.password = formData.password;
      payload.password_confirmation = formData.password_confirmation;
    }

    try {
      setSaving(true);
      let response;
      if (formMode === "create") {
        response = await api.post("/users", payload);
      } else if (selectedUser) {
        response = await api.put(`/users/${selectedUser.id}`, payload);
      }

      const responseData = extractRecordData(response, null, ["user"]);
      if (formMode === "create") {
        if (responseData && typeof responseData === "object") {
          setUsers((prev) => [responseData, ...prev]);
        } else {
          // fallback para recarregar lista completa
          await loadUsers({ silent: true });
        }
        Alert.alert("Sucesso", "Usuário cadastrado com sucesso.");
      } else if (selectedUser) {
        if (responseData && typeof responseData === "object") {
          setUsers((prev) =>
            prev.map((item) =>
              item.id === selectedUser.id ? { ...item, ...responseData } : item
            )
          );
        } else {
          setUsers((prev) =>
            prev.map((item) =>
              item.id === selectedUser.id ? { ...item, ...payload } : item
            )
          );
        }
        Alert.alert("Sucesso", "Usuário atualizado com sucesso.");
      }

      closeModal();
    } catch (error) {
      console.error("Erro ao salvar usuário", error);
      const message = getApiErrorMessage(
        error,
        "Não foi possível salvar o usuário. Verifique os dados e tente novamente."
      );
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const renderUser = ({ item }) => {
    const isSuperAdminUser = isUserSuperAdmin(item);
    const normalizedRole = item.role
      ? String(item.role).toUpperCase()
      : null;
    const badgeKey = isSuperAdminUser ? "SUPER_ADMIN" : normalizedRole;
    const { bg, text } = roleStyles[badgeKey] || roleStyles.DEFAULT;
    const labelKey = isSuperAdminUser ? "SUPER_ADMIN" : normalizedRole;
    const roleLabel =
      roleLabels[labelKey] || item.role || "Nível não informado";
    const canManageUser = isSuperAdmin || !isSuperAdminUser;
    return (
      <View style={styles.userCard}>
        <View style={styles.userInfo}>
          <View style={styles.userHeader}>
            <Text style={styles.userName}>{item.name || "Sem nome"}</Text>
            <View style={[styles.roleBadge, { backgroundColor: bg }]}>
              <Text style={[styles.roleText, { color: text }]}>
                {roleLabel}
              </Text>
            </View>
          </View>
          <Text style={styles.userEmail}>{item.email || "Sem e-mail"}</Text>
        </View>
        <View style={styles.actions}>
          <TouchableOpacity
            style={[
              styles.actionButton,
              styles.editButton,
              !canManageUser && styles.actionButtonDisabled,
            ]}
            onPress={() => openEditModal(item)}
            disabled={!canManageUser}
            activeOpacity={canManageUser ? 0.7 : 1}
          >
            <Ionicons name="create-outline" size={20} color="#2563EB" />
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.actionButton,
              styles.deleteButton,
              (deletingId === item.id || !canManageUser) &&
                styles.actionButtonDisabled,
            ]}
            onPress={() => handleDeleteUser(item)}
            disabled={deletingId === item.id || !canManageUser}
            activeOpacity={deletingId === item.id || !canManageUser ? 1 : 0.7}
          >
            {deletingId === item.id ? (
              <ActivityIndicator size="small" color="#DC2626" />
            ) : (
              <Ionicons name="trash-outline" size={20} color="#DC2626" />
            )}
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Gerenciar Usuários</Text>
        <Text style={styles.subtitle}>
          Cadastre novos colaboradores, ajuste níveis de acesso e mantenha o time atualizado.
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

      <View style={styles.searchSection}>
        <View style={styles.searchInputWrapper}>
          <Ionicons name="search" size={20} color="#94A3B8" style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Buscar por nome, e-mail ou nível"
            placeholderTextColor="#94A3B8"
            value={searchTerm}
            onChangeText={setSearchTerm}
            autoCorrect={false}
          />
          {searchTerm.length > 0 && (
            <TouchableOpacity onPress={() => setSearchTerm("")}> 
              <Ionicons name="close-circle" size={20} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          style={[
            styles.addButton,
            isSuperAdmin && !selectedEntityId && styles.addButtonDisabled,
          ]}
          onPress={openCreateModal}
          disabled={isSuperAdmin && !selectedEntityId}
        >
          <Ionicons name="person-add-outline" size={20} color="#FFF" />
          <Text style={styles.addButtonText}>Novo usuário</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.listContainer}>
        {loading ? (
          <View style={styles.loader}>
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={styles.loaderText}>Carregando usuários...</Text>
          </View>
        ) : (
          <FlatList
            data={filteredUsers}
            keyExtractor={(item) => String(item.id)}
            renderItem={renderUser}
            contentContainerStyle={
              filteredUsers.length === 0 ? styles.emptyList : styles.usersList
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadUsers({ refreshing: true })}
                tintColor="#2563EB"
                colors={["#2563EB"]}
              />
            }
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <MaterialCommunityIcons
                  name="account-search"
                  size={48}
                  color="#94A3B8"
                />
                <Text style={styles.emptyTitle}>Nenhum usuário encontrado</Text>
                <Text style={styles.emptyDescription}>
                  Ajuste a busca ou cadastre um novo usuário para começar.
                </Text>
              </View>
            }
          />
        )}
      </View>

      <Modal
        visible={modalVisible}
        animationType="slide"
        transparent
        onRequestClose={closeModal}
      >
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView
            style={styles.modalFlex}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <ScrollView
              contentContainerStyle={styles.modalScroll}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.modalContent}>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>
                    {formMode === "create" ? "Cadastrar usuário" : "Editar usuário"}
                  </Text>
                  <TouchableOpacity onPress={closeModal} disabled={saving}>
                    <Ionicons name="close" size={24} color="#94A3B8" />
                  </TouchableOpacity>
                </View>
                <Text style={styles.modalSubtitle}>
                  Preencha os dados abaixo para {formMode === "create" ? "adicionar" : "atualizar"} um membro da equipe.
                </Text>

                {formError ? <Text style={styles.errorText}>{formError}</Text> : null}

                <Text style={styles.inputLabel}>Nome completo</Text>
                <TextInput
                  style={styles.input}
                  value={formData.name}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, name: text }))
                  }
                  placeholder="Ex: João Silva"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="words"
                  autoCorrect={false}
                />

                <Text style={styles.inputLabel}>E-mail</Text>
                <TextInput
                  style={styles.input}
                  value={formData.email}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, email: text.trim() }))
                  }
                  placeholder="Ex: joao@empresa.com"
                  placeholderTextColor="#94A3B8"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                {isSuperAdmin && (
                  <>
                    <Text style={styles.inputLabel}>Entidade</Text>
                    <EntitySelector
                      entities={availableEntities}
                      selectedEntity={selectedFormEntity}
                      onSelectEntity={(entityOption) => {
                        if (!entityOption) return;
                        const entityId = entityOption?.id ?? entityOption ?? null;
                        setFormData((prev) => ({
                          ...prev,
                          entity_id: entityId,
                        }));
                      }}
                      loading={loadingEntities}
                      inputContainerStyle={styles.modalEntitySelectorInput}
                      dropdownStyle={styles.modalEntitySelectorDropdown}
                    />
                  </>
                )}

                <Text style={styles.inputLabel}>Nível de acesso</Text>
                <View style={styles.rolesRow}>
                  {roleOptions.map((option) => {
                    const value = String(option.value).toUpperCase();
                    const selected = formData.role === value;
                    return (
                      <TouchableOpacity
                        key={option.value}
                        style={[
                          styles.roleOption,
                          selected && styles.roleOptionSelected,
                        ]}
                        onPress={() =>
                          setFormData((prev) => ({ ...prev, role: value }))
                        }
                        activeOpacity={0.85}
                      >
                        <Text
                          style={[
                            styles.roleOptionText,
                            selected && styles.roleOptionTextSelected,
                          ]}
                        >
                          {option.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.inputLabel}>Senha</Text>
                <TextInput
                  style={styles.input}
                  value={formData.password}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, password: text }))
                  }
                  placeholder={
                    formMode === "create"
                      ? "Defina uma senha temporária"
                      : "Informe para alterar a senha"
                  }
                  placeholderTextColor="#94A3B8"
                  secureTextEntry
                  autoCapitalize="none"
                />

                <Text style={styles.inputLabel}>Confirmar senha</Text>
                <TextInput
                  style={styles.input}
                  value={formData.password_confirmation}
                  onChangeText={(text) =>
                    setFormData((prev) => ({
                      ...prev,
                      password_confirmation: text,
                    }))
                  }
                  placeholder="Repita a senha"
                  placeholderTextColor="#94A3B8"
                  secureTextEntry
                  autoCapitalize="none"
                />
                <Text style={styles.helperText}>
                  {formMode === "create"
                    ? "A senha é obrigatória para novos usuários."
                    : "Preencha os campos de senha apenas se desejar alterá-la."}
                </Text>

                <View style={styles.modalActions}>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.cancelButton]}
                    onPress={closeModal}
                    disabled={saving}
                  >
                    <Text style={[styles.modalButtonText, styles.cancelButtonText]}>
                      Cancelar
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.saveButton]}
                    onPress={handleSubmit}
                    disabled={saving}
                  >
                    {saving ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Text style={styles.modalButtonText}>
                        {formMode === "create" ? "Cadastrar" : "Salvar"}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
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
  },
  header: {
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 20,
    backgroundColor: "#2563EB",
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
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
  searchSection: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 24,
    marginTop: 20,
    marginBottom: 20,
  },
  entityFilter: {
    paddingHorizontal: 24,
    marginTop: 8,
    marginBottom: 12,
  },
  entityFilterLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 8,
  },
  entitySelectorInput: {
    backgroundColor: "#FFF",
    borderColor: "#E2E8F0",
  },
  entitySelectorDropdown: {
    borderColor: "#E2E8F0",
  },
  searchInputWrapper: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFF",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: "#0F172A",
  },
  addButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#2563EB",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    marginLeft: 12,
  },
  addButtonDisabled: {
    opacity: 0.5,
  },
  addButtonText: {
    marginLeft: 8,
    color: "#FFF",
    fontSize: 14,
    fontWeight: "600",
  },
  listContainer: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 12,
  },
  usersList: {
    paddingBottom: 40,
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 48,
  },
  userCard: {
    backgroundColor: "#FFF",
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 3,
    flexDirection: "row",
    alignItems: "center",
  },
  userInfo: {
    flex: 1,
  },
  userHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 6,
  },
  userName: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: "#0F172A",
  },
  roleBadge: {
    borderRadius: 12,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  roleText: {
    fontSize: 12,
    fontWeight: "600",
  },
  userEmail: {
    fontSize: 13,
    color: "#94A3B8",
  },
  actions: {
    flexDirection: "row",
    marginLeft: 12,
  },
  actionButtonDisabled: {
    opacity: 0.4,
  },
  actionButton: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#E2E8F0",
  },
  editButton: {
    backgroundColor: "#E2E8F0",
  },
  deleteButton: {
    backgroundColor: "#FDE8EE",
    marginLeft: 8,
  },
  loader: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loaderText: {
    marginTop: 12,
    color: "#94A3B8",
  },
  emptyState: {
    alignItems: "center",
    paddingHorizontal: 16,
  },
  emptyTitle: {
    marginTop: 16,
    fontSize: 16,
    fontWeight: "600",
    color: "#0F172A",
  },
  emptyDescription: {
    marginTop: 6,
    fontSize: 13,
    color: "#94A3B8",
    textAlign: "center",
    lineHeight: 18,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.35)",
    justifyContent: "center",
    padding: 24,
  },
  modalFlex: {
    flex: 1,
    justifyContent: "center",
  },
  modalScroll: {
    flexGrow: 1,
    justifyContent: "center",
  },
  modalContent: {
    backgroundColor: "#FFF",
    borderRadius: 20,
    padding: 24,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 5,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  modalSubtitle: {
    marginTop: 6,
    marginBottom: 16,
    fontSize: 13,
    color: "#94A3B8",
    lineHeight: 18,
  },
  errorText: {
    backgroundColor: "#FDE8EE",
    color: "#DC2626",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 12,
    fontSize: 13,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 6,
    marginTop: 8,
  },
  input: {
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: "#0F172A",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  rolesRow: {
    flexDirection: "row",
    marginVertical: 12,
    justifyContent: "space-between",
  },
  roleOption: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    alignItems: "center",
    backgroundColor: "#FFF",
    marginHorizontal: 4,
  },
  roleOptionSelected: {
    backgroundColor: "#2563EB",
    borderColor: "#2563EB",
  },
  roleOptionDisabled: {
    opacity: 0.4,
  },
  roleOptionText: {
    color: "#94A3B8",
    fontSize: 13,
    fontWeight: "600",
  },
  roleOptionTextSelected: {
    color: "#FFF",
  },
  roleOptionTextDisabled: {
    color: "#94A3B8",
  },
  helperText: {
    marginTop: 4,
    fontSize: 12,
    color: "#94A3B8",
  },
  modalEntitySelectorInput: {
    backgroundColor: "#FFF",
    borderColor: "#E2E8F0",
  },
  modalEntitySelectorDropdown: {
    borderColor: "#E2E8F0",
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: 20,
  },
  modalButton: {
    paddingVertical: 14,
    paddingHorizontal: 22,
    borderRadius: 12,
  },
  cancelButton: {
    backgroundColor: "#E2E8F0",
  },
  cancelButtonText: {
    color: "#2563EB",
  },
  saveButton: {
    backgroundColor: "#2563EB",
    marginLeft: 12,
  },
  modalButtonText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#FFF",
  },
});
