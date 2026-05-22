import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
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
import { cacheService, CacheKeys } from "../services/cache";
import { EntityContext } from "../contexts/EntityContext";
import EntitySelector from "../components/EntitySelector";
import { extractListData, extractRecordData, getApiErrorMessage } from "../utils/apiResponse";
import { idsEqual, matchesCurrentEntity, resolveEntityId } from "../utils/entity";

const FIELD_TYPES = [
  { label: "Texto", value: "text" },
  { label: "Número", value: "number" },
  { label: "Data", value: "date" },
  { label: "Lista", value: "select" },
  { label: "Sim/Não", value: "boolean" },
];

const STAGE_OPTIONS = [
  { label: "Abertura", value: "opening" },
  { label: "Fechamento", value: "closing" },
  { label: "Ambos", value: "both" },
];

const normalizeFieldKey = (value = "") =>
  value
    .normalize("NFD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "_")
    .toLowerCase();

const createEmptyAdditionalField = (stage = "closing") => ({
  id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  label: "",
  key: "",
  type: "text",
  stage,
  is_required: false,
  options: [],
  optionsText: "",
});

const createEmptyForm = () => ({
  name: "",
  address: "",
  city: null,
  contractor: null,
  contracted: null,
  routeAdditionalFields: [],
  administrativeAdditionalFields: [],
});

const guessStageValue = (value) => {
  if (STAGE_OPTIONS.some((option) => option.value === value)) {
    return value;
  }
  const normalized = String(value || "").toLowerCase();
  if (!normalized) return "closing";
  if (normalized.includes("admin")) {
    return "administrative";
  }
  if (normalized.includes("both") || normalized.includes("todos") || normalized.includes("all")) {
    return "both";
  }
  if (normalized.includes("open")) {
    return "opening";
  }
  if (normalized.includes("clos") || normalized.includes("fech")) {
    return "closing";
  }
  return "closing";
};

const normalizeAdditionalFieldsForForm = (fields, stageOverride = null) => {
  if (!Array.isArray(fields)) return [];
  return fields
    .filter((field) => field && (field.label || field.key))
    .map((field, index) => {
      const label = field.label || "";
      const sanitizedKey = normalizeFieldKey(field.key || label);
      const typeOption = FIELD_TYPES.some((option) => option.value === field.type)
        ? field.type
        : "text";
      const stageValue = stageOverride
        ? guessStageValue(stageOverride)
        : guessStageValue(field.stage);
      const options = Array.isArray(field.options) ? field.options : [];
      const identifier =
        field.id != null
          ? `field-${field.id}`
          : sanitizedKey
          ? `field-${sanitizedKey}`
          : `field-${index}-${Math.random().toString(36).slice(2)}`;

      return {
        id: identifier,
        label,
        key: sanitizedKey,
        type: typeOption,
        stage: stageValue,
        is_required: Boolean(field.is_required),
        options,
        optionsText: options.length ? options.join("\n") : "",
      };
    });
};

const formatCityOption = (city) => {
  if (!city) return "";
  if (city.name && city.state) {
    return `${city.name} - ${city.state}`;
  }
  if (city.name) return city.name;
  return `Cidade #${city.id}`;
};


const formatCompanyOption = (company) => {
  if (!company) return "";
  if (company.name && company.tax_id) {
    return `${company.name} (${company.tax_id})`;
  }
  return (
    company.name ||
    company.trade_name ||
    company.tax_id ||
    `Empresa #${company.id}`
  );

};

const getEntityId = (item) => resolveEntityId(item);

const filterByEntity = (items, entityId) => {
  if (!entityId) {
    return items;
  }

  return items.filter((item) => {
    return matchesCurrentEntity(item, entityId, { allowMissing: true });
  });
};

const getCacheScope = (entityId) => (entityId != null ? entityId : undefined);

export default function ManageContractsScreen() {
  const {
    isSuperAdmin,
    currentEntityId,
    entities,
    loadingEntities,
    setCurrentEntity,
    refreshEntities,
  } = useContext(EntityContext);
  const [contracts, setContracts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");

  const [modalVisible, setModalVisible] = useState(false);
  const [formMode, setFormMode] = useState("create");
  const [selectedContract, setSelectedContract] = useState(null);
  const [formData, setFormData] = useState(createEmptyForm());
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const [cities, setCities] = useState([]);
  const [companies, setCompanies] = useState([]);

  const [optionsLoading, setOptionsLoading] = useState(false);

  const [selectorVisible, setSelectorVisible] = useState(false);
  const [selectorType, setSelectorType] = useState(null);
  const [selectorQuery, setSelectorQuery] = useState("");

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

  const cacheScope = useMemo(() => getCacheScope(resolvedEntityId), [resolvedEntityId]);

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

  useEffect(() => {
    let active = true;

    if (isSuperAdmin && !resolvedEntityId) {
      setContracts([]);
      setCities([]);
      setCompanies([]);
      return () => {
        active = false;
      };
    }

    (async () => {
      const [cachedContracts, cachedCities, cachedCompanies] = await Promise.all([
        cacheService.getScoped(CacheKeys.CONTRACTS, cacheScope, []),
        cacheService.getScoped(CacheKeys.CITIES, cacheScope, []),
        cacheService.getScoped(CacheKeys.COMPANIES, cacheScope, []),
      ]);

      if (!active) return;

      setContracts(Array.isArray(cachedContracts) ? cachedContracts : []);
      setCities(Array.isArray(cachedCities) ? cachedCities : []);
      setCompanies(Array.isArray(cachedCompanies) ? cachedCompanies : []);
    })();

    const unsubscribeContracts = cacheService.subscribeScoped(
      CacheKeys.CONTRACTS,
      cacheScope,
      (value) => {
        if (!active) return;
        setContracts(Array.isArray(value) ? value : []);
      }
    );

    const unsubscribeCities = cacheService.subscribeScoped(
      CacheKeys.CITIES,
      cacheScope,
      (value) => {
        if (!active) return;
        setCities(Array.isArray(value) ? value : []);
      }
    );

    const unsubscribeCompanies = cacheService.subscribeScoped(
      CacheKeys.COMPANIES,
      cacheScope,
      (value) => {
        if (!active) return;
        setCompanies(Array.isArray(value) ? value : []);
      }
    );

    return () => {
      active = false;
      unsubscribeContracts();
      unsubscribeCities();
      unsubscribeCompanies();
    };
  }, [cacheScope, isSuperAdmin, resolvedEntityId]);

  const loadContracts = useCallback(
    async ({ silent = false, refreshing: shouldRefresh = false } = {}) => {
      const entityIdForRequest = resolvedEntityId;
      const scope = getCacheScope(entityIdForRequest);

      if (isSuperAdmin && !entityIdForRequest) {
        setContracts([]);
        if (shouldRefresh) {
          setRefreshing(false);
        } else if (!silent) {
          setLoading(false);
        }
        await cacheService.setScoped(CacheKeys.CONTRACTS, scope, []);
        return;
      }

      try {
        if (shouldRefresh) {
          setRefreshing(true);
        } else if (!silent) {
          setLoading(true);
        }
        const fetchContractsForScope = async () => {
          const config = entityIdForRequest
            ? { params: { entity_id: entityIdForRequest } }
            : {};
          const response = await api.get("/contracts", config);
          const data = extractListData(response, []);
          return filterByEntity(data, entityIdForRequest);
        };

        const data = await cacheService.syncScoped(
          CacheKeys.CONTRACTS,
          scope,
          fetchContractsForScope,
          { fallbackToCache: true }
        );

        if (Array.isArray(data)) {
          setContracts(data);
        } else {
          const cached = await cacheService.getScoped(
            CacheKeys.CONTRACTS,
            scope,
            []
          );
          setContracts(Array.isArray(cached) ? cached : []);
        }
      } catch (error) {
        console.error("Falha ao carregar contratos", error);
        const cached = await cacheService.getScoped(
          CacheKeys.CONTRACTS,
          scope,
          []
        );
        setContracts(Array.isArray(cached) ? cached : []);
        const message = getApiErrorMessage(
          error,
          "Não foi possível carregar a lista de contratos."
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

  const loadReferenceData = useCallback(
    async ({ silent = false } = {}) => {
      const entityIdForRequest = resolvedEntityId;
      const scope = getCacheScope(entityIdForRequest);

      if (isSuperAdmin && !entityIdForRequest) {
        setCities([]);
        setCompanies([]);
        if (!silent) {
          setOptionsLoading(false);
        }
        await Promise.all([
          cacheService.setScoped(CacheKeys.CITIES, scope, []),
          cacheService.setScoped(CacheKeys.COMPANIES, scope, []),
        ]);
        return;
      }

      try {
        if (!silent) {
          setOptionsLoading(true);
        }

        const fetchCities = async () => {
          const params = entityIdForRequest
            ? { params: { entity_id: entityIdForRequest } }
            : {};
          const response = await api.get("/cities", params);
          const data = extractListData(response, []);
          return filterByEntity(data, entityIdForRequest);
        };

        const fetchCompanies = async () => {
          const params = entityIdForRequest
            ? { params: { entity_id: entityIdForRequest } }
            : {};
          const response = await api.get("/companies", params);
          const data = extractListData(response, []);
          return filterByEntity(data, entityIdForRequest);
        };

        const [citiesData, companiesData] = await Promise.all([
          cacheService.syncScoped(CacheKeys.CITIES, scope, fetchCities, {
            fallbackToCache: true,
          }),
          cacheService.syncScoped(CacheKeys.COMPANIES, scope, fetchCompanies, {
            fallbackToCache: true,
          }),
        ]);

        if (Array.isArray(citiesData)) {
          setCities(citiesData);
        } else {
          const cachedCities = await cacheService.getScoped(
            CacheKeys.CITIES,
            scope,
            []
          );
          setCities(Array.isArray(cachedCities) ? cachedCities : []);
        }

        if (Array.isArray(companiesData)) {
          setCompanies(companiesData);
        } else {
          const cachedCompanies = await cacheService.getScoped(
            CacheKeys.COMPANIES,
            scope,
            []
          );
          setCompanies(Array.isArray(cachedCompanies) ? cachedCompanies : []);
        }
      } catch (error) {
        console.error("Falha ao carregar dados auxiliares", error);
        const [cachedCities, cachedCompanies] = await Promise.all([
          cacheService.getScoped(CacheKeys.CITIES, scope, []),
          cacheService.getScoped(CacheKeys.COMPANIES, scope, []),
        ]);
        setCities(Array.isArray(cachedCities) ? cachedCities : []);
        setCompanies(Array.isArray(cachedCompanies) ? cachedCompanies : []);
        Alert.alert(
          "Erro",
          "Não foi possível carregar cidades e empresas. Tente novamente."
        );
      } finally {
        if (!silent) {
          setOptionsLoading(false);
        }
      }
    },
    [isSuperAdmin, resolvedEntityId]
  );

  useEffect(() => {
    if (isSuperAdmin && !resolvedEntityId) {
      cacheService.stopPeriodicSync(
        cacheService.buildScopedKey(CacheKeys.CONTRACTS, getCacheScope(null))
      );
      cacheService.stopPeriodicSync(
        cacheService.buildScopedKey(CacheKeys.CITIES, getCacheScope(null))
      );
      cacheService.stopPeriodicSync(
        cacheService.buildScopedKey(CacheKeys.COMPANIES, getCacheScope(null))
      );
      return undefined;
    }

    const entityIdForRequest = resolvedEntityId;
    const scope = getCacheScope(entityIdForRequest);

    const contractFetcher = async () => {
      const config = entityIdForRequest
        ? { params: { entity_id: entityIdForRequest } }
        : {};
      const response = await api.get("/contracts", config);
      const data = extractListData(response, []);
      return filterByEntity(data, entityIdForRequest);
    };

    const cityFetcher = async () => {
      const params = entityIdForRequest
        ? { params: { entity_id: entityIdForRequest } }
        : {};
      const response = await api.get("/cities", params);
      const data = extractListData(response, []);
      return filterByEntity(data, entityIdForRequest);
    };

    const companyFetcher = async () => {
      const params = entityIdForRequest
        ? { params: { entity_id: entityIdForRequest } }
        : {};
      const response = await api.get("/companies", params);
      const data = extractListData(response, []);
      return filterByEntity(data, entityIdForRequest);
    };

    const stopContracts = cacheService.startScopedPeriodicSync(
      CacheKeys.CONTRACTS,
      scope,
      contractFetcher,
      { interval: 5 * 60 * 1000 }
    );

    const stopCities = cacheService.startScopedPeriodicSync(
      CacheKeys.CITIES,
      scope,
      cityFetcher,
      { interval: 10 * 60 * 1000 }
    );

    const stopCompanies = cacheService.startScopedPeriodicSync(
      CacheKeys.COMPANIES,
      scope,
      companyFetcher,
      { interval: 10 * 60 * 1000 }
    );

    return () => {
      stopContracts?.();
      stopCities?.();
      stopCompanies?.();
    };
  }, [isSuperAdmin, resolvedEntityId]);

  useEffect(() => {
    loadContracts();
    loadReferenceData();
  }, [loadContracts, loadReferenceData]);

  const cityMap = useMemo(() => {
    const map = new Map();
    cities.forEach((city) => {
      if (city?.id != null) {
        map.set(city.id, city);
      }
    });
    return map;
  }, [cities]);
  
  const companyMap = useMemo(() => {
    const map = new Map();
    companies.forEach((company) => {
      if (company?.id != null) {
        map.set(company.id, company);
      }
    });
    return map;
  }, [companies]);

  const filteredContracts = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return contracts;

    return contracts.filter((contract) => {
      const nameMatch = contract.name?.toLowerCase().includes(term);
      const addressMatch = contract.address?.toLowerCase().includes(term);

      const city = contract.city || cityMap.get(contract.city_id);
      const cityLabel = city
        ? `${city.name || ""} ${city.state || ""}`.toLowerCase()
        : "";

      const contractor =
        contract.contractor || companyMap.get(contract.contractor_id);
      const contracted =
        contract.contracted || companyMap.get(contract.contracted_id);

      const contractorLabel = `${contractor?.name || ""} ${contractor?.tax_id || ""}`.toLowerCase();
      const contractedLabel = `${contracted?.name || ""} ${contracted?.tax_id || ""}`.toLowerCase();

      return (
        nameMatch ||
        addressMatch ||
        (cityLabel && cityLabel.includes(term)) ||
        (contractorLabel && contractorLabel.includes(term)) ||
        (contractedLabel && contractedLabel.includes(term))
      );
    });

  }, [contracts, searchTerm, cityMap, companyMap]);

  const getCityLabel = (contract) => {
    const city = contract.city || cityMap.get(contract.city_id);
    if (!city) return "Cidade não informada";
    return formatCityOption(city);
  };

  const getCompanyLabel = (company) => {
    if (!company) return "Não informado";
    return formatCompanyOption(company);
  };

  const getContractorLabel = (contract) => {
    const contractor =
      contract.contractor || companyMap.get(contract.contractor_id);
    return getCompanyLabel(contractor);
  };

  const getContractedLabel = (contract) => {
    const contracted =
      contract.contracted || companyMap.get(contract.contracted_id);
    return getCompanyLabel(contracted);
  };

  const openCreateModal = () => {
    if (isSuperAdmin && !resolvedEntityId) {
      Alert.alert(
        "Selecione uma entidade",
        "Escolha uma entidade para cadastrar contratos."
      );
      return;
    }
    setFormMode("create");
    setSelectedContract(null);
    setFormData(createEmptyForm());
    setFormError("");
    setModalVisible(true);
  };

  const openEditModal = (contract) => {
    const contractEntityId = getEntityId(contract);
    if (contractEntityId && resolvedEntityId && !idsEqual(contractEntityId, resolvedEntityId)) {
      Alert.alert(
        "Entidade diferente",
        "Este contrato pertence a outra entidade e não pode ser editado."
      );
      return;
    }
    setFormMode("edit");
    setSelectedContract(contract);
    setFormData({
      name: contract.name || "",
      address: contract.address || "",
      city: contract.city || cityMap.get(contract.city_id) || null,
      contractor:
        contract.contractor || companyMap.get(contract.contractor_id) || null,
      contracted:
        contract.contracted || companyMap.get(contract.contracted_id) || null,
      routeAdditionalFields: normalizeAdditionalFieldsForForm(
        contract.route_additional_fields
      ),
      administrativeAdditionalFields: normalizeAdditionalFieldsForForm(
        contract.administrative_additional_fields,
        "administrative"
      ),
    });
    setFormError("");
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setSelectedContract(null);
    setSaving(false);
    setFormError("");
    setFormData(createEmptyForm());
  };

  const openSelector = (type) => {
    if (isSuperAdmin && !resolvedEntityId) {
      Alert.alert(
        "Selecione uma entidade",
        "Escolha uma entidade para selecionar cidades ou empresas."
      );
      return;
    }
    if (!optionsLoading) {
      if (type === "city" && cities.length === 0) {
        loadReferenceData();
      }
      if (type !== "city" && companies.length === 0) {

        loadReferenceData();
      }
    }
    setSelectorType(type);
    setSelectorQuery("");
    setSelectorVisible(true);
  };

  const closeSelector = () => {
    setSelectorVisible(false);
    setSelectorType(null);
    setSelectorQuery("");
  };

  const handleSelectItem = (item) => {
    if (!item) return;
    const itemEntityId = getEntityId(item);
    if (
      resolvedEntityId &&
      itemEntityId &&
      !idsEqual(itemEntityId, resolvedEntityId)
    ) {
      Alert.alert(
        "Entidade incompatível",
        "Selecione um registro pertencente à mesma entidade do contrato."
      );
      return;
    }
    if (selectorType === "city") {
      setFormData((prev) => ({ ...prev, city: item }));
    } else if (selectorType === "contractor") {
      setFormData((prev) => ({ ...prev, contractor: item }));
    } else if (selectorType === "contracted") {
      setFormData((prev) => ({ ...prev, contracted: item }));
    }
    closeSelector();
  };

  const selectorItems = useMemo(() => {
    const sourceBase = selectorType === "city" ? cities : companies;
    const source = resolvedEntityId
      ? sourceBase.filter((item) =>
          matchesCurrentEntity(item, resolvedEntityId, { allowMissing: true })
        )
      : sourceBase;
    const term = selectorQuery.trim().toLowerCase();
    if (!term) return source;
    return source.filter((item) => {
      if (!item) return false;
      if (selectorType === "city") {
        const value = `${item.name || ""} ${item.state || ""} ${item.country || ""}`.toLowerCase();
        return value.includes(term);
      }
      const value = `${item.name || ""} ${item.tax_id || ""}`.toLowerCase();
      return value.includes(term);
    });
  }, [selectorType, selectorQuery, cities, companies, resolvedEntityId]);

  const getSelectorTitle = () => {
    switch (selectorType) {
      case "city":
        return "Selecionar cidade";
      case "contractor":
        return "Selecionar contratante";
      case "contracted":
        return "Selecionar contratado";
      default:
        return "Selecionar";
    }
  };

  const selectorLabel = (item) => {
    if (!item) return "";
    if (selectorType === "city") {
      return formatCityOption(item);
    }
    return formatCompanyOption(item);
  };

  const additionalFields = formData.routeAdditionalFields || [];
  const administrativeFields = formData.administrativeAdditionalFields || [];

  const handleAddAdditionalField = () => {
    setFormData((prev) => ({
      ...prev,
      routeAdditionalFields: [
        ...(prev.routeAdditionalFields || []),
        createEmptyAdditionalField(),
      ],
    }));
  };

  const handleRemoveAdditionalField = (id) => {
    setFormData((prev) => ({
      ...prev,
      routeAdditionalFields: (prev.routeAdditionalFields || []).filter(
        (field) => field.id !== id
      ),
    }));
  };

  const handleUpdateAdditionalField = (id, changes) => {
    setFormData((prev) => ({
      ...prev,
      routeAdditionalFields: (prev.routeAdditionalFields || []).map((field) => {
        if (field.id !== id) return field;
        const next = { ...field };

        if (Object.prototype.hasOwnProperty.call(changes, "label")) {
          const newLabel = changes.label;
          const previousAutoKey = normalizeFieldKey(field.label || "");
          next.label = newLabel;
          const newAutoKey = normalizeFieldKey(newLabel || "");
          if (!field.key || field.key === previousAutoKey) {
            next.key = newAutoKey;
          }
        }

        if (Object.prototype.hasOwnProperty.call(changes, "key")) {
          next.key = normalizeFieldKey(changes.key || "");
        }

        if (Object.prototype.hasOwnProperty.call(changes, "type")) {
          const nextType = changes.type;
          next.type = FIELD_TYPES.some((option) => option.value === nextType)
            ? nextType
            : field.type;
          if (next.type !== "select") {
            next.optionsText = "";
            next.options = [];
          }
        }

        if (Object.prototype.hasOwnProperty.call(changes, "stage")) {
          next.stage = guessStageValue(changes.stage);
        }

        if (Object.prototype.hasOwnProperty.call(changes, "is_required")) {
          next.is_required = Boolean(changes.is_required);
        }

        if (Object.prototype.hasOwnProperty.call(changes, "optionsText")) {
          const textValue = changes.optionsText || "";
          next.optionsText = textValue;
          next.options = textValue
            .split(/\r?\n|,/)
            .map((option) => option.trim())
            .filter(Boolean);
        }

        return next;
      }),
    }));
  };

  const handleAddAdministrativeField = () => {
    setFormData((prev) => ({
      ...prev,
      administrativeAdditionalFields: [
        ...(prev.administrativeAdditionalFields || []),
        createEmptyAdditionalField("administrative"),
      ],
    }));
  };

  const handleRemoveAdministrativeField = (id) => {
    setFormData((prev) => ({
      ...prev,
      administrativeAdditionalFields: (prev.administrativeAdditionalFields || []).filter(
        (field) => field.id !== id
      ),
    }));
  };

  const handleUpdateAdministrativeField = (id, changes) => {
    setFormData((prev) => ({
      ...prev,
      administrativeAdditionalFields: (prev.administrativeAdditionalFields || []).map(
        (field) => {
          if (field.id !== id) return field;
          const next = { ...field };

          if (Object.prototype.hasOwnProperty.call(changes, "label")) {
            const newLabel = changes.label;
            const previousAutoKey = normalizeFieldKey(field.label || "");
            next.label = newLabel;
            const newAutoKey = normalizeFieldKey(newLabel || "");
            if (!field.key || field.key === previousAutoKey) {
              next.key = newAutoKey;
            }
          }

          if (Object.prototype.hasOwnProperty.call(changes, "key")) {
            next.key = normalizeFieldKey(changes.key || "");
          }

          if (Object.prototype.hasOwnProperty.call(changes, "type")) {
            const nextType = changes.type;
            next.type = FIELD_TYPES.some((option) => option.value === nextType)
              ? nextType
              : field.type;
            if (next.type !== "select") {
              next.optionsText = "";
              next.options = [];
            }
          }

          if (Object.prototype.hasOwnProperty.call(changes, "is_required")) {
            next.is_required = Boolean(changes.is_required);
          }

          if (Object.prototype.hasOwnProperty.call(changes, "optionsText")) {
            const textValue = changes.optionsText || "";
            next.optionsText = textValue;
            next.options = textValue
              .split(/\r?\n|,/)
              .map((option) => option.trim())
              .filter(Boolean);
          }

          next.stage = "administrative";
          return next;
        }
      ),
    }));
  };

  const handleDeleteContract = (contract) => {
    Alert.alert(
      "Excluir contrato",
      `Tem certeza que deseja remover ${contract.name || "este contrato"}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              setDeletingId(contract.id);
              const config = {};
              if (resolvedEntityId) {
                config.params = { entity_id: resolvedEntityId };
              }
              await api.delete(`/contracts/${contract.id}`, config);
              setContracts((prev) => {
                const next = prev.filter((item) => item.id !== contract.id);
                cacheService.setScoped(
                  CacheKeys.CONTRACTS,
                  cacheScope,
                  next
                );
                return next;
              });
              Alert.alert("Sucesso", "Contrato excluído com sucesso.");
            } catch (error) {
              console.error("Erro ao excluir contrato", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível excluir o contrato.";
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
      setFormError("Selecione uma entidade para salvar o contrato.");
      return;
    }

    const cityEntityId = getEntityId(formData.city);
    if (cityEntityId && !idsEqual(cityEntityId, resolvedEntityId)) {
      setFormError("A cidade selecionada pertence a outra entidade.");
      return;
    }

    const contractorEntityId = getEntityId(formData.contractor);
    if (contractorEntityId && !idsEqual(contractorEntityId, resolvedEntityId)) {
      setFormError("A empresa contratante pertence a outra entidade.");
      return;
    }

    const contractedEntityId = getEntityId(formData.contracted);
    if (contractedEntityId && !idsEqual(contractedEntityId, resolvedEntityId)) {
      setFormError("A empresa contratada pertence a outra entidade.");
      return;
    }

    const payload = {
      name: formData.name.trim(),
      address: formData.address.trim(),
      city_id: formData.city?.id,
      contractor_id: formData.contractor?.id,
      contracted_id: formData.contracted?.id,
      entity_id: resolvedEntityId,
    };

    if (!payload.name) {
      setFormError("Informe o nome do contrato.");
      return;
    }
    if (!payload.address) {
      setFormError("Informe a descrição ou endereço do contrato.");
      return;
    }
    if (!payload.city_id) {
      setFormError("Selecione a cidade do contrato.");
      return;
    }
    if (!payload.contractor_id) {
      setFormError("Selecione a empresa contratante.");
      return;
    }
    if (!payload.contracted_id) {
      setFormError("Selecione a empresa contratada.");
      return;
    }

    const normalizedAdditionalFields = [];
    for (const field of additionalFields) {
      const label = field.label?.trim();
      const key = normalizeFieldKey(field.key || label);

      if (!label) {
        setFormError("Informe o nome de todos os campos adicionais.");
        return;
      }

      if (!key) {
        setFormError("Informe uma chave válida para os campos adicionais.");
        return;
      }

      const type = FIELD_TYPES.some((option) => option.value === field.type)
        ? field.type
        : "text";
      const stage = guessStageValue(field.stage);
      const entry = {
        key,
        label,
        type,
        stage,
        is_required: Boolean(field.is_required),
      };

      if (type === "select") {
        const options = (field.options && field.options.length
          ? field.options
          : String(field.optionsText || "")
              .split(/\r?\n|,/)
              .map((option) => option.trim())
              .filter(Boolean)) || [];

        if (!options.length) {
          setFormError(
            "Adicione ao menos uma opção para os campos do tipo lista."
          );
          return;
        }

        entry.options = options;
      }

      normalizedAdditionalFields.push(entry);
    }

    payload.route_additional_fields = normalizedAdditionalFields;

    const normalizedAdministrativeFields = [];
    for (const field of administrativeFields) {
      const label = field.label?.trim();
      const key = normalizeFieldKey(field.key || label);

      if (!label) {
        setFormError("Informe o nome de todos os campos administrativos.");
        return;
      }

      if (!key) {
        setFormError("Informe uma chave válida para os campos administrativos.");
        return;
      }

      const type = FIELD_TYPES.some((option) => option.value === field.type)
        ? field.type
        : "text";
      const entry = {
        key,
        label,
        type,
        stage: "administrative",
        is_required: Boolean(field.is_required),
      };

      if (type === "select") {
        const options = (field.options && field.options.length
          ? field.options
          : String(field.optionsText || "")
              .split(/\r?\n|,/)
              .map((option) => option.trim())
              .filter(Boolean)) || [];

        if (!options.length) {
          setFormError(
            "Adicione ao menos uma opção para os campos administrativos do tipo lista."
          );
          return;
        }

        entry.options = options;
      }

      normalizedAdministrativeFields.push(entry);
    }

    if (normalizedAdministrativeFields.length) {
      payload.administrative_additional_fields = normalizedAdministrativeFields;
    } else if (
      formMode === "edit" &&
      (selectedContract?.administrative_additional_fields?.length ||
        selectedContract?.administrativeAdditionalFields?.length)
    ) {
      payload.administrative_additional_fields = [];
    }

    setSaving(true);

    try {
      if (formMode === "create") {
        const response = await api.post("/contracts", payload);
        const created = extractRecordData(response, {
          ...payload,
          id: Math.random().toString(36).slice(2),
        }, ["contract"]);
        const enriched = {
          ...created,
          entity_id: getEntityId(created) ?? resolvedEntityId,
          city: formData.city,
          contractor: formData.contractor,
          contracted: formData.contracted,
          route_additional_fields:
            created.route_additional_fields ?? normalizedAdditionalFields,
          administrative_additional_fields:
            created.administrative_additional_fields ?? normalizedAdministrativeFields,
        };
        setContracts((prev) => {
          const next = [enriched, ...prev];
          cacheService.setScoped(CacheKeys.CONTRACTS, cacheScope, next);
          return next;
        });
        Alert.alert("Sucesso", "Contrato cadastrado com sucesso.");
      } else if (selectedContract) {
        const response = await api.put(`/contracts/${selectedContract.id}`, payload);
        const updated = extractRecordData(response, {
          ...selectedContract,
          ...payload,
        }, ["contract"]);
        const enriched = {
          ...updated,
          entity_id: getEntityId(updated) ?? resolvedEntityId,
          city: formData.city,
          contractor: formData.contractor,
          contracted: formData.contracted,
          route_additional_fields:
            updated.route_additional_fields ?? normalizedAdditionalFields,
          administrative_additional_fields:
            updated.administrative_additional_fields ?? normalizedAdministrativeFields,
        };
        setContracts((prev) => {
          const next = prev.map((item) =>
            item.id === selectedContract.id ? enriched : item
          );
          cacheService.setScoped(CacheKeys.CONTRACTS, cacheScope, next);
          return next;
        });
        Alert.alert("Sucesso", "Contrato atualizado com sucesso.");
      }
      closeModal();
      loadContracts({ silent: true });
    } catch (error) {
      console.error("Erro ao salvar contrato", error);
      const message = getApiErrorMessage(
        error,
        formMode === "create"
          ? "Não foi possível cadastrar o contrato."
          : "Não foi possível atualizar o contrato."
      );
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const renderContractItem = ({ item }) => {
    const cityLabel = getCityLabel(item);
    const contractorLabel = getContractorLabel(item);
    const contractedLabel = getContractedLabel(item);

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleWrapper}>
            <Text style={styles.cardTitle}>{item.name}</Text>
            <Text style={styles.cardSubtitle}>{cityLabel}</Text>
          </View>
          <View style={styles.cardActions}>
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
              onPress={() => handleDeleteContract(item)}
              accessibilityRole="button"
              accessibilityLabel={`Excluir ${item.name}`}
              disabled={deletingId === item.id}
            >
              {deletingId === item.id ? (
                <ActivityIndicator size="small" color="#DC2626" />
              ) : (
                <MaterialCommunityIcons
                  name="trash-can-outline"
                  size={22}
                  color="#DC2626"
                />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {!!item.address && (
          <View style={styles.infoRow}>
            <Ionicons name="location-outline" size={16} color="#94A3B8" />
            <Text style={styles.infoText}>{item.address}</Text>
          </View>
        )}

        <View style={styles.infoRow}>
          <Ionicons name="people-outline" size={16} color="#94A3B8" />
          <Text style={styles.infoText}>
            Contratante: <Text style={styles.infoHighlight}>{contractorLabel}</Text>
          </Text>
        </View>

        <View style={styles.infoRow}>
          <MaterialCommunityIcons name="handshake-outline" size={16} color="#94A3B8" />
          <Text style={styles.infoText}>
            Contratada: <Text style={styles.infoHighlight}>{contractedLabel}</Text>
          </Text>
        </View>

        {!!(item.route_additional_fields?.length) && (
          <View style={styles.infoRow}>
            <MaterialCommunityIcons name="form-textbox" size={16} color="#94A3B8" />
            <Text style={styles.infoText}>
              Campos adicionais:
              <Text style={styles.infoHighlight}>
                {` ${item.route_additional_fields.length}`}
              </Text>
            </Text>
          </View>
        )}
        {!!(item.administrative_additional_fields?.length) && (
          <View style={styles.infoRow}>
            <MaterialCommunityIcons name="clipboard-account" size={16} color="#94A3B8" />
            <Text style={styles.infoText}>
              Campos administrativos:
              <Text style={styles.infoHighlight}>
                {` ${item.administrative_additional_fields.length}`}
              </Text>
            </Text>
          </View>
        )}
      </View>
    );
  };

  const emptyDescription = useMemo(() => {
    if (isSuperAdmin && !resolvedEntityId) {
      return "Selecione uma entidade para visualizar os contratos.";
    }
    if (resolvedEntityId) {
      const activeEntity =
        availableEntities.find((item) => idsEqual(item?.id ?? item, resolvedEntityId)) ||
        null;
      if (activeEntity?.name) {
        return `Nenhum contrato cadastrado para ${activeEntity.name}.`;
      }
      return "Nenhum contrato cadastrado para a entidade selecionada.";
    }
    return "Ajuste a busca ou cadastre um novo contrato para começar.";
  }, [isSuperAdmin, resolvedEntityId, availableEntities]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Gerenciamento de Contratos</Text>
        <Text style={styles.subtitle}>
          Cadastre, edite e mantenha atualizados os contratos da sua operação.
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
            placeholder="Buscar por nome, cidade ou empresa"
            placeholderTextColor="#94A3B8"
            value={searchTerm}
            onChangeText={setSearchTerm}
            autoCapitalize="none"
          />
        </View>

        <TouchableOpacity
          style={[
            styles.primaryButton,
            isSuperAdmin && !resolvedEntityId && styles.primaryButtonDisabled,
          ]}
          onPress={openCreateModal}
          disabled={isSuperAdmin && !resolvedEntityId}
        >
          <Ionicons name="add-circle-outline" size={20} color="#FFF" />
          <Text style={styles.primaryButtonText}>Novo contrato</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.listContainer}>
        {loading ? (
          <View style={styles.loadingWrapper}>
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={styles.loadingText}>Carregando contratos...</Text>
          </View>
        ) : (
          <FlatList
            data={filteredContracts}
            keyExtractor={(item) => String(item.id || item.name)}
            renderItem={renderContractItem}
            contentContainerStyle={
              filteredContracts.length === 0
                ? styles.emptyListContainer
                : { paddingBottom: 32 }
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadContracts({ refreshing: true })}
              />
            }
            ListEmptyComponent={() => (
              <View style={styles.emptyState}>
                <MaterialCommunityIcons
                  name="file-document-edit-outline"
                  size={48}
                  color="#D3C8F5"
                />
                <Text style={styles.emptyTitle}>Nenhum contrato encontrado</Text>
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
                  {formMode === "create" ? "Cadastrar contrato" : "Editar contrato"}
                </Text>
                <TouchableOpacity onPress={closeModal} style={styles.closeButton}>
                  <Ionicons name="close" size={24} color="#2563EB" />
                </TouchableOpacity>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Nome do contrato</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex: Contrato Logística Norte"
                  placeholderTextColor="#94A3B8"
                  value={formData.name}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, name: text }))
                  }
                  autoCapitalize="sentences"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Descrição / Endereço</Text>
                <TextInput
                  style={[styles.input, styles.multiline]}
                  placeholder="Informe o endereço ou escopo do contrato"
                  placeholderTextColor="#94A3B8"
                  value={formData.address}
                  onChangeText={(text) =>
                    setFormData((prev) => ({ ...prev, address: text }))
                  }
                  multiline
                />
              </View>

              <View style={styles.selectorWrapper}>
                <TouchableOpacity
                  style={styles.selectorButton}
                  onPress={() => openSelector("city")}
                  activeOpacity={0.85}
                >
                  <Ionicons name="business-outline" size={20} color="#2563EB" />
                  <View style={styles.selectorTextWrapper}>
                    <Text style={styles.selectorLabel}>Cidade</Text>
                    <Text
                      style={[
                        styles.selectorValue,
                        !formData.city && styles.selectorPlaceholder,
                      ]}
                    >
                      {formData.city
                        ? formatCityOption(formData.city)
                        : "Selecione a cidade"}
                    </Text>
                  </View>
                  <Ionicons name="chevron-down" size={18} color="#2563EB" />
                </TouchableOpacity>
                {formData.city && (
                  <TouchableOpacity
                    style={styles.selectorClear}
                    onPress={() =>
                      setFormData((prev) => ({ ...prev, city: null }))
                    }
                    accessibilityLabel="Limpar cidade selecionada"
                  >
                    <Ionicons name="close-circle" size={18} color="#DC2626" />
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.selectorWrapper}>
                <TouchableOpacity
                  style={styles.selectorButton}
                  onPress={() => openSelector("contractor")}
                  activeOpacity={0.85}
                >
                  <MaterialCommunityIcons
                    name="office-building-outline"
                    size={20}
                    color="#2563EB"
                  />
                  <View style={styles.selectorTextWrapper}>
                    <Text style={styles.selectorLabel}>Contratante</Text>
                    <Text
                      style={[
                        styles.selectorValue,
                        !formData.contractor && styles.selectorPlaceholder,
                      ]}
                    >
                      {formData.contractor
                        ? formatCompanyOption(formData.contractor)
                        : "Selecione a empresa contratante"}
                    </Text>
                  </View>
                  <Ionicons name="chevron-down" size={18} color="#2563EB" />
                </TouchableOpacity>
                {formData.contractor && (
                  <TouchableOpacity
                    style={styles.selectorClear}
                    onPress={() =>
                      setFormData((prev) => ({ ...prev, contractor: null }))
                    }
                    accessibilityLabel="Limpar contratante selecionado"
                  >
                    <Ionicons name="close-circle" size={18} color="#DC2626" />
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.selectorWrapper}>
                <TouchableOpacity
                  style={styles.selectorButton}
                  onPress={() => openSelector("contracted")}
                  activeOpacity={0.85}
                >
                  <MaterialCommunityIcons
                    name="account-hard-hat"
                    size={20}
                    color="#2563EB"
                  />
                  <View style={styles.selectorTextWrapper}>
                    <Text style={styles.selectorLabel}>Contratada</Text>
                    <Text
                      style={[
                        styles.selectorValue,
                        !formData.contracted && styles.selectorPlaceholder,
                      ]}
                    >
                      {formData.contracted
                        ? formatCompanyOption(formData.contracted)
                        : "Selecione a empresa executora"}
                    </Text>
                  </View>
                  <Ionicons name="chevron-down" size={18} color="#2563EB" />
                </TouchableOpacity>
                {formData.contracted && (
                  <TouchableOpacity
                    style={styles.selectorClear}
                    onPress={() =>
                      setFormData((prev) => ({ ...prev, contracted: null }))
                    }
                    accessibilityLabel="Limpar contratada selecionada"
                  >
                    <Ionicons name="close-circle" size={18} color="#DC2626" />
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Campos adicionais do RDO</Text>
                <Text style={styles.sectionDescription}>
                  Defina informações extras que deverão ser preenchidas na abertura
                  ou fechamento do roteiro.
                </Text>
              </View>

              {additionalFields.length === 0 ? (
                <TouchableOpacity
                  style={styles.addFieldButton}
                  onPress={handleAddAdditionalField}
                  activeOpacity={0.9}
                >
                  <Ionicons name="add-circle-outline" size={18} color="#2563EB" />
                  <Text style={styles.addFieldButtonText}>Adicionar campo</Text>
                </TouchableOpacity>
              ) : (
                <>
                  {additionalFields.map((field, index) => {
                    const key = field.id || `${field.key || "field"}-${index}`;
                    return (
                      <View key={key} style={styles.additionalCard}>
                        <View style={styles.additionalCardHeader}>
                          <Text style={styles.additionalCardTitle}>
                            Campo adicional {index + 1}
                          </Text>
                          <TouchableOpacity
                            onPress={() => handleRemoveAdditionalField(field.id)}
                            style={styles.additionalRemoveButton}
                            accessibilityRole="button"
                            accessibilityLabel={`Remover campo adicional ${index + 1}`}
                          >
                            <Text style={styles.additionalRemoveText}>Remover</Text>
                          </TouchableOpacity>
                        </View>

                        <View style={styles.additionalInputGroup}>
                          <Text style={styles.label}>Rótulo exibido</Text>
                          <TextInput
                            style={styles.input}
                            placeholder="Ex.: Recebedor"
                            placeholderTextColor="#94A3B8"
                            value={field.label}
                            onChangeText={(text) =>
                              handleUpdateAdditionalField(field.id, { label: text })
                            }
                          />
                        </View>

                        <View style={styles.additionalInputGroup}>
                          <Text style={styles.label}>Chave interna</Text>
                          <TextInput
                            style={styles.input}
                            placeholder="Ex.: recebedor"
                            placeholderTextColor="#94A3B8"
                            autoCapitalize="none"
                            value={field.key}
                            onChangeText={(text) =>
                              handleUpdateAdditionalField(field.id, { key: text })
                            }
                          />
                          <Text style={styles.additionalKeyHint}>
                            Será utilizada na integração com a API.
                          </Text>
                        </View>

                        <Text style={[styles.label, styles.additionalLabel]}>Onde exibir</Text>
                        <View style={styles.chipRow}>
                          {STAGE_OPTIONS.map((option) => {
                            const selected = field.stage === option.value;
                            return (
                              <TouchableOpacity
                                key={option.value}
                                style={[
                                  styles.chip,
                                  selected && styles.chipSelected,
                                ]}
                                onPress={() =>
                                  handleUpdateAdditionalField(field.id, {
                                    stage: option.value,
                                  })
                                }
                                activeOpacity={0.85}
                              >
                                <Text
                                  style={[
                                    styles.chipText,
                                    selected && styles.chipTextSelected,
                                  ]}
                                >
                                  {option.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        <Text style={[styles.label, styles.additionalLabel]}>Tipo da resposta</Text>
                        <View style={styles.chipRow}>
                          {FIELD_TYPES.map((option) => {
                            const selected = field.type === option.value;
                            return (
                              <TouchableOpacity
                                key={option.value}
                                style={[
                                  styles.chip,
                                  selected && styles.chipSelected,
                                ]}
                                onPress={() =>
                                  handleUpdateAdditionalField(field.id, {
                                    type: option.value,
                                  })
                                }
                                activeOpacity={0.85}
                              >
                                <Text
                                  style={[
                                    styles.chipText,
                                    selected && styles.chipTextSelected,
                                  ]}
                                >
                                  {option.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        {field.type === "select" ? (
                          <View style={styles.additionalInputGroup}>
                            <Text style={styles.label}>Opções (uma por linha)</Text>
                            <TextInput
                              style={[styles.input, styles.multiline, styles.optionsInput]}
                              placeholder={"Ex.: Aprovado\nReprovado"}
                              placeholderTextColor="#94A3B8"
                              multiline
                              value={field.optionsText}
                              onChangeText={(text) =>
                                handleUpdateAdditionalField(field.id, {
                                  optionsText: text,
                                })
                              }
                            />
                          </View>
                        ) : null}

                        <View style={styles.switchRow}>
                          <Text style={styles.switchLabel}>Campo obrigatório</Text>
                          <Switch
                            value={Boolean(field.is_required)}
                            onValueChange={(value) =>
                              handleUpdateAdditionalField(field.id, {
                                is_required: value,
                              })
                            }
                            trackColor={{ false: "#94A3B8", true: "#2563EB" }}
                            thumbColor={field.is_required ? "#FFFFFF" : undefined}
                          />
                        </View>
                      </View>
                    );
                  })}

                  <TouchableOpacity
                    style={[styles.addFieldButton, styles.addFieldButtonGhost]}
                    onPress={handleAddAdditionalField}
                    activeOpacity={0.9}
                  >
                    <Ionicons name="add-circle-outline" size={18} color="#2563EB" />
                    <Text style={styles.addFieldButtonText}>Adicionar outro campo</Text>
                  </TouchableOpacity>
                </>
              )}

              {!!formError && <Text style={styles.formError}>{formError}</Text>}

              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Campos administrativos</Text>
                <Text style={styles.sectionDescription}>
                  Informações adicionais exigidas pela equipe administrativa ao
                  encerrar um RDO.
                </Text>
              </View>

              {administrativeFields.length === 0 ? (
                <TouchableOpacity
                  style={styles.addFieldButton}
                  onPress={handleAddAdministrativeField}
                  activeOpacity={0.9}
                >
                  <Ionicons name="add-circle-outline" size={18} color="#2563EB" />
                  <Text style={styles.addFieldButtonText}>Adicionar campo administrativo</Text>
                </TouchableOpacity>
              ) : (
                <>
                  {administrativeFields.map((field, index) => {
                    const key = field.id || `${field.key || "admin"}-${index}`;
                    return (
                      <View key={key} style={styles.additionalCard}>
                        <View style={styles.additionalCardHeader}>
                          <Text style={styles.additionalCardTitle}>
                            Campo administrativo {index + 1}
                          </Text>
                          <TouchableOpacity
                            onPress={() => handleRemoveAdministrativeField(field.id)}
                            style={styles.additionalRemoveButton}
                            accessibilityRole="button"
                            accessibilityLabel={`Remover campo administrativo ${index + 1}`}
                          >
                            <Text style={styles.additionalRemoveText}>Remover</Text>
                          </TouchableOpacity>
                        </View>

                        <View style={styles.additionalInputGroup}>
                          <Text style={styles.label}>Rótulo exibido</Text>
                          <TextInput
                            style={styles.input}
                            placeholder="Ex.: Responsável administrativo"
                            placeholderTextColor="#94A3B8"
                            value={field.label}
                            onChangeText={(text) =>
                              handleUpdateAdministrativeField(field.id, { label: text })
                            }
                          />
                        </View>

                        <View style={styles.additionalInputGroup}>
                          <Text style={styles.label}>Chave interna</Text>
                          <TextInput
                            style={styles.input}
                            placeholder="Ex.: responsavel_adm"
                            placeholderTextColor="#94A3B8"
                            autoCapitalize="none"
                            value={field.key}
                            onChangeText={(text) =>
                              handleUpdateAdministrativeField(field.id, { key: text })
                            }
                          />
                          <Text style={styles.additionalKeyHint}>
                            Será utilizada na integração com a API.
                          </Text>
                        </View>

                        <Text style={[styles.label, styles.additionalLabel]}>Tipo da resposta</Text>
                        <View style={styles.chipRow}>
                          {FIELD_TYPES.map((option) => {
                            const selected = field.type === option.value;
                            return (
                              <TouchableOpacity
                                key={option.value}
                                style={[styles.chip, selected && styles.chipSelected]}
                                onPress={() =>
                                  handleUpdateAdministrativeField(field.id, {
                                    type: option.value,
                                  })
                                }
                                activeOpacity={0.85}
                              >
                                <Text
                                  style={[styles.chipText, selected && styles.chipTextSelected]}
                                >
                                  {option.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        {field.type === "select" ? (
                          <View style={styles.additionalInputGroup}>
                            <Text style={styles.label}>Opções (uma por linha)</Text>
                            <TextInput
                              style={[styles.input, styles.multiline, styles.optionsInput]}
                              placeholder={"Ex.: Aprovado\nReprovado"}
                              placeholderTextColor="#94A3B8"
                              multiline
                              value={field.optionsText}
                              onChangeText={(text) =>
                                handleUpdateAdministrativeField(field.id, {
                                  optionsText: text,
                                })
                              }
                            />
                          </View>
                        ) : null}

                        <View style={styles.switchRow}>
                          <Text style={styles.switchLabel}>Campo obrigatório</Text>
                          <Switch
                            value={Boolean(field.is_required)}
                            onValueChange={(value) =>
                              handleUpdateAdministrativeField(field.id, {
                                is_required: value,
                              })
                            }
                            trackColor={{ false: "#94A3B8", true: "#2563EB" }}
                            thumbColor={field.is_required ? "#FFFFFF" : undefined}
                          />
                        </View>
                      </View>
                    );
                  })}

                  <TouchableOpacity
                    style={[styles.addFieldButton, styles.addFieldButtonGhost]}
                    onPress={handleAddAdministrativeField}
                    activeOpacity={0.9}
                  >
                    <Ionicons name="add-circle-outline" size={18} color="#2563EB" />
                    <Text style={styles.addFieldButtonText}>Adicionar outro campo administrativo</Text>
                  </TouchableOpacity>
                </>
              )}

              <TouchableOpacity
                style={[styles.saveButton, saving && styles.saveButtonDisabled]}
                onPress={handleSubmit}
                disabled={saving}
              >
                {saving ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Ionicons name="save-outline" size={20} color="#FFF" />
                )}
                <Text style={styles.saveButtonText}>
                  {formMode === "create" ? "Salvar contrato" : "Atualizar contrato"}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <Modal visible={selectorVisible} animationType="fade" transparent onRequestClose={closeSelector}>
        <View style={styles.selectorBackdrop}>
          <View style={styles.selectorModal}>
            <View style={styles.selectorHeader}>
              <Text style={styles.selectorTitle}>{getSelectorTitle()}</Text>
              <TouchableOpacity onPress={closeSelector}>
                <Ionicons name="close" size={22} color="#2563EB" />
              </TouchableOpacity>
            </View>

            <View style={styles.searchContainerAlt}>
              <Ionicons name="search" size={18} color="#94A3B8" />
              <TextInput
                style={styles.searchInputAlt}
                placeholder="Buscar"
                placeholderTextColor="#94A3B8"
                value={selectorQuery}
                onChangeText={setSelectorQuery}
                autoCapitalize="none"
              />
            </View>

            {optionsLoading ? (
              <View style={styles.selectorLoading}>
                <ActivityIndicator size="large" color="#2563EB" />
                <Text style={styles.loadingText}>Carregando opções...</Text>
              </View>
            ) : (
              <FlatList
                data={selectorItems}
                keyExtractor={(item) => String(item.id)}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.selectorItem}
                    onPress={() => handleSelectItem(item)}
                  >
                    <Text style={styles.selectorItemText}>{selectorLabel(item)}</Text>
                  </TouchableOpacity>
                )}
                ListEmptyComponent={() => (
                  <View style={styles.emptySelector}>
                    <Text style={styles.emptySelectorText}>Nenhum resultado encontrado.</Text>
                  </View>
                )}
              />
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
    backgroundColor: "#E2E8F0",
  },
  header: {
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 24,
    backgroundColor: "#2563EB",
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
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
  entityFilter: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 8,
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
    justifyContent: "space-between",
    paddingHorizontal: 24,
    paddingVertical: 16,
    gap: 12,
  },
  searchContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFF",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    color: "#0F172A",
    fontSize: 15,
  },
  primaryButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#2563EB",
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 14,
  },
  primaryButtonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "600",
    marginLeft: 8,
  },
  listContainer: {
    flex: 1,
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  loadingWrapper: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    marginTop: 12,
    fontSize: 15,
    color: "#94A3B8",
  },
  card: {
    backgroundColor: "#FFF",
    borderRadius: 18,
    padding: 18,
    marginBottom: 16,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 3,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  cardTitleWrapper: {
    flex: 1,
    paddingRight: 12,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  cardSubtitle: {
    marginTop: 4,
    fontSize: 14,
    color: "#94A3B8",
  },
  cardActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
    gap: 8,
  },
  infoText: {
    flex: 1,
    fontSize: 14,
    color: "#94A3B8",
  },
  infoHighlight: {
    color: "#0F172A",
    fontWeight: "600",
  },
  emptyListContainer: {
    flexGrow: 1,
    paddingVertical: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 48,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    marginTop: 16,
    fontSize: 18,
    fontWeight: "600",
    color: "#0F172A",
  },
  emptyDescription: {
    marginTop: 8,
    fontSize: 14,
    color: "#94A3B8",
    textAlign: "center",
    lineHeight: 20,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "flex-end",
  },
  modalContainer: {
    backgroundColor: "#FFF",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: "90%",
  },
  modalContent: {
    paddingHorizontal: 24,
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
    width: 36,
    height: 36,
    borderRadius: 18,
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
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: "#0F172A",
    backgroundColor: "#FFF",
  },
  multiline: {
    height: 80,
    textAlignVertical: "top",
  },
  selectorWrapper: {
    marginBottom: 16,
  },
  selectorButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFF",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  selectorTextWrapper: {
    flex: 1,
  },
  selectorLabel: {
    fontSize: 13,
    color: "#94A3B8",
    marginBottom: 2,
  },
  selectorValue: {
    fontSize: 15,
    color: "#0F172A",
    fontWeight: "600",
  },
  selectorPlaceholder: {
    color: "#94A3B8",
    fontWeight: "500",
  },
  selectorClear: {
    position: "absolute",
    right: 12,
    top: 12,
    padding: 4,
  },
  sectionHeader: {
    marginTop: 8,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0F172A",
  },
  sectionDescription: {
    marginTop: 4,
    fontSize: 13,
    color: "#94A3B8",
    lineHeight: 18,
  },
  addFieldButton: {
    marginTop: 8,
    marginBottom: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#2563EB",
    borderRadius: 14,
    backgroundColor: "#E2E8F0",
  },
  addFieldButtonGhost: {
    marginTop: 12,
  },
  addFieldButtonText: {
    color: "#2563EB",
    fontSize: 15,
    fontWeight: "600",
  },
  additionalCard: {
    backgroundColor: "#FFF",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    padding: 16,
    marginTop: 12,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  additionalCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  additionalCardTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#0F172A",
  },
  additionalRemoveButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  additionalRemoveText: {
    color: "#DC2626",
    fontSize: 12,
    fontWeight: "600",
  },
  additionalInputGroup: {
    marginBottom: 16,
  },
  additionalKeyHint: {
    marginTop: 4,
    fontSize: 12,
    color: "#94A3B8",
  },
  additionalLabel: {
    marginTop: 4,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
    marginBottom: 16,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#94A3B8",
    backgroundColor: "#E2E8F0",
  },
  chipSelected: {
    backgroundColor: "#2563EB",
    borderColor: "#2563EB",
  },
  chipText: {
    color: "#2563EB",
    fontSize: 13,
    fontWeight: "600",
  },
  chipTextSelected: {
    color: "#FFF",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
  },
  optionsInput: {
    minHeight: 90,
  },
  formError: {
    color: "#DC2626",
    fontSize: 14,
    marginBottom: 12,
  },
  saveButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2563EB",
    paddingVertical: 14,
    borderRadius: 16,
    gap: 10,
    marginTop: 8,
  },
  saveButtonDisabled: {
    opacity: 0.7,
  },
  saveButtonText: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "600",
  },
  selectorBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    padding: 24,
  },
  selectorModal: {
    backgroundColor: "#FFF",
    borderRadius: 20,
    padding: 20,
    maxHeight: "80%",
  },
  selectorHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  selectorTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  searchContainerAlt: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
    gap: 8,
  },
  searchInputAlt: {
    flex: 1,
    fontSize: 15,
    color: "#0F172A",
  },
  selectorLoading: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
  },
  selectorItem: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E2E8F0",
  },
  selectorItemText: {
    fontSize: 15,
    color: "#0F172A",
  },
  emptySelector: {
    paddingVertical: 32,
    alignItems: "center",
  },
  emptySelectorText: {
    fontSize: 14,
    color: "#94A3B8",
  },
});
