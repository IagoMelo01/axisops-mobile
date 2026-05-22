import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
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
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import DatePickerField from "../components/DatePickerField";
import VehicleAutocompleteInput from "../components/VehicleAutocompleteInput";
import SyncStatusBanner from "../components/SyncStatusBanner";
import PendingSyncAlert from "../components/PendingSyncAlert";
import api, { STORAGE_BASE_URL } from "../api/api";
import { cacheService, CacheKeys } from "../services/cache";
import { syncReferenceData } from "../services/offlineData/syncReferenceData";
import { normalizeFuelTypes, orderFuelTypes } from "../utils/fuel";
import { EntityContext } from "../contexts/EntityContext";
import { useSync } from "../contexts/SyncContext";
import { appendEntityParam, matchesCurrentEntity, requireEntitySelection } from "../utils/entity";

const PER_PAGE = 15;

const ensureAbsoluteUrl = (value) => {
  if (!value && value !== 0) return null;
  const stringValue = String(value).trim();
  if (!stringValue) return null;
  if (/^https?:\/\//i.test(stringValue)) {
    return stringValue;
  }
  if (stringValue.startsWith("//")) {
    return `https:${stringValue}`;
  }
  const base = STORAGE_BASE_URL.replace(/\/$/, "");
  const cleaned = stringValue
    .replace(/^https?:\/\/[^/]+\/?storage\/?/i, "")
    .replace(/^storage\/?/i, "")
    .replace(/^\//, "");
  return `${base}/${cleaned}`;
};

const firstNonEmpty = (...values) => {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && !value.trim()) continue;
    return value;
  }
  return null;
};

const normalizeRefuelDetails = (payload = {}) => {
  if (!payload || typeof payload !== "object") {
    return {};
  }

  const odometerPhotoUrl = ensureAbsoluteUrl(
    firstNonEmpty(
      payload.odometer_photo_url,
      payload.odometer_photo,
      payload.odometer_photo_path,
      payload.odometerPhotoUrl,
      payload.odometerPhoto,
      payload.odometerPhotoPath
    )
  );

  const receiptPhotoUrl = ensureAbsoluteUrl(
    firstNonEmpty(
      payload.receipt_photo_url,
      payload.receipt_photo,
      payload.receipt_photo_path,
      payload.receiptPhotoUrl,
      payload.receiptPhoto,
      payload.receiptPhotoPath
    )
  );

  const recordedKm = firstNonEmpty(
    payload.recorded_km,
    payload.odometer,
    payload.odometer_km,
    payload.vehicle_odometer,
    payload.vehicleMileage,
    payload.vehicle?.mileage
  );

  return {
    ...payload,
    ...(odometerPhotoUrl ? { odometer_photo_url: odometerPhotoUrl } : {}),
    ...(receiptPhotoUrl ? { receipt_photo_url: receiptPhotoUrl } : {}),
    ...(recordedKm !== null && recordedKm !== undefined
      ? { recorded_km: recordedKm }
      : {}),
    ...(payload.vehicle?.plate && !payload.vehicle_plate
      ? { vehicle_plate: payload.vehicle.plate }
      : {}),
    ...(payload.vehicle?.mileage != null && payload.vehicle_mileage == null
      ? { vehicle_mileage: payload.vehicle.mileage }
      : {}),
  };
};

