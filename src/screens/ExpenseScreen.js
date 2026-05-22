import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFocusEffect } from "@react-navigation/native";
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
import DatePickerField from "../components/DatePickerField";
import VehicleAutocompleteInput from "../components/VehicleAutocompleteInput";
import api from "../api/api";
import { cacheService, CacheKeys } from "../services/cache";
import { EntityContext } from "../contexts/EntityContext";
import { useSync } from "../contexts/SyncContext";
import { syncReferenceData } from "../services/offlineData/syncReferenceData";
import { appendEntityParam, matchesCurrentEntity, requireEntitySelection } from "../utils/entity";

const PER_PAGE = 15;

const emptyForm = {
  vehicle_id: "",
  type: "",
  amount: "",
  expense_date: "",
  description: "",
};

const formatCurrency = (value) => {
  if (value == null) return "-";
  const amount = Number(value);
  if (Number.isNaN(amount)) return String(value);
  return amount.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
};

const formatDate = (value) => {
  if (!value) return "-";
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString("pt-BR");
  }
  return value;
};

const parseNumber = (value) => {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const normalized = value.replace(/\./g, "").replace(",", ".");
    const parsed = Number(normalized);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
};

export default function ExpenseScreen({ navigation }) {
  const { currentEntity, currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const { enqueueSubmission, online, queues, removeEntry } = useSync();
  const [expenses, setExpenses] = useState([]);
  const [pagination, setPagination] = useState({
    current_page: 1,
    last_page: 1,
    total: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [vehicles, setVehicles] = useState([]);
  const vehicleLabelMap = useMemo(() => {
    const map = new Map();
    vehicles.forEach((vehicle) => {
      if (vehicle?.id != null) {
        map.set(vehicle.id, vehicle.label);
      }
    });
    return map;
  }, [vehicles]);

  const expenseQueue = Array.isArray(queues?.expense) ? queues.expense : [];
  const handledSentEntriesRef = useRef(new Set());

  const queueExpenses = useMemo(() => {
    if (!expenseQueue.length) return [];

    const normalizeId = (value) => {
      if (value == null) return null;
      const parsed = Number(value);
      return Number.isNaN(parsed) ? value : parsed;
    };

    const scoped = expenseQueue.filter((entry) => {
      if (!entry?.payload || entry.status === "sent") return false;

      const entryEntityId =
        entry.meta?.entityId ??
        entry.payload?.entity_id ??
        entry.payload?.entityId ??
        null;

      if (isSuperAdmin) {
        if (currentEntityId == null) return true;
        if (entryEntityId == null) return true;
        return Number(entryEntityId) === Number(currentEntityId);
      }

      if (currentEntityId != null && entryEntityId != null) {
        return Number(entryEntityId) === Number(currentEntityId);
      }

      return true;
    });

    const filteredByVehicle = scoped.filter((entry) => {
      if (vehicleFilterId == null) return true;
      const entryVehicleId =
        entry.payload?.vehicle_id ?? entry.payload?.vehicleId ?? null;
      if (entryVehicleId == null) return false;
      return Number(entryVehicleId) === Number(vehicleFilterId);
    });

    const mapped = filteredByVehicle.map((entry) => {
      const payload = entry.payload || {};
      const queueVehicleId = normalizeId(
        payload.vehicle_id ?? payload.vehicleId ?? payload.vehicle
      );
      const queueAmount =
        payload.amount ?? payload.value ?? payload.total ?? payload.total_amount;
      const queueDate =
        payload.expense_date ??
        payload.expenseDate ??
        payload.date ??
        payload.expense_at ??
        "";

      return {
        ...payload,
        vehicle_id: queueVehicleId,
        amount: queueAmount,
        expense_date: queueDate,
        description: payload.description ?? payload.notes ?? payload.memo ?? "",
        __queueEntryId: entry.id,
        __queueStatus: entry.status,
        __queueError: entry.lastError,
        __queueCreatedAt: entry.createdAt,
        __isOffline: true,
      };
    });

    mapped.sort((a, b) => {
      const aTime = a.__queueCreatedAt ? new Date(a.__queueCreatedAt).getTime() : 0;
      const bTime = b.__queueCreatedAt ? new Date(b.__queueCreatedAt).getTime() : 0;
      return bTime - aTime;
    });

    return mapped;
  }, [
    expenseQueue,
    isSuperAdmin,
    currentEntityId,
    vehicleFilterId,
  ]);

  const combinedExpenses = useMemo(
    () => [...queueExpenses, ...expenses],
    [queueExpenses, expenses]
  );

  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);
  const entityLabel = useMemo(() => {
    if (!currentEntity) {
      return currentEntityId ? `Entidade #${currentEntityId}` : null;
    }
    const candidates = [
      currentEntity.name,
      currentEntity.fantasy_name,
      currentEntity.social_name,
      currentEntity.description,
    ];
    const name = candidates.find(
      (value) => typeof value === "string" && value.trim().length > 0
    );
    return name || (currentEntityId ? `Entidade #${currentEntityId}` : null);
  }, [currentEntity, currentEntityId]);

  const [vehicleFilterQuery, setVehicleFilterQuery] = useState("");
  const [vehicleFilterId, setVehicleFilterId] = useState(null);

  const [modalVisible, setModalVisible] = useState(false);
  const [formData, setFormData] = useState({ ...emptyForm });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const [formVehicleQuery, setFormVehicleQuery] = useState("");

  const normalizeVehicleList = useCallback(
    (list) => {
      if (!Array.isArray(list)) {
        return [];
      }

      const scoped = isSuperAdmin
        ? list.filter((vehicle) =>
            matchesCurrentEntity(vehicle, currentEntityId, { allowMissing: true })
          )
        : list;

      const normalized = [];
      scoped.forEach((vehicle) => {
        if (vehicle?.id == null) {
          return;
        }

        const label =
          vehicle.plate?.toUpperCase?.() || vehicle.alias || `Veículo #${vehicle.id}`;
        normalized.push({
          id: vehicle.id,
          plate: vehicle.plate?.toUpperCase?.() || "",
          alias: vehicle.alias || "",
          label,
          entity_id: vehicle.entity_id ?? vehicle.entityId ?? null,
          raw: vehicle,
        });
      });

      normalized.sort((a, b) => a.label.localeCompare(b.label));
      return normalized;
    },
    [isSuperAdmin, currentEntityId]
  );

  const loadExpenses = useCallback(
    async ({
      page = 1,
      append = false,
      silent = false,
      refreshing: shouldRefresh = false,
      vehicleId,
    } = {}) => {
      try {
      if (requireEntity) {
        if (shouldRefresh) setRefreshing(false);
        if (append) setLoadingMore(false);
        if (!silent) setLoading(false);
        setExpenses([]);
        setPagination({ current_page: 1, last_page: 1, total: 0 });
        return;
      }

      if (shouldRefresh) {
        setRefreshing(true);
      } else if (append) {
        setLoadingMore(true);
      } else if (!silent) {
        setLoading(true);
      }

      const filterValue =
        vehicleId !== undefined ? vehicleId : vehicleFilterId;
      const vehicleParam =
        filterValue == null || filterValue === ""
          ? undefined
          : Number(filterValue);

      const response = await api.get("/expenses/paginated", {
        params: appendEntityParam(
          {
            page,
            per_page: PER_PAGE,
            vehicle_id: vehicleParam,
          },
          isSuperAdmin,
          currentEntityId
        ),
      });

      const payload = response.data || {};
      const items = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload)
        ? payload
        : [];

      const scopedItems = isSuperAdmin
        ? items.filter((expense) => matchesCurrentEntity(expense, currentEntityId))
        : items;

      setExpenses((prev) => {
        const nextList = append ? [...prev, ...scopedItems] : scopedItems;
        setPagination({
          current_page: payload.current_page || page,
          last_page: payload.last_page || page,
          total:
            typeof payload.total === "number"
              ? payload.total
              : nextList.length,
        });
        return nextList;
      });
    } catch (error) {
      console.error("Falha ao carregar despesas", error);
      const message =
        error.response?.data?.message ||
        "Não foi possível carregar a lista de despesas.";
      Alert.alert("Erro", message);
    } finally {
      if (shouldRefresh) {
        setRefreshing(false);
      } else if (append) {
        setLoadingMore(false);
      } else if (!silent) {
        setLoading(false);
      }
    }
    },
    [
      vehicleFilterId,
      requireEntity,
      isSuperAdmin,
      currentEntityId,
    ]
  );

  useEffect(() => {
    let active = true;

    if (requireEntity) {
      setVehicles([]);
      setVehiclesLoading(false);
      return () => {
        active = false;
      };
    }

    setVehiclesLoading(true);
    const scope = currentEntityId ?? null;

    const applyVehicles = (value) => {
      if (!active) return;
      const normalized = normalizeVehicleList(value);
      setVehicles(normalized);
      setVehiclesLoading(false);
    };

    (async () => {
      try {
        const cached = await cacheService.getScoped(
          CacheKeys.VEHICLES,
          scope,
          []
        );
        applyVehicles(cached);
      } catch (error) {
        console.warn("Falha ao carregar veículos do cache", error);
        if (active) {
          setVehicles([]);
          setVehiclesLoading(false);
        }
      }
    })();

    let unsubscribe = () => {};
    try {
      unsubscribe = cacheService.subscribeScoped(
        CacheKeys.VEHICLES,
        scope,
        applyVehicles
      );
    } catch (error) {
      console.warn("Falha ao inscrever veículos no cache", error);
    }

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [
    requireEntity,
    currentEntityId,
    normalizeVehicleList,
  ]);

  useFocusEffect(
    useCallback(() => {
      if (requireEntity || !online) {
        return undefined;
      }

      syncReferenceData({ entityId: currentEntityId }).catch((error) => {
        console.warn("Falha ao sincronizar veículos para despesas", error);
      });

      return undefined;
    }, [requireEntity, online, currentEntityId])
  );

  useEffect(() => {
    loadExpenses({ page: 1 });
  }, [loadExpenses]);

  useEffect(() => {
    if (!expenseQueue.length) return;

    const pendingSent = expenseQueue.filter(
      (entry) => entry?.status === "sent" && !handledSentEntriesRef.current.has(entry.id)
    );

    if (!pendingSent.length) return;

    pendingSent.forEach((entry) => {
      handledSentEntriesRef.current.add(entry.id);
    });

    loadExpenses({ page: 1 });
  }, [expenseQueue, loadExpenses]);

  useEffect(() => {
    if (requireEntity) {
      setModalVisible(false);
      setFormError("");
    }
  }, [requireEntity]);

  const applyVehicleFilter = () => {
    if (requireEntity) return;
    if (vehicleFilterId != null) {
      loadExpenses({ page: 1, vehicleId: vehicleFilterId });
      return;
    }

    const search = vehicleFilterQuery.trim().toLowerCase();
    if (search) {
      const match = vehicles.find((vehicle) =>
        vehicle.label.toLowerCase().includes(search) ||
        vehicle.plate.toLowerCase().includes(search) ||
        String(vehicle.id).toLowerCase().includes(search)
      );
      if (match) {
        setVehicleFilterQuery(match.label);
        setVehicleFilterId(match.id);
        loadExpenses({ page: 1, vehicleId: match.id });
      } else {
        Alert.alert(
          "Veículo não encontrado",
          "Selecione um veículo válido para aplicar o filtro."
        );
      }
      return;
    }

    loadExpenses({ page: 1, vehicleId: null });
  };

  const clearVehicleFilter = () => {
    if (requireEntity) return;
    setVehicleFilterQuery("");
    setVehicleFilterId(null);
    loadExpenses({ page: 1, vehicleId: null });
  };

  const hasMore = useMemo(
    () => pagination.current_page < pagination.last_page,
    [pagination]
  );

  const openModal = () => {
    if (requireEntity) return;
    setFormData({ ...emptyForm });
    setFormError("");
    setFormVehicleQuery("");
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setFormError("");
    setFormData({ ...emptyForm });
    setFormVehicleQuery("");
  };

  const handleSubmit = async () => {
    if (requireEntity) {
      setFormError("Selecione a entidade para registrar despesas.");
      return;
    }

    const payload = {
      vehicle_id: formData.vehicle_id ? Number(formData.vehicle_id) : null,
      type: formData.type.trim(),
      amount: parseNumber(formData.amount),
      expense_date: formData.expense_date.trim(),
      description: formData.description.trim() || undefined,
    };

    if (!payload.vehicle_id) {
      setFormError("Selecione o veículo.");
      return;
    }

    const selectedVehicleInfo = vehicles.find(
      (vehicle) => vehicle.id === payload.vehicle_id
    );
    if (
      isSuperAdmin &&
      (!selectedVehicleInfo ||
        !matchesCurrentEntity(selectedVehicleInfo.raw || selectedVehicleInfo, currentEntityId))
    ) {
      setFormError("Selecione um veículo da entidade atual.");
      return;
    }
    if (!payload.type) {
      setFormError("Informe o tipo da despesa.");
      return;
    }
    if (payload.amount == null) {
      setFormError("Informe um valor válido.");
      return;
    }
    if (!payload.expense_date) {
      setFormError("Selecione a data da despesa.");
      return;
    }

    try {
      setSaving(true);
      if (isSuperAdmin && currentEntityId) {
        payload.entity_id = currentEntityId;
      }

      const entry = await enqueueSubmission("expense", {
        payload,
        meta: {
          includeEntity: Boolean(isSuperAdmin && currentEntityId),
          entityId: currentEntityId,
        },
      });

      const status = entry?.status;

      if (status === "sent") {
        Alert.alert("Sucesso", "Despesa registrada com sucesso.");
        closeModal();
        loadExpenses({ page: 1 });
        return;
      }

      if (status === "pending" || status === "sending") {
        Alert.alert(
          "Envio pendente",
          online
            ? "A despesa foi salva e será enviada em instantes."
            : "Sem conexão no momento. A despesa será enviada automaticamente quando a internet retornar."
        );
        closeModal();
        return;
      }

      if (status === "error") {
        const message =
          entry?.lastError ||
          "A despesa foi salva, mas ocorreu um erro no envio. Ela será reenviada automaticamente.";
        Alert.alert("Envio não concluído", message);
        return;
      }

      Alert.alert(
        "Fila atualizada",
        "A despesa foi salva para sincronização offline."
      );
      closeModal();
    } catch (error) {
      console.error("Erro ao salvar despesa", error);
      const message =
        error.response?.data?.message ||
        "Não foi possível salvar a despesa. Verifique os dados informados.";
      Alert.alert("Erro", message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (expense) => {
    if (!expense) return;

    if (expense.__isOffline && expense.__queueEntryId) {
      Alert.alert(
        "Remover despesa",
        "Esta despesa ainda não foi enviada. Deseja removê-la da fila de envio?",
        [
          { text: "Cancelar", style: "cancel" },
          {
            text: "Remover",
            style: "destructive",
            onPress: async () => {
              try {
                await removeEntry("expense", expense.__queueEntryId);
                Alert.alert(
                  "Removida",
                  "A despesa foi removida da fila de envio."
                );
              } catch (error) {
                console.error("Erro ao remover despesa offline", error);
                const message =
                  error?.message || "Não foi possível remover a despesa local.";
                Alert.alert("Erro", message);
              }
            },
          },
        ]
      );
      return;
    }

    if (!expense?.id) return;
    Alert.alert(
      "Remover despesa",
      "Tem certeza que deseja remover esta despesa?",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Remover",
          style: "destructive",
          onPress: async () => {
            try {
              await api.delete(`/expenses/${expense.id}`, {
                params: appendEntityParam({}, isSuperAdmin, currentEntityId),
              });
              setExpenses((prev) => prev.filter((item) => item.id !== expense.id));
              Alert.alert("Sucesso", "Despesa removida.");
            } catch (error) {
              console.error("Erro ao remover despesa", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível remover a despesa.";
              Alert.alert("Erro", message);
            }
          },
        },
      ]
    );
  };

  const renderItem = ({ item }) => {
    const vehicleLabel = vehicleLabelMap.get(item.vehicle_id);
    const vehicleInfo = vehicleLabel
      ? vehicleLabel
      : item.vehicle_id != null
      ? `#${item.vehicle_id}`
      : "Não informado";
    const queueStatus = item.__queueStatus;
    const queueError = item.__queueError;
    const statusStyles = [styles.cardStatus];
    let statusLabel = null;

    if (queueStatus === "pending" || queueStatus === "sending") {
      statusStyles.push(styles.cardStatusPending);
      statusLabel = "Aguardando envio";
    } else if (queueStatus === "error") {
      statusStyles.push(styles.cardStatusError);
      statusLabel = queueError
        ? `Erro no envio: ${queueError}`
        : "Erro ao enviar. Será reenviado automaticamente.";
    }

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardIconWrapper}>
            <MaterialCommunityIcons
              name="cash-register"
              size={24}
              color="#2563EB"
            />
          </View>
          <View style={styles.cardHeaderText}>
            <Text style={styles.cardTitle}>{item.type || "Despesa"}</Text>
            <Text style={styles.cardSubtitle}>
              Veículo: {vehicleInfo}
            </Text>
          </View>
          <TouchableOpacity onPress={() => handleDelete(item)}>
            <Ionicons name="trash-outline" size={22} color="#DC2626" />
          </TouchableOpacity>
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.cardAmount}>{formatCurrency(item.amount)}</Text>
          <Text style={styles.cardInfo}>Data: {formatDate(item.expense_date)}</Text>
          {item.description ? (
            <Text style={styles.cardInfo}>Descrição: {item.description}</Text>
          ) : null}
          {statusLabel ? <Text style={statusStyles}>{statusLabel}</Text> : null}
        </View>
      </View>
    );
  };

  const renderFooter = () => {
    if (!loadingMore) return null;
    return (
      <View style={styles.loadingMore}>
        <ActivityIndicator color="#2563EB" />
      </View>
    );
  };

  const emptyComponent = () => {
    if (loading) return null;
    return (
      <View style={styles.emptyState}>
        <MaterialCommunityIcons
          name="file-question"
          size={48}
          color="#94A3B8"
        />
        <Text style={styles.emptyText}>
          {requireEntity
            ? "Selecione uma entidade para exibir as despesas."
            : "Nenhuma despesa encontrada."}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation?.goBack?.()}
        >
          <Ionicons name="chevron-back" size={26} color="#2563EB" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Despesas</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity
            style={[styles.headerButton, requireEntity && styles.headerButtonDisabled]}
            onPress={() => {
              if (requireEntity) return;
              openModal();
            }}
            disabled={requireEntity}
          >
            <Ionicons name="add-circle-outline" size={28} color="#2563EB" />
          </TouchableOpacity>
        </View>
      </View>

      {isSuperAdmin ? (
        <View style={styles.entityNotice}>
          <Text style={styles.entityNoticeText}>
            {requireEntity
              ? "Selecione uma entidade para visualizar e registrar despesas."
              : `Entidade atual: ${entityLabel || `#${currentEntityId}`}`}
          </Text>
        </View>
      ) : null}

      <View style={styles.filters}>
        <Text style={styles.summaryText}>
          Total de registros: {(pagination.total || 0) + queueExpenses.length}
        </Text>
        <View style={styles.filterField}>
          <Text style={styles.filterLabel}>Filtrar por veículo</Text>
          <View style={styles.filterRow}>
            <VehicleAutocompleteInput
              data={vehicles}
              query={vehicleFilterQuery}
              onQueryChange={(text) => {
                if (requireEntity) return;
                setVehicleFilterQuery(text);
                setVehicleFilterId(null);
              }}
              onSelect={(vehicle) => {
                if (requireEntity) return;
                setVehicleFilterQuery(vehicle.label);
                setVehicleFilterId(vehicle.id);
                loadExpenses({ page: 1, vehicleId: vehicle.id });
              }}
              placeholder="Digite a placa do veículo"
              containerStyle={styles.filterAutocomplete}
              inputStyle={styles.filterInput}
              disabled={requireEntity}
            />
            <TouchableOpacity
              style={[styles.filterButton, requireEntity && styles.filterButtonDisabled]}
              onPress={applyVehicleFilter}
              disabled={requireEntity}
            >
              <Text style={styles.filterButtonText}>Aplicar</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.filterButton,
                styles.filterReset,
                requireEntity && styles.filterButtonDisabled,
              ]}
              onPress={clearVehicleFilter}
              disabled={requireEntity}
            >
              <Text style={[styles.filterButtonText, styles.filterResetText]}>
                Limpar
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {loading && !refreshing ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color="#2563EB" />
        </View>
      ) : (
        <FlatList
          data={combinedExpenses}
          keyExtractor={(item, index) => {
            if (item?.__queueEntryId) return `queue-${item.__queueEntryId}`;
            if (item?.id != null) return String(item.id);
            return `expense-${index}`;
          }}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadExpenses({ page: 1, refreshing: true })}
              colors={["#2563EB"]}
            />
          }
          onEndReached={() => {
            if (hasMore && !loadingMore) {
              loadExpenses({
                page: (pagination.current_page || 1) + 1,
                append: true,
                silent: true,
              });
            }
          }}
          onEndReachedThreshold={0.2}
          ListFooterComponent={renderFooter}
          ListEmptyComponent={emptyComponent}
        />
      )}

      <Modal visible={modalVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.modalContainer}
          >
            <ScrollView
              contentContainerStyle={styles.modalContent}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Nova despesa</Text>
                <TouchableOpacity onPress={closeModal}>
                  <Ionicons name="close" size={28} color="#333" />
                </TouchableOpacity>
              </View>

              <Text style={styles.inputLabel}>Veículo</Text>
              <VehicleAutocompleteInput
                data={vehicles}
                query={formVehicleQuery}
                onQueryChange={(text) => {
                  if (requireEntity) return;
                  setFormVehicleQuery(text);
                  setFormData((prev) => ({ ...prev, vehicle_id: "" }));
                }}
                onSelect={(vehicle) => {
                  if (requireEntity) return;
                  setFormVehicleQuery(vehicle.label);
                  setFormData((prev) => ({
                    ...prev,
                    vehicle_id: String(vehicle.id),
                  }));
                }}
                placeholder="Selecione o veículo"
                containerStyle={styles.modalAutocomplete}
                inputStyle={styles.input}
                disabled={requireEntity}
              />
              {vehiclesLoading && (
                <Text style={styles.helperText}>
                  Carregando veículos para referência...
                </Text>
              )}

              <Text style={styles.inputLabel}>Tipo</Text>
              <TextInput
                style={styles.input}
                value={formData.type}
                onChangeText={(text) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, type: text }))
                }
                placeholder="Ex.: manutenção, pedágio"
                editable={!requireEntity}
              />

              <Text style={styles.inputLabel}>Valor</Text>
              <TextInput
                style={styles.input}
                value={formData.amount}
                onChangeText={(text) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, amount: text }))
                }
                keyboardType="decimal-pad"
                placeholder="Ex.: 250,75"
                editable={!requireEntity}
              />

              <Text style={styles.inputLabel}>Data</Text>
              <DatePickerField
                value={formData.expense_date}
                onChange={(date) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, expense_date: date }))
                }
                placeholder="Selecione a data"
                disabled={requireEntity}
              />

              <Text style={styles.inputLabel}>Descrição (opcional)</Text>
              <TextInput
                style={[styles.input, styles.inputMultiline]}
                value={formData.description}
                onChangeText={(text) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, description: text }))
                }
                placeholder="Detalhes adicionais"
                multiline
                editable={!requireEntity}
              />

              {formError ? <Text style={styles.formError}>{formError}</Text> : null}

              <TouchableOpacity
                style={[
                  styles.submitButton,
                  (saving || requireEntity) && styles.submitButtonDisabled,
                ]}
                onPress={handleSubmit}
                disabled={saving || requireEntity}
              >
                {saving ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.submitButtonText}>Salvar</Text>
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
    backgroundColor: "#0F172A",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#FFF",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E2E8F0",
  },
  backButton: {
    padding: 8,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#0F172A",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  headerButton: {
    marginLeft: 8,
  },
  headerButtonDisabled: { opacity: 0.5 },
  entityNotice: {
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    backgroundColor: "#E2E8F0",
    borderRadius: 10,
    padding: 10,
  },
  entityNoticeText: {
    color: "#94A3B8",
    textAlign: "center",
    fontSize: 13,
  },
  filters: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    overflow: "visible",
  },
  summaryText: {
    fontSize: 13,
    color: "#94A3B8",
    marginBottom: 8,
  },
  filterField: {
    marginBottom: 12,
    overflow: "visible",
  },
  filterLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 6,
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    overflow: "visible",
  },
  filterAutocomplete: {
    flex: 1,
    marginRight: 8,
    zIndex: 40,
  },
  filterInput: {
    backgroundColor: "#FFF",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  filterButton: {
    backgroundColor: "#2563EB",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  filterButtonDisabled: { opacity: 0.5 },
  filterButtonText: {
    color: "#FFF",
    fontWeight: "600",
  },
  filterReset: {
    backgroundColor: "#E2E8F0",
    marginLeft: 6,
  },
  filterResetText: {
    color: "#2563EB",
  },
  loader: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    padding: 16,
  },
  card: {
    backgroundColor: "#FFF",
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  cardIconWrapper: {
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    padding: 10,
    marginRight: 12,
  },
  cardHeaderText: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0F172A",
  },
  cardSubtitle: {
    fontSize: 13,
    color: "#94A3B8",
    marginTop: 2,
  },
  cardBody: {
    paddingLeft: 2,
  },
  cardAmount: {
    fontSize: 18,
    fontWeight: "700",
    color: "#2563EB",
    marginBottom: 6,
  },
  cardInfo: {
    fontSize: 13,
    color: "#94A3B8",
    marginTop: 2,
  },
  cardStatus: {
    fontSize: 12,
    fontWeight: "600",
    marginTop: 6,
    color: "#94A3B8",
  },
  cardStatusPending: {
    color: "#D97706",
  },
  cardStatusError: {
    color: "#DC2626",
  },
  loadingMore: {
    paddingVertical: 16,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 64,
  },
  emptyText: {
    marginTop: 12,
    color: "#94A3B8",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.3)",
    justifyContent: "flex-end",
  },
  modalContainer: {
    backgroundColor: "#FFF",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: "90%",
  },
  modalContent: {
    padding: 24,
    overflow: "visible",
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  inputMultiline: {
    height: 90,
    textAlignVertical: "top",
  },
  helperText: {
    fontSize: 12,
    color: "#94A3B8",
    marginTop: 4,
  },
  modalAutocomplete: {
    width: "100%",
    zIndex: 30,
  },
  formError: {
    color: "#DC2626",
    marginTop: 12,
    fontWeight: "600",
  },
  submitButton: {
    backgroundColor: "#2563EB",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 24,
  },
  submitButtonDisabled: {
    opacity: 0.7,
  },
  submitButtonText: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "700",
  },
});