const emptyForm = {
  vehicle_id: "",
  refueled_at: "",
  litres: "",
  total_amount: "",
  station: "",
  fuel_type: "",
  recorded_km: "",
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

const parseInteger = (value) => {
  if (value == null || value === "") return null;
  const parsed = parseInt(String(value).replace(/[^0-9-]/g, ""), 10);
  return Number.isNaN(parsed) ? null : parsed;
};

const formatLitres = (value) => {
  if (value == null) return "-";
  const litres = Number(value);
  if (Number.isNaN(litres)) return String(value);
  return `${litres.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 3 })} L`;
};

export default function FuelScreen({ navigation }) {
  const { currentEntity, currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const { enqueueSubmission, online } = useSync();
  const [refuels, setRefuels] = useState([]);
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

  const vehicleInfoMap = useMemo(() => {
    const map = new Map();
    vehicles.forEach((vehicle) => {
      if (vehicle?.id != null) {
        map.set(vehicle.id, vehicle);
      }
    });
    return map;
  }, [vehicles]);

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
  const [odometerPhoto, setOdometerPhoto] = useState(null);
  const [receiptPhoto, setReceiptPhoto] = useState(null);

  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const [formVehicleQuery, setFormVehicleQuery] = useState("");
  const [formVehicleDetails, setFormVehicleDetails] = useState(null);

  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [viewLoading, setViewLoading] = useState(false);
  const [refuelDetails, setRefuelDetails] = useState(null);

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
        const fuelTypes = orderFuelTypes(
          normalizeFuelTypes(vehicle.fuel_types || vehicle.fuel_type)
        );
        const mileageNumber = Number(vehicle.mileage);
        const mileage = Number.isFinite(mileageNumber) ? mileageNumber : null;
        const tankNumber = Number(vehicle.tank_capacity);
        const tankCapacity = Number.isFinite(tankNumber) ? tankNumber : null;

        normalized.push({
          id: vehicle.id,
          plate: vehicle.plate?.toUpperCase?.() || "",
          alias: vehicle.alias || "",
          label,
          fuel_types: fuelTypes,
          mileage,
          tank_capacity: tankCapacity,
          entity_id: vehicle.entity_id ?? vehicle.entityId ?? null,
          raw: vehicle,
        });
      });

      normalized.sort((a, b) => a.label.localeCompare(b.label));
      return normalized;
    },
    [isSuperAdmin, currentEntityId]
  );

  const loadRefuels = useCallback(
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
        setRefuels([]);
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

      const response = await api.get("/refuels/paginated", {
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
        ? items.filter((item) => matchesCurrentEntity(item, currentEntityId))
        : items;

      const normalizedItems = scopedItems.map((item) =>
        normalizeRefuelDetails(item)
      );

      setRefuels((prev) => {
        const nextList = append
          ? [...prev, ...normalizedItems]
          : normalizedItems;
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
      console.error("Falha ao carregar abastecimentos", error);
      const message =
        error.response?.data?.message ||
        "Não foi possível carregar a lista de abastecimentos.";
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

  useEffect(() => {
    if (requireEntity) {
      return;
    }

    syncReferenceData({ entityId: currentEntityId }).catch((error) => {
      console.warn("Falha ao sincronizar veículos para abastecimentos", error);
    });
  }, [requireEntity, currentEntityId]);

  useEffect(() => {
    loadRefuels({ page: 1 });
  }, [loadRefuels]);

  useEffect(() => {
    if (requireEntity) {
      setModalVisible(false);
      setFormError("");
      setOdometerPhoto(null);
      setReceiptPhoto(null);
      setFormVehicleDetails(null);
      setViewModalVisible(false);
      setRefuelDetails(null);
    }
  }, [requireEntity]);

  const applyVehicleFilter = () => {
    if (requireEntity) return;
    if (vehicleFilterId != null) {
      loadRefuels({ page: 1, vehicleId: vehicleFilterId });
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
        loadRefuels({ page: 1, vehicleId: match.id });
      } else {
        Alert.alert(
          "Veículo não encontrado",
          "Selecione um veículo válido para aplicar o filtro."
        );
      }
      return;
    }

    loadRefuels({ page: 1, vehicleId: null });
  };

  const clearVehicleFilter = () => {
    if (requireEntity) return;
    setVehicleFilterQuery("");
    setVehicleFilterId(null);
    loadRefuels({ page: 1, vehicleId: null });
  };

  const handleCapturePhoto = async (type) => {
    if (requireEntity) return;
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert(
          "Permissão necessária",
          "Precisamos do acesso à câmera para registrar as fotos do abastecimento."
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        quality: 0.7,
      });

      if (result.canceled) return;

      const rawUri = result.assets?.[0]?.uri || result.uri;
      let processedUri = rawUri;
      if (rawUri) {
        try {
          const manipulated = await ImageManipulator.manipulateAsync(
            rawUri,
            [{ resize: { width: 1280 } }],
            { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG }
          );
          processedUri = manipulated.uri;
        } catch (imageError) {
          console.warn("Falha ao otimizar imagem do abastecimento", imageError);
        }
      }

      if (type === "odometer") {
        setOdometerPhoto(processedUri);
      } else {
        setReceiptPhoto(processedUri);
      }
    } catch (error) {
      console.error("Erro ao capturar foto do abastecimento", error);
      Alert.alert(
        "Erro",
        "Não foi possível acessar a câmera. Tente novamente em instantes."
      );
    }
  };

  const handleRemovePhoto = (type) => {
    if (type === "odometer") {
      setOdometerPhoto(null);
    } else {
      setReceiptPhoto(null);
    }
  };

  const handleSelectFuelOption = (option) => {
    if (requireEntity) return;
    setFormData((prev) => ({
      ...prev,
      fuel_type: prev.fuel_type === option ? "" : option,
    }));
  };

  const closeViewModal = () => {
    setViewModalVisible(false);
    setRefuelDetails(null);
  };

  const openRefuelDetails = async (refuel) => {
    if (!refuel?.id) return;
    if (requireEntity) {
      Alert.alert(
        "Selecione a entidade",
        "Defina a entidade atual para visualizar os detalhes do abastecimento."
      );
      return;
    }
    setViewModalVisible(true);
    setViewLoading(true);
    setRefuelDetails(normalizeRefuelDetails(refuel));
    try {
      const response = await api.get(`/refuels/${refuel.id}`, {
        params: appendEntityParam({}, isSuperAdmin, currentEntityId),
      });
      const data = response.data?.data || response.data || refuel;
      setRefuelDetails(normalizeRefuelDetails(data));
    } catch (error) {
      console.error("Falha ao carregar detalhes do abastecimento", error);
      Alert.alert("Erro", "Não foi possível carregar os detalhes do abastecimento.");
      setViewModalVisible(false);
    } finally {
      setViewLoading(false);
    }
  };

  const hasMore = useMemo(
    () => pagination.current_page < pagination.last_page,
    [pagination]
  );

  const availableFuelOptions = useMemo(
    () => orderFuelTypes(formVehicleDetails?.fuel_types || []),
    [formVehicleDetails]
  );

  const selectedVehicleInfo = useMemo(() => {
    const id = Number(formData.vehicle_id);
    if (!Number.isFinite(id)) {
      return formVehicleDetails;
    }
    if (formVehicleDetails?.id === id) {
      return formVehicleDetails;
    }
    return vehicleInfoMap.get(id) || formVehicleDetails || null;
  }, [formData.vehicle_id, formVehicleDetails, vehicleInfoMap]);

  const detailVehicleLabel = useMemo(() => {
    if (!refuelDetails) return "";
    const inlineLabel =
      vehicleLabelMap.get(refuelDetails.vehicle_id) ||
      refuelDetails.vehicle?.plate ||
      refuelDetails.vehicle_plate;
    if (inlineLabel) return inlineLabel;
    if (refuelDetails.vehicle_id != null) {
      return `#${refuelDetails.vehicle_id}`;
    }
    return "";
  }, [refuelDetails, vehicleLabelMap]);

  const detailData = refuelDetails || {};

  const openModal = () => {
    if (requireEntity) return;
    setFormData({ ...emptyForm });
    setFormError("");
    setFormVehicleQuery("");
    setOdometerPhoto(null);
    setReceiptPhoto(null);
    setFormVehicleDetails(null);
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setFormError("");
    setFormData({ ...emptyForm });
    setFormVehicleQuery("");
    setOdometerPhoto(null);
    setReceiptPhoto(null);
    setFormVehicleDetails(null);
  };

  const handleSubmit = async () => {
    if (requireEntity) {
      setFormError("Selecione a entidade para registrar abastecimentos.");
      return;
    }

    const payload = {
      vehicle_id: formData.vehicle_id ? Number(formData.vehicle_id) : null,
      refueled_at: formData.refueled_at.trim(),
      litres: parseNumber(formData.litres),
      total_amount: parseNumber(formData.total_amount),
      station: formData.station.trim() || undefined,
      fuel_type: formData.fuel_type.trim() || undefined,
      recorded_km: parseInteger(formData.recorded_km) ?? undefined,
    };

    if (!payload.vehicle_id) {
      setFormError("Selecione o veículo.");
      return;
    }
    if (!payload.refueled_at) {
      setFormError("Selecione a data do abastecimento.");
      return;
    }
    if (payload.litres == null || payload.litres <= 0) {
      setFormError("Informe a quantidade de litros abastecidos.");
      return;
    }
    if (payload.total_amount == null || payload.total_amount <= 0) {
      setFormError("Informe o valor total do abastecimento.");
      return;
    }

    const vehicleInfo =
      vehicleInfoMap.get(payload.vehicle_id) || formVehicleDetails || {};
    const resolvedVehicle = vehicleInfo?.raw || vehicleInfo;
    if (
      isSuperAdmin &&
      (!resolvedVehicle ||
        !matchesCurrentEntity(resolvedVehicle, currentEntityId))
    ) {
      setFormError("Selecione um veículo da entidade atual.");
      return;
    }
    const allowedFuelOptions = orderFuelTypes(
      normalizeFuelTypes(vehicleInfo?.fuel_types)
    );

    if (allowedFuelOptions.length) {
      if (!payload.fuel_type) {
        setFormError("Selecione o combustível abastecido.");
        return;
      }
      if (!allowedFuelOptions.includes(payload.fuel_type)) {
        setFormError("Escolha um dos combustíveis permitidos para o veículo.");
        return;
      }
    }

    const vehicleMileage = vehicleInfo?.mileage;
    if (vehicleMileage != null) {
      if (payload.recorded_km == null) {
        setFormError("Informe o hodômetro atual do veículo.");
        return;
      }
      if (payload.recorded_km < vehicleMileage) {
        setFormError("O hodômetro registrado não pode ser menor que o atual do veículo.");
        return;
      }
    }

    const tankCapacity = vehicleInfo?.tank_capacity;
    if (
      tankCapacity != null &&
      payload.litres != null &&
      payload.litres - tankCapacity > 0.0001
    ) {
      setFormError(
        `A quantidade abastecida não pode ultrapassar a capacidade do tanque (${tankCapacity.toLocaleString(
          "pt-BR",
          { minimumFractionDigits: 0, maximumFractionDigits: 1 }
        )} L).`
      );
      return;
    }

    try {
      setSaving(true);

      const attachments = [];
      const pushAttachment = (uri, fieldName, fallbackName) => {
        if (!uri) return;
        attachments.push({
          field: fieldName,
          uri,
          name: fallbackName || `${fieldName}.jpg`,
          mimeType: "image/jpeg",
        });
      };

      pushAttachment(odometerPhoto, "odometer_photo", "odometer.jpg");
      pushAttachment(receiptPhoto, "receipt_photo", "receipt.jpg");

      const entry = await enqueueSubmission("fuel", {
        payload,
        attachments,
        meta: {
          includeEntity: Boolean(isSuperAdmin && currentEntityId),
          entityId: currentEntityId,
        },
      });

      const status = entry?.status;

      if (status === "sent") {
        Alert.alert("Sucesso", "Abastecimento registrado com sucesso.");
        closeModal();
        loadRefuels({ page: 1 });
        return;
      }

      if (status === "pending" || status === "sending") {
        Alert.alert(
          "Envio pendente",
          online
            ? "O registro foi salvo e será enviado em instantes."
            : "Sem conexão no momento. O abastecimento será enviado automaticamente quando a internet retornar."
        );
        closeModal();
        return;
      }

      if (status === "error") {
        const message =
          entry?.lastError ||
          "O registro foi salvo, mas ocorreu um erro no envio. Ele será reenviado automaticamente.";
        Alert.alert("Envio não concluído", message);
        return;
      }

      Alert.alert(
        "Fila atualizada",
        "O registro foi salvo para sincronização offline."
      );
      closeModal();
    } catch (error) {
      console.error("Erro ao salvar abastecimento", error);
      const message =
        error.response?.data?.message ||
        error.message ||
        "Não foi possível salvar o abastecimento.";
      Alert.alert("Erro", message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (refuel) => {
    if (!refuel?.id) return;
    Alert.alert(
      "Remover abastecimento",
      "Tem certeza que deseja remover este abastecimento?",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Remover",
          style: "destructive",
          onPress: async () => {
            try {
              await api.delete(`/refuels/${refuel.id}`, {
                params: appendEntityParam({}, isSuperAdmin, currentEntityId),
              });
              setRefuels((prev) => prev.filter((item) => item.id !== refuel.id));
              Alert.alert("Sucesso", "Abastecimento removido.");
            } catch (error) {
              console.error("Erro ao remover abastecimento", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível remover o abastecimento.";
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

    const litresValue = parseNumber(item.litres);
    const totalValue = parseNumber(item.total_amount);
    const pricePerLitre =
      litresValue != null &&
      totalValue != null &&
      litresValue > 0
        ? totalValue / litresValue
        : null;

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardIconWrapper}>
            <MaterialCommunityIcons name="gas-station" size={24} color="#2563EB" />
          </View>
          <View style={styles.cardHeaderText}>
            <Text style={styles.cardTitle}>Abastecimento</Text>
            <Text style={styles.cardSubtitle}>Veículo: {vehicleInfo}</Text>
          </View>
          <TouchableOpacity
            style={styles.cardActionButton}
            onPress={() => openRefuelDetails(item)}
            accessibilityLabel="Ver detalhes do abastecimento"
          >
            <Ionicons name="eye-outline" size={22} color="#2563EB" />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => handleDelete(item)}>
            <Ionicons name="trash-outline" size={22} color="#DC2626" />
          </TouchableOpacity>
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.cardAmount}>{formatCurrency(item.total_amount)}</Text>
          <Text style={styles.cardInfo}>Data: {formatDate(item.refueled_at)}</Text>
          <Text style={styles.cardInfo}>Litros: {formatLitres(item.litres)}</Text>
          {pricePerLitre ? (
            <Text style={styles.cardInfo}>
              Preço médio: {formatCurrency(pricePerLitre)} / L
            </Text>
          ) : null}
          {item.fuel_type ? (
            <Text style={styles.cardInfo}>Combustível: {item.fuel_type}</Text>
          ) : null}
          {item.station ? (
            <Text style={styles.cardInfo}>Posto: {item.station}</Text>
          ) : null}
          {item.recorded_km != null ? (
            <Text style={styles.cardInfo}>KM registrado: {item.recorded_km}</Text>
          ) : null}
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
        <MaterialCommunityIcons name="file-question" size={48} color="#94A3B8" />
        <Text style={styles.emptyText}>
          {requireEntity
            ? "Selecione uma entidade para exibir os abastecimentos."
            : "Nenhum abastecimento encontrado."}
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
        <Text style={styles.headerTitle}>Abastecimentos</Text>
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
              ? "Selecione uma entidade para visualizar e registrar abastecimentos."
              : `Entidade atual: ${entityLabel || `#${currentEntityId}`}`}
          </Text>
        </View>
      ) : null}

      <View style={styles.syncStatusContainer}>
        <SyncStatusBanner type="fuel" compact />
        <PendingSyncAlert type="fuel" style={styles.pendingAlert} />
      </View>

      <View style={styles.filters}>
        <Text style={styles.summaryText}>
          Total de registros: {pagination.total || 0}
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
                loadRefuels({ page: 1, vehicleId: vehicle.id });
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
          data={refuels}
          keyExtractor={(item, index) =>
            item?.id != null ? String(item.id) : `refuel-${index}`
          }
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadRefuels({ page: 1, refreshing: true })}
              colors={["#2563EB"]}
            />
          }
          onEndReached={() => {
            if (hasMore && !loadingMore) {
              loadRefuels({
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
                <Text style={styles.modalTitle}>Novo abastecimento</Text>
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
                  setFormVehicleDetails(null);
                }}
                onSelect={(vehicle) => {
                  if (requireEntity) return;
                  setFormVehicleQuery(vehicle.label);
                  setFormData((prev) => ({
                    ...prev,
                    vehicle_id: String(vehicle.id),
                    fuel_type:
                      vehicle.fuel_types?.length === 1
                        ? vehicle.fuel_types[0]
                        : "",
                    recorded_km:
                      vehicle.mileage != null && !Number.isNaN(vehicle.mileage)
                        ? String(vehicle.mileage)
                        : prev.recorded_km,
                  }));
                  setFormVehicleDetails(vehicle);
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
              {formVehicleDetails ? (
                <View style={styles.vehicleMetaCard}>
                  <Text style={styles.vehicleMetaTitle}>Informações do veículo</Text>
                  <View style={styles.vehicleMetaRow}>
                    <Text style={styles.vehicleMetaLabel}>KM atual</Text>
                    <Text style={styles.vehicleMetaValue}>
                      {formVehicleDetails.mileage != null
                        ? `${formVehicleDetails.mileage.toLocaleString("pt-BR")} km`
                        : "Não informado"}
                    </Text>
                  </View>
                  <View style={styles.vehicleMetaRow}>
                    <Text style={styles.vehicleMetaLabel}>Tanque</Text>
                    <Text style={styles.vehicleMetaValue}>
                      {formVehicleDetails.tank_capacity != null
                        ? `${formVehicleDetails.tank_capacity.toLocaleString("pt-BR", {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 1,
                          })} L`
                        : "Não informado"}
                    </Text>
                  </View>
                  {formVehicleDetails.fuel_types?.length ? (
                    <View style={[styles.vehicleMetaRow, styles.vehicleMetaFuelRow]}>
                      <Text style={styles.vehicleMetaLabel}>Combustíveis</Text>
                      <View style={styles.vehicleMetaFuelTags}>
                        {formVehicleDetails.fuel_types.map((fuel) => (
                          <View style={styles.vehicleMetaFuelTag} key={`meta-fuel-${fuel}`}>
                            <Text style={styles.vehicleMetaFuelTagText}>{fuel}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}

              <Text style={styles.inputLabel}>Data</Text>
              <DatePickerField
                value={formData.refueled_at}
                onChange={(date) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, refueled_at: date }))
                }
                placeholder="Selecione a data"
                disabled={requireEntity}
              />

              <Text style={styles.inputLabel}>Litros</Text>
              <TextInput
                style={styles.input}
                value={formData.litres}
                onChangeText={(text) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, litres: text }))
                }
                keyboardType="decimal-pad"
                placeholder="Ex.: 60,5"
                editable={!requireEntity}
              />

              <Text style={styles.inputLabel}>Valor total</Text>
              <TextInput
                style={styles.input}
                value={formData.total_amount}
                onChangeText={(text) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, total_amount: text }))
                }
                keyboardType="decimal-pad"
                placeholder="Ex.: 420,00"
                editable={!requireEntity}
              />

              <Text style={styles.inputLabel}>
                {availableFuelOptions.length
                  ? "Combustível abastecido"
                  : "Tipo de combustível (opcional)"}
              </Text>
              {availableFuelOptions.length ? (
                <View style={styles.fuelOptionList}>
                  {availableFuelOptions.map((option) => {
                    const selected = formData.fuel_type === option;
                    return (
                      <TouchableOpacity
                        key={option}
                        style={[
                          styles.fuelOptionChip,
                          selected && styles.fuelOptionChipSelected,
                        ]}
                        onPress={() => handleSelectFuelOption(option)}
                        disabled={requireEntity}
                      >
                        <Ionicons
                          name={selected ? "checkmark-circle" : "ellipse-outline"}
                          size={18}
                          color={selected ? "#FFF" : "#2563EB"}
                        />
                        <Text
                          style={[
                            styles.fuelOptionText,
                            selected && styles.fuelOptionTextSelected,
                          ]}
                        >
                          {option}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                  <TouchableOpacity
                    style={styles.clearFuelButton}
                    onPress={() => handleSelectFuelOption("")}
                    disabled={requireEntity}
                  >
                    <Ionicons name="close-circle" size={18} color="#DC2626" />
                    <Text style={styles.clearFuelButtonText}>Limpar seleção</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TextInput
                  style={styles.input}
                  value={formData.fuel_type}
                  onChangeText={(text) =>
                    !requireEntity &&
                    setFormData((prev) => ({ ...prev, fuel_type: text }))
                  }
                  placeholder="Ex.: Diesel S10"
                  editable={!requireEntity}
                />
              )}

              <Text style={styles.inputLabel}>Posto (opcional)</Text>
              <TextInput
                style={styles.input}
                value={formData.station}
                onChangeText={(text) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, station: text }))
                }
                placeholder="Ex.: Posto Central"
                editable={!requireEntity}
              />

              <Text style={styles.inputLabel}>
                {selectedVehicleInfo?.mileage != null
                  ? "KM registrado *"
                  : "KM registrado (opcional)"}
              </Text>
              <TextInput
                style={styles.input}
                value={formData.recorded_km}
                onChangeText={(text) =>
                  !requireEntity &&
                  setFormData((prev) => ({ ...prev, recorded_km: text }))
                }
                keyboardType="numeric"
                placeholder="Ex.: 105000"
                editable={!requireEntity}
              />
              {selectedVehicleInfo?.mileage != null ? (
                <Text style={styles.helperText}>
                  Hodômetro atual cadastrado: {selectedVehicleInfo.mileage.toLocaleString("pt-BR")} km
                </Text>
              ) : null}

              <Text style={styles.inputLabel}>Foto do hodômetro</Text>
              <View style={styles.attachmentCard}>
                {odometerPhoto ? (
                  <Image source={{ uri: odometerPhoto }} style={styles.attachmentPreview} />
                ) : (
                  <Text style={styles.attachmentPlaceholder}>
                    Capture a leitura do hodômetro após o abastecimento.
                  </Text>
                )}
                <View style={styles.attachmentActions}>
                  <TouchableOpacity
                    style={[
                      styles.attachmentButton,
                      requireEntity && styles.attachmentButtonDisabled,
                    ]}
                    onPress={() => handleCapturePhoto("odometer")}
                    activeOpacity={0.85}
                    disabled={requireEntity}
                  >
                    <Ionicons name="camera" size={18} color="#2563EB" />
                    <Text style={styles.attachmentButtonText}>
                      {odometerPhoto ? "Refazer foto" : "Capturar foto"}
                    </Text>
                  </TouchableOpacity>
                  {odometerPhoto ? (
                    <TouchableOpacity
                      style={styles.attachmentRemove}
                      onPress={() => handleRemovePhoto("odometer")}
                      accessibilityLabel="Remover foto do hodômetro"
                    >
                      <Ionicons name="trash-outline" size={20} color="#DC2626" />
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>

              <Text style={styles.inputLabel}>Foto do cupom fiscal</Text>
              <View style={styles.attachmentCard}>
                {receiptPhoto ? (
                  <Image source={{ uri: receiptPhoto }} style={styles.attachmentPreview} />
                ) : (
                  <Text style={styles.attachmentPlaceholder}>
                    Registre o comprovante do abastecimento para manter o histórico.
                  </Text>
                )}
                <View style={styles.attachmentActions}>
                  <TouchableOpacity
                    style={[
                      styles.attachmentButton,
                      requireEntity && styles.attachmentButtonDisabled,
                    ]}
                    onPress={() => handleCapturePhoto("receipt")}
                    activeOpacity={0.85}
                    disabled={requireEntity}
                  >
                    <Ionicons name="camera" size={18} color="#2563EB" />
                    <Text style={styles.attachmentButtonText}>
                      {receiptPhoto ? "Refazer foto" : "Capturar foto"}
                    </Text>
                  </TouchableOpacity>
                  {receiptPhoto ? (
                    <TouchableOpacity
                      style={styles.attachmentRemove}
                      onPress={() => handleRemovePhoto("receipt")}
                      accessibilityLabel="Remover foto do cupom fiscal"
                    >
                      <Ionicons name="trash-outline" size={20} color="#DC2626" />
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>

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

      <Modal
        visible={viewModalVisible}
        animationType="fade"
        transparent
        onRequestClose={closeViewModal}
      >
        <View style={styles.detailOverlay}>
          <View style={styles.detailContainer}>
            <View style={styles.detailHeader}>
              <Text style={styles.detailTitle}>Detalhes do abastecimento</Text>
              <TouchableOpacity onPress={closeViewModal}>
                <Ionicons name="close" size={24} color="#2563EB" />
              </TouchableOpacity>
            </View>

            {viewLoading ? (
              <View style={styles.detailLoading}>
                <ActivityIndicator size="large" color="#2563EB" />
              </View>
            ) : (
              <ScrollView contentContainerStyle={styles.detailContent}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Veículo</Text>
                  <Text style={styles.detailValue}>
                    {detailVehicleLabel || "—"}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Data</Text>
                  <Text style={styles.detailValue}>
                    {formatDate(detailData.refueled_at)}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Litros</Text>
                  <Text style={styles.detailValue}>{formatLitres(detailData.litres)}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Valor total</Text>
                  <Text style={styles.detailValue}>
                    {formatCurrency(detailData.total_amount)}
                  </Text>
                </View>
                {parseNumber(detailData.litres) && parseNumber(detailData.total_amount) ? (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Preço médio</Text>
                    <Text style={styles.detailValue}>
                      {formatCurrency(
                        parseNumber(detailData.total_amount) /
                          parseNumber(detailData.litres)
                      )}
                      /L
                    </Text>
                  </View>
                ) : null}
                {detailData.fuel_type ? (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Combustível</Text>
                    <Text style={styles.detailValue}>{detailData.fuel_type}</Text>
                  </View>
                ) : null}
                {detailData.station ? (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Posto</Text>
                    <Text style={styles.detailValue}>{detailData.station}</Text>
                  </View>
                ) : null}
                {detailData.recorded_km != null || detailData.vehicle_mileage != null ? (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>KM registrado</Text>
                    <Text style={styles.detailValue}>
                      {detailData.recorded_km ?? detailData.vehicle_mileage}
                    </Text>
                  </View>
                ) : null}

                {(detailData.odometer_photo_url || detailData.receipt_photo_url) ? (
                  <View style={styles.detailSection}>
                    <Text style={styles.detailSectionTitle}>Anexos</Text>
                    {detailData.odometer_photo_url ? (
                      <View style={styles.detailAttachment}>
                        <Text style={styles.detailAttachmentLabel}>Foto do hodômetro</Text>
                        <Image
                          source={{ uri: detailData.odometer_photo_url }}
                          style={styles.detailImage}
                          resizeMode="cover"
                        />
                      </View>
                    ) : null}
                    {detailData.receipt_photo_url ? (
                      <View style={styles.detailAttachment}>
                        <Text style={styles.detailAttachmentLabel}>Cupom fiscal</Text>
                        <Image
                          source={{ uri: detailData.receipt_photo_url }}
                          style={styles.detailImage}
                          resizeMode="cover"
                        />
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </ScrollView>
            )}
          </View>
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
  syncStatusContainer: {
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  pendingAlert: {
    marginTop: 8,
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
  cardActionButton: {
    padding: 4,
    marginRight: 8,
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
  helperText: {
    fontSize: 12,
    color: "#94A3B8",
    marginTop: 4,
  },
  vehicleMetaCard: {
    marginTop: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    backgroundColor: "#E2E8F0",
    gap: 8,
  },
  vehicleMetaTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#0F172A",
  },
  vehicleMetaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  vehicleMetaLabel: {
    color: "#94A3B8",
    fontSize: 12,
    fontWeight: "600",
  },
  vehicleMetaValue: {
    color: "#0F172A",
    fontSize: 13,
    fontWeight: "700",
  },
  vehicleMetaFuelRow: {
    alignItems: "flex-start",
  },
  vehicleMetaFuelTags: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    maxWidth: "70%",
    justifyContent: "flex-end",
  },
  vehicleMetaFuelTag: {
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  vehicleMetaFuelTagText: {
    color: "#2563EB",
    fontSize: 11,
    fontWeight: "600",
  },
  fuelOptionList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 4,
  },
  fuelOptionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#2563EB",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "#E2E8F0",
  },
  fuelOptionChipSelected: {
    backgroundColor: "#2563EB",
    borderColor: "#2563EB",
  },
  fuelOptionText: {
    color: "#2563EB",
    fontWeight: "600",
  },
  fuelOptionTextSelected: {
    color: "#FFF",
  },
  clearFuelButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "#FCE7EC",
    borderRadius: 16,
  },
  clearFuelButtonText: {
    color: "#DC2626",
    fontWeight: "600",
  },
  detailOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "flex-end",
  },
  detailContainer: {
    backgroundColor: "#FFF",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: "85%",
    paddingBottom: 12,
  },
  detailHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
  },
  detailTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#0F172A",
  },
  detailLoading: {
    paddingVertical: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  detailContent: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    gap: 10,
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  detailLabel: {
    color: "#94A3B8",
    fontSize: 13,
    fontWeight: "600",
  },
  detailValue: {
    color: "#0F172A",
    fontSize: 14,
    fontWeight: "700",
    marginLeft: 12,
  },
  detailSection: {
    marginTop: 8,
    gap: 12,
  },
  detailSectionTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0F172A",
  },
  detailAttachment: {
    gap: 6,
  },
  detailAttachmentLabel: {
    color: "#94A3B8",
    fontSize: 12,
    fontWeight: "600",
  },
  detailImage: {
    width: "100%",
    height: 180,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
  },
  modalAutocomplete: {
    width: "100%",
    zIndex: 30,
  },
  attachmentCard: {
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
    padding: 12,
    marginTop: 4,
  },
  attachmentPreview: {
    width: "100%",
    height: 180,
    borderRadius: 10,
    marginBottom: 12,
  },
  attachmentPlaceholder: {
    color: "#94A3B8",
    fontSize: 13,
    marginBottom: 12,
  },
  attachmentActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  attachmentButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: "#E2E8F0",
  },
  attachmentButtonDisabled: { opacity: 0.5 },
  attachmentButtonText: {
    color: "#2563EB",
    fontWeight: "600",
  },
  attachmentRemove: {
    padding: 8,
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
