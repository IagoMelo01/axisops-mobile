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
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import api from "../api/api";
import { cacheService, CacheKeys } from "../services/cache";
import {
  AVAILABLE_FUEL_TYPES,
  normalizeFuelTypes,
  orderFuelTypes,
} from "../utils/fuel";
import { EntityContext } from "../contexts/EntityContext";
import EntitySelector from "../components/EntitySelector";
import { extractListData, extractRecordData, getApiErrorMessage } from "../utils/apiResponse";
import { idsEqual, matchesCurrentEntity, resolveEntityId } from "../utils/entity";

const emptyForm = {
  plate: "",
  make: "",
  model: "",
  year: "",
  mileage: "",
  fuel_types: [],
  tank_capacity: "",
  contract: null,
  checklist_template: null,
};

const normalizePlate = (value = "") => value.trim().toUpperCase();

const parseFloatInput = (value) => {
  if (value == null) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const text = String(value).trim();
  if (!text) return null;
  const normalized = text.replace(/\s+/g, "").replace(/,/g, ".");
  const parsed = Number(normalized);
  return Number.isNaN(parsed) ? null : parsed;
};

const formatContractOption = (contract) => {
  if (!contract) return "";
  return contract.name || contract.description || `Contrato #${contract.id}`;
};

const formatTemplateOption = (template) => {
  if (!template) return "";
  return template.name || template.description || `Checklist #${template.id}`;
};

const filterItems = (items, query, getLabel) => {
  if (!query) return items;
  const term = query.toLowerCase();
  return items.filter((item) => getLabel(item).toLowerCase().includes(term));
};

const getEntityId = (item) => resolveEntityId(item);

const resolveCompanyIdFromContract = (contract) => {
  if (!contract || typeof contract !== "object") {
    return null;
  }

  return (
    contract.company_id ??
    contract.company?.id ??
    contract.contracted_id ??
    contract.contracted?.id ??
    contract.contractor_id ??
    contract.contractor?.id ??
    null
  );
};

const filterByEntity = (items, entityId) => {
  if (!entityId) {
    return items;
  }

  return items.filter((item) => {
    return matchesCurrentEntity(item, entityId, { allowMissing: true });
  });
};

const getCacheScope = (entityId) => (entityId != null ? entityId : undefined);

export default function ManageVehiclesScreen() {
  const {
    isSuperAdmin,
    currentEntityId,
    entities,
    loadingEntities,
    setCurrentEntity,
    refreshEntities,
  } = useContext(EntityContext);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");

  const [modalVisible, setModalVisible] = useState(false);
  const [formMode, setFormMode] = useState("create");
  const [selectedVehicle, setSelectedVehicle] = useState(null);
  const [formData, setFormData] = useState({ ...emptyForm });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [customFuelInput, setCustomFuelInput] = useState("");
  const [deletingId, setDeletingId] = useState(null);

  const [contracts, setContracts] = useState([]);
  const [checklistTemplates, setChecklistTemplates] = useState([]);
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
      setVehicles([]);
      setContracts([]);
      setChecklistTemplates([]);
      return () => {
        active = false;
      };
    }

    (async () => {
      const [cachedVehicles, cachedContracts, cachedTemplates] = await Promise.all([
        cacheService.getScoped(CacheKeys.VEHICLES, cacheScope, []),
        cacheService.getScoped(CacheKeys.CONTRACTS, cacheScope, []),
        cacheService.getScoped(CacheKeys.CHECKLIST_TEMPLATES, cacheScope, []),
      ]);

      if (!active) return;

      setVehicles(Array.isArray(cachedVehicles) ? cachedVehicles : []);
      setContracts(Array.isArray(cachedContracts) ? cachedContracts : []);
      setChecklistTemplates(Array.isArray(cachedTemplates) ? cachedTemplates : []);
    })();

    const unsubscribeVehicles = cacheService.subscribeScoped(
      CacheKeys.VEHICLES,
      cacheScope,
      (value) => {
        if (!active) return;
        setVehicles(Array.isArray(value) ? value : []);
      }
    );

    const unsubscribeContracts = cacheService.subscribeScoped(
      CacheKeys.CONTRACTS,
      cacheScope,
      (value) => {
        if (!active) return;
        setContracts(Array.isArray(value) ? value : []);
      }
    );

    const unsubscribeTemplates = cacheService.subscribeScoped(
      CacheKeys.CHECKLIST_TEMPLATES,
      cacheScope,
      (value) => {
        if (!active) return;
        setChecklistTemplates(Array.isArray(value) ? value : []);
      }
    );

    return () => {
      active = false;
      unsubscribeVehicles();
      unsubscribeContracts();
      unsubscribeTemplates();
    };
  }, [cacheScope, isSuperAdmin, resolvedEntityId]);

  const selectedFuelTypes = useMemo(
    () => orderFuelTypes(normalizeFuelTypes(formData.fuel_types)),
    [formData.fuel_types]
  );

  const selectedFuelSet = useMemo(() => {
    return new Set(selectedFuelTypes.map((fuel) => fuel.toLowerCase()));
  }, [selectedFuelTypes]);

  const activeEntity = useMemo(() => {
    if (!resolvedEntityId) return null;
    return (
      availableEntities.find((item) => idsEqual(item?.id ?? item, resolvedEntityId)) ||
      null
    );
  }, [availableEntities, resolvedEntityId]);

  const emptyVehiclesDescription = useMemo(() => {
    if (isSuperAdmin && !resolvedEntityId) {
      return "Selecione uma entidade para visualizar os veículos.";
    }
    if (resolvedEntityId) {
      if (activeEntity?.name) {
        return `Nenhum veículo cadastrado para ${activeEntity.name}.`;
      }
      return "Nenhum veículo cadastrado para a entidade selecionada.";
    }
    return "Cadastre um novo veículo para começar a montar sua frota.";
  }, [isSuperAdmin, resolvedEntityId, activeEntity]);

  const handleToggleFuelType = (fuel) => {
    if (!fuel) return;
    setFormData((prev) => {
      const current = normalizeFuelTypes(prev.fuel_types);
      const exists = current.some(
        (item) => item.toLowerCase() === fuel.toLowerCase()
      );
      const next = exists
        ? current.filter((item) => item.toLowerCase() !== fuel.toLowerCase())
        : [...current, fuel];
      return {
        ...prev,
        fuel_types: orderFuelTypes(next),
      };
    });
  };

  const handleAddCustomFuel = () => {
    const value = customFuelInput.trim();
    if (!value) return;
    handleToggleFuelType(value);
    setCustomFuelInput("");
  };

  const loadVehicles = useCallback(
    async ({
      silent = false,
      refreshing: shouldRefresh = false,
    } = {}) => {
      const entityIdForRequest = resolvedEntityId;
      const scope = getCacheScope(entityIdForRequest);

      if (isSuperAdmin && !entityIdForRequest) {
        setVehicles([]);
        if (shouldRefresh) {
          setRefreshing(false);
        } else if (!silent) {
          setLoading(false);
        }
        await cacheService.setScoped(CacheKeys.VEHICLES, scope, []);
        return;
      }

      try {
        if (shouldRefresh) {
          setRefreshing(true);
        } else if (!silent) {
          setLoading(true);
        }
        const fetchVehiclesForScope = async () => {
          const config = entityIdForRequest
            ? { params: { entity_id: entityIdForRequest } }
            : {};
          const response = await api.get("/vehicles", config);
          const data = extractListData(response, []);
          return filterByEntity(data, entityIdForRequest);
        };

        const vehiclesData = await cacheService.syncScoped(
          CacheKeys.VEHICLES,
          scope,
          fetchVehiclesForScope,
          { fallbackToCache: true }
        );

        if (Array.isArray(vehiclesData)) {
          setVehicles(vehiclesData);
        } else {
          const cached = await cacheService.getScoped(
            CacheKeys.VEHICLES,
            scope,
            []
          );
          setVehicles(Array.isArray(cached) ? cached : []);
        }
      } catch (error) {
        console.error("Falha ao carregar veículos", error);
        const cached = await cacheService.getScoped(
          CacheKeys.VEHICLES,
          scope,
          []
        );
        setVehicles(Array.isArray(cached) ? cached : []);
        const message =
          error.response?.data?.message ||
          "Não foi possível carregar a lista de veículos.";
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
        setContracts([]);
        setChecklistTemplates([]);
        if (!silent) {
          setOptionsLoading(false);
        }
        await Promise.all([
          cacheService.setScoped(CacheKeys.CONTRACTS, scope, []),
          cacheService.setScoped(CacheKeys.CHECKLIST_TEMPLATES, scope, []),
        ]);
        return;
      }

      try {
        if (!silent) {
          setOptionsLoading(true);
        }

        const fetchContracts = async () => {
          const params = entityIdForRequest
            ? { params: { entity_id: entityIdForRequest } }
            : {};
          const response = await api.get("/contracts", params);
          const data = extractListData(response, []);
          return filterByEntity(data, entityIdForRequest);
        };

        const fetchTemplates = async () => {
          const params = entityIdForRequest
            ? { params: { entity_id: entityIdForRequest } }
            : {};
          const response = await api.get("/checklist-templates", params);
          const data = extractListData(response, []);
          return filterByEntity(data, entityIdForRequest);
        };

        const [contractsData, templatesData] = await Promise.all([
          cacheService.syncScoped(CacheKeys.CONTRACTS, scope, fetchContracts, {
            fallbackToCache: true,
          }),
          cacheService.syncScoped(
            CacheKeys.CHECKLIST_TEMPLATES,
            scope,
            fetchTemplates,
            { fallbackToCache: true }
          ),
        ]);

        if (Array.isArray(contractsData)) {
          setContracts(contractsData);
        } else {
          const cachedContracts = await cacheService.getScoped(
            CacheKeys.CONTRACTS,
            scope,
            []
          );
          setContracts(Array.isArray(cachedContracts) ? cachedContracts : []);
        }

        if (Array.isArray(templatesData)) {
          setChecklistTemplates(templatesData);
        } else {
          const cachedTemplates = await cacheService.getScoped(
            CacheKeys.CHECKLIST_TEMPLATES,
            scope,
            []
          );
          setChecklistTemplates(Array.isArray(cachedTemplates) ? cachedTemplates : []);
        }
      } catch (error) {
        console.error("Falha ao carregar contratos ou templates", error);
        const [cachedContracts, cachedTemplates] = await Promise.all([
          cacheService.getScoped(CacheKeys.CONTRACTS, scope, []),
          cacheService.getScoped(CacheKeys.CHECKLIST_TEMPLATES, scope, []),
        ]);
        setContracts(Array.isArray(cachedContracts) ? cachedContracts : []);
        setChecklistTemplates(
          Array.isArray(cachedTemplates) ? cachedTemplates : []
        );
        Alert.alert(
          "Erro",
          "Não foi possível carregar contratos e templates de checklist."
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
        cacheService.buildScopedKey(CacheKeys.VEHICLES, getCacheScope(null))
      );
      cacheService.stopPeriodicSync(
        cacheService.buildScopedKey(CacheKeys.CONTRACTS, getCacheScope(null))
      );
      cacheService.stopPeriodicSync(
        cacheService.buildScopedKey(
          CacheKeys.CHECKLIST_TEMPLATES,
          getCacheScope(null)
        )
      );
      return undefined;
    }

    const entityIdForRequest = resolvedEntityId;
    const scope = getCacheScope(entityIdForRequest);

    const vehicleFetcher = async () => {
      const config = entityIdForRequest
        ? { params: { entity_id: entityIdForRequest } }
        : {};
      const response = await api.get("/vehicles", config);
      const data = extractListData(response, []);
      return filterByEntity(data, entityIdForRequest);
    };

    const contractFetcher = async () => {
      const params = entityIdForRequest
        ? { params: { entity_id: entityIdForRequest } }
        : {};
      const response = await api.get("/contracts", params);
      const data = extractListData(response, []);
      return filterByEntity(data, entityIdForRequest);
    };

    const templateFetcher = async () => {
      const params = entityIdForRequest
        ? { params: { entity_id: entityIdForRequest } }
        : {};
      const response = await api.get("/checklist-templates", params);
      const data = extractListData(response, []);
      return filterByEntity(data, entityIdForRequest);
    };

    const stopVehicles = cacheService.startScopedPeriodicSync(
      CacheKeys.VEHICLES,
      scope,
      vehicleFetcher,
      { interval: 5 * 60 * 1000 }
    );

    const stopContracts = cacheService.startScopedPeriodicSync(
      CacheKeys.CONTRACTS,
      scope,
      contractFetcher,
      { interval: 10 * 60 * 1000 }
    );

    const stopTemplates = cacheService.startScopedPeriodicSync(
      CacheKeys.CHECKLIST_TEMPLATES,
      scope,
      templateFetcher,
      { interval: 10 * 60 * 1000 }
    );

    return () => {
      stopVehicles?.();
      stopContracts?.();
      stopTemplates?.();
    };
  }, [isSuperAdmin, resolvedEntityId]);

  useEffect(() => {
    loadVehicles();
    loadReferenceData();
  }, [loadVehicles, loadReferenceData]);

  const contractMap = useMemo(() => {
    const map = new Map();
    contracts.forEach((contract) => {
      if (contract?.id != null) {
        map.set(contract.id, contract);
      }
    });
    return map;
  }, [contracts]);

  const templateMap = useMemo(() => {
    const map = new Map();
    checklistTemplates.forEach((template) => {
      if (template?.id != null) {
        map.set(template.id, template);
      }
    });
    return map;
  }, [checklistTemplates]);

  const filteredVehicles = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return vehicles;

    return vehicles.filter((vehicle) => {
      const plateMatch = vehicle.plate?.toLowerCase().includes(term);
      const makeMatch = vehicle.make?.toLowerCase().includes(term);
      const modelMatch = vehicle.model?.toLowerCase().includes(term);
      const contract =
        vehicle.contract || contractMap.get(vehicle.contract_id);
      const checklist =
        vehicle.checklist_template || templateMap.get(vehicle.checklist_template_id);
      const contractLabel = contract?.name?.toLowerCase() || "";
      const checklistLabel = checklist?.name?.toLowerCase() || "";
      return (
        plateMatch ||
        makeMatch ||
        modelMatch ||
        (contractLabel && contractLabel.includes(term)) ||
        (checklistLabel && checklistLabel.includes(term))
      );
    });
  }, [vehicles, searchTerm, contractMap, templateMap]);

  const openCreateModal = () => {
    if (isSuperAdmin && !resolvedEntityId) {
      Alert.alert(
        "Selecione uma entidade",
        "Escolha uma entidade para cadastrar veículos."
      );
      return;
    }
    setFormMode("create");
    setSelectedVehicle(null);
    setFormData({ ...emptyForm });
    setFormError("");
    setCustomFuelInput("");
    setModalVisible(true);
  };

  const openEditModal = (vehicle) => {
    const vehicleEntityId = getEntityId(vehicle);
    if (vehicleEntityId && resolvedEntityId && !idsEqual(vehicleEntityId, resolvedEntityId)) {
      Alert.alert(
        "Entidade diferente",
        "Este veículo pertence a outra entidade e não pode ser editado."
      );
      return;
    }
    setFormMode("edit");
    setSelectedVehicle(vehicle);
    setFormData({
      plate: vehicle.plate || "",
      make: vehicle.make || "",
      model: vehicle.model || "",
      year: vehicle.year ? String(vehicle.year) : "",
      mileage: vehicle.mileage ? String(vehicle.mileage) : "",
      fuel_types: orderFuelTypes(
        normalizeFuelTypes(vehicle.fuel_types || vehicle.fuel_type)
      ),
      tank_capacity:
        vehicle.tank_capacity != null && vehicle.tank_capacity !== ""
          ? String(vehicle.tank_capacity)
          : "",
      contract: vehicle.contract || contractMap.get(vehicle.contract_id) || null,
      checklist_template:
        vehicle.checklist_template || templateMap.get(vehicle.checklist_template_id) || null,
    });
    setFormError("");
    setCustomFuelInput("");
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setSelectedVehicle(null);
    setSaving(false);
    setFormError("");
    setFormData({ ...emptyForm });
    setCustomFuelInput("");
  };

  const handleDeleteVehicle = (vehicle) => {
    Alert.alert(
      "Excluir veículo",
      `Tem certeza que deseja remover o veículo ${vehicle.plate || "selecionado"}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Excluir",
          style: "destructive",
          onPress: async () => {
            try {
              setDeletingId(vehicle.id);
              const config = {};
              if (resolvedEntityId) {
                config.params = { entity_id: resolvedEntityId };
              }
              await api.delete(`/vehicles/${vehicle.id}`, config);
              setVehicles((prev) => {
                const next = prev.filter((item) => item.id !== vehicle.id);
                cacheService.setScoped(
                  CacheKeys.VEHICLES,
                  cacheScope,
                  next
                );
                return next;
              });
              Alert.alert("Sucesso", "Veículo excluído com sucesso.");
            } catch (error) {
              console.error("Erro ao excluir veículo", error);
              const message =
                error.response?.data?.message ||
                "Não foi possível excluir o veículo.";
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
      plate: normalizePlate(formData.plate),
    };

    if (resolvedEntityId != null) {
      payload.entity_id = resolvedEntityId;
    }

    if (!payload.plate) {
      setFormError("Informe a placa do veículo.");
      return;
    }

    if (!formData.checklist_template?.id) {
      setFormError("Selecione um template de checklist.");
      return;
    }

    payload.checklist_template_id = formData.checklist_template.id;

    const make = formData.make.trim();
    const model = formData.model.trim();
    const yearDigits = formData.year.replace(/\D/g, "");
    const mileageDigits = formData.mileage.replace(/\D/g, "");

    if (make) payload.make = make;
    if (model) payload.model = model;
    if (yearDigits) {
      const yearNumber = Number(yearDigits);
      if (!Number.isNaN(yearNumber)) {
        payload.year = yearNumber;
      }
    }
    if (mileageDigits) {
      const mileageNumber = Number(mileageDigits);
      if (!Number.isNaN(mileageNumber)) {
        payload.mileage = mileageNumber;
      }
    }

    const fuelTypes = orderFuelTypes(normalizeFuelTypes(formData.fuel_types));
    if (fuelTypes.length) {
      payload.fuel_types = fuelTypes;
      payload.fuel_type = fuelTypes.join(", ");
    } else if (formMode === "edit") {
      payload.fuel_types = [];
      if (
        normalizeFuelTypes(
          selectedVehicle?.fuel_types || selectedVehicle?.fuel_type
        ).length
      ) {
        payload.fuel_type = null;
      }
    }

    const tankCapacityNumber = parseFloatInput(formData.tank_capacity);
    if (tankCapacityNumber != null) {
      payload.tank_capacity = tankCapacityNumber;
    } else if (
      formMode === "edit" &&
      selectedVehicle?.tank_capacity != null &&
      selectedVehicle?.tank_capacity !== ""
    ) {
      payload.tank_capacity = null;
    }

    if (formData.contract?.id) {
      payload.contract_id = formData.contract.id;
    } else if (
      formMode === "edit" &&
      (selectedVehicle?.contract_id || selectedVehicle?.contract?.id)
    ) {
      payload.contract_id = null;
    }

    const inferredCompanyId = resolveCompanyIdFromContract(formData.contract);
    const currentVehicleCompanyId =
      selectedVehicle?.company_id ?? selectedVehicle?.company?.id ?? null;
    if (inferredCompanyId != null) {
      payload.company_id = inferredCompanyId;
    } else if (formMode === "edit" && currentVehicleCompanyId != null) {
      payload.company_id = currentVehicleCompanyId;
    }

    setSaving(true);

    try {
      if (formMode === "create") {
        const response = await api.post("/vehicles", payload);
        const created = extractRecordData(response, {
          ...payload,
          id: Date.now(),
        }, ["vehicle"]);
        created.entity_id = getEntityId(created) ?? resolvedEntityId;
        if (payload.fuel_types !== undefined) {
          created.fuel_types = payload.fuel_types;
        }
        if (payload.fuel_type !== undefined && created.fuel_type === undefined) {
          created.fuel_type = payload.fuel_type;
        }
        if (
          payload.tank_capacity !== undefined &&
          created.tank_capacity === undefined
        ) {
          created.tank_capacity = payload.tank_capacity;
        }
        if (formData.contract) {
          created.contract = formData.contract;
          created.contract_id = formData.contract.id;
        } else {
          created.contract = null;
          created.contract_id = null;
        }
        if (payload.company_id != null) {
          created.company_id = payload.company_id;
        }
        if (formData.checklist_template) {
          created.checklist_template = formData.checklist_template;
          created.checklist_template_id = formData.checklist_template.id;
        }
        setVehicles((prev) => {
          const next = [created, ...prev];
          cacheService.setScoped(CacheKeys.VEHICLES, cacheScope, next);
          return next;
        });
        Alert.alert("Sucesso", "Veículo cadastrado com sucesso.");
      } else if (selectedVehicle) {
        const response = await api.put(`/vehicles/${selectedVehicle.id}`, payload);
        const updated = extractRecordData(
          response,
          { ...selectedVehicle, ...payload },
          ["vehicle"]
        );
        updated.entity_id = getEntityId(updated) ?? resolvedEntityId;
        if (payload.fuel_types !== undefined) {
          updated.fuel_types = payload.fuel_types;
        }
        if (payload.fuel_type !== undefined) {
          updated.fuel_type = payload.fuel_type;
        }
        if (payload.tank_capacity !== undefined) {
          updated.tank_capacity = payload.tank_capacity;
        }
        if (formData.contract) {
          updated.contract = formData.contract;
          updated.contract_id = formData.contract.id;
        } else {
          updated.contract = null;
          updated.contract_id = null;
        }
        if (payload.company_id !== undefined) {
          updated.company_id = payload.company_id;
        }
        if (formData.checklist_template) {
          updated.checklist_template = formData.checklist_template;
          updated.checklist_template_id = formData.checklist_template.id;
        }
        setVehicles((prev) => {
          const next = prev.map((item) =>
            item.id === selectedVehicle.id ? updated : item
          );
          cacheService.setScoped(CacheKeys.VEHICLES, cacheScope, next);
          return next;
        });
        Alert.alert("Sucesso", "Veículo atualizado com sucesso.");
      }
      closeModal();
    } catch (error) {
      console.error("Erro ao salvar veículo", error);
      const message = getApiErrorMessage(
        error,
        "Não foi possível salvar o veículo. Tente novamente."
      );
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const openSelector = (type) => {
    if (isSuperAdmin && !resolvedEntityId) {
      Alert.alert(
        "Selecione uma entidade",
        "Escolha uma entidade para selecionar contratos ou templates."
      );
      return;
    }
    if (!optionsLoading) {
      if (type === "contract" && contracts.length === 0) {
        loadReferenceData();
      }
      if (type === "checklist" && checklistTemplates.length === 0) {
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

  const selectorItems = useMemo(() => {
    if (selectorType === "contract") {
      const source = resolvedEntityId
        ? contracts.filter((item) => {
            const entityId = getEntityId(item);
            return entityId == null || idsEqual(entityId, resolvedEntityId);
          })
        : contracts;
      return filterItems(source, selectorQuery.trim(), (item) =>
        formatContractOption(item) || `Contrato #${item.id}`
      );
    }
    if (selectorType === "checklist") {
      const source = resolvedEntityId
        ? checklistTemplates.filter((item) => {
            const entityId = getEntityId(item);
            return entityId == null || idsEqual(entityId, resolvedEntityId);
          })
        : checklistTemplates;
      return filterItems(
        source,
        selectorQuery.trim(),
        (item) => formatTemplateOption(item) || `Checklist #${item.id}`
      );
    }
    return [];
  }, [
    selectorType,
    selectorQuery,
    contracts,
    checklistTemplates,
    resolvedEntityId,
  ]);

  const selectorTitle = selectorType === "contract"
    ? "Selecionar contrato"
    : selectorType === "checklist"
    ? "Selecionar template"
    : "";

  const selectorLabel = (item) => {
    if (selectorType === "contract") {
      return formatContractOption(item) || `Contrato #${item.id}`;
    }
    if (selectorType === "checklist") {
      return formatTemplateOption(item) || `Checklist #${item.id}`;
    }
    return "";
  };

  const handleSelectOption = (item) => {
    if (!item) return;
    const itemEntityId = getEntityId(item);
    if (resolvedEntityId && itemEntityId && !idsEqual(itemEntityId, resolvedEntityId)) {
      Alert.alert(
        "Entidade incompatível",
        "Selecione um registro pertencente à entidade ativa."
      );
      return;
    }
    if (selectorType === "contract") {
      setFormData((prev) => ({ ...prev, contract: item }));
    } else if (selectorType === "checklist") {
      setFormData((prev) => ({ ...prev, checklist_template: item }));
    }
    closeSelector();
  };

  const getContractLabel = (vehicle) => {
    const contract = vehicle.contract || contractMap.get(vehicle.contract_id);
    if (!contract) return "Contrato não informado";
    return formatContractOption(contract) || `Contrato #${contract.id}`;
  };

  const getChecklistLabel = (vehicle) => {
    const template =
      vehicle.checklist_template || templateMap.get(vehicle.checklist_template_id);
    if (!template) return "Checklist não informado";
    return formatTemplateOption(template) || `Checklist #${template.id}`;
  };

  const renderVehicleItem = ({ item }) => {
    const mileageValue = Number(item.mileage);
    const hasMileage =
      Number.isFinite(mileageValue) && item.mileage !== null && item.mileage !== "";
    const mileageLabel = hasMileage
      ? `${mileageValue.toLocaleString("pt-BR")} km`
      : item.mileage
      ? `${item.mileage} km`
      : null;
    const acceptedFuels = orderFuelTypes(
      normalizeFuelTypes(item.fuel_types || item.fuel_type)
    );
    const tankCapacityNumber = Number(item.tank_capacity);
    const hasTankCapacity =
      Number.isFinite(tankCapacityNumber) &&
      item.tank_capacity !== null &&
      item.tank_capacity !== "";
    const tankCapacityLabel = hasTankCapacity
      ? `${tankCapacityNumber.toLocaleString("pt-BR", {
          minimumFractionDigits: 0,
          maximumFractionDigits: 1,
        })} L`
      : item.tank_capacity
      ? `${item.tank_capacity} L`
      : null;

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View>
            <Text style={styles.cardTitle}>{item.plate || "Placa não informada"}</Text>
            <Text style={styles.cardSubtitle}>
              {item.make || item.model
                ? `${item.make || "Marca desconhecida"} • ${
                    item.model || "Modelo desconhecido"
                  }`
                : "Dados do veículo não informados"}
            </Text>
          </View>
          <View style={styles.cardActions}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => openEditModal(item)}
              accessibilityLabel="Editar veículo"
            >
              <MaterialCommunityIcons name="pencil" size={20} color="#2563EB" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => handleDeleteVehicle(item)}
              disabled={deletingId === item.id}
              accessibilityLabel="Excluir veículo"
            >
              {deletingId === item.id ? (
                <ActivityIndicator size="small" color="#DC2626" />
              ) : (
                <MaterialCommunityIcons name="trash-can" size={20} color="#DC2626" />
              )}
            </TouchableOpacity>
          </View>
        </View>
        <View style={styles.cardBody}>
          <View style={styles.detailRow}>
            <MaterialCommunityIcons name="file-document" size={18} color="#94A3B8" />
            <Text style={styles.detailText}>{getContractLabel(item)}</Text>
          </View>
          <View style={styles.detailRow}>
            <MaterialCommunityIcons name="clipboard-list" size={18} color="#94A3B8" />
            <Text style={styles.detailText}>{getChecklistLabel(item)}</Text>
          </View>
          <View style={styles.tagsRow}>
            {item.year ? (
              <View style={styles.tag}>
                <Text style={styles.tagText}>Ano {item.year}</Text>
              </View>
            ) : null}
            {mileageLabel ? (
              <View style={styles.tag}>
                <Text style={styles.tagText}>{mileageLabel}</Text>
              </View>
            ) : null}
            {acceptedFuels.map((fuel) => (
              <View style={styles.tag} key={`fuel-${fuel}`}>
                <Text style={styles.tagText}>{fuel}</Text>
              </View>
            ))}
            {tankCapacityLabel ? (
              <View style={styles.tag}>
                <Text style={styles.tagText}>Tanque {tankCapacityLabel}</Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Gerenciar Veículos</Text>
        <Text style={styles.subtitle}>
          Cadastre, acompanhe e organize sua frota em um só lugar.
        </Text>
      </View>

      {isSuperAdmin && (
        <View style={styles.entityFilter}>
          <Text style={styles.entityFilterLabel}>Filtrar por entidade</Text>
          <EntitySelector
            entities={availableEntities}
            selectedEntity={activeEntity}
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
            placeholder="Buscar por placa, modelo ou contrato"
            placeholderTextColor="#94A3B8"
            value={searchTerm}
            onChangeText={setSearchTerm}
            autoCapitalize="characters"
          />
        </View>
        <TouchableOpacity
          style={[
            styles.addButton,
            isSuperAdmin && !resolvedEntityId && styles.addButtonDisabled,
          ]}
          onPress={openCreateModal}
          accessibilityLabel="Cadastrar novo veículo"
          disabled={isSuperAdmin && !resolvedEntityId}
        >
          <Ionicons name="add-circle" size={20} color="#FFF" />
          <Text style={styles.addButtonText}>Novo veículo</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Carregando veículos...</Text>
        </View>
      ) : (
        <FlatList
          data={filteredVehicles}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderVehicleItem}
          contentContainerStyle={
            filteredVehicles.length ? styles.listContent : styles.listEmptyContent
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => loadVehicles({ refreshing: true })} />
          }
          ListEmptyComponent={() => (
            <View style={styles.emptyState}>
              <MaterialCommunityIcons name="car-off" size={48} color="#94A3B8" />
              <Text style={styles.emptyTitle}>Nenhum veículo encontrado</Text>
              <Text style={styles.emptyDescription}>{emptyVehiclesDescription}</Text>
            </View>
          )}
        />
      )}

      <Modal
        visible={modalVisible}
        animationType="slide"
        transparent
        onRequestClose={closeModal}
      >
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.modalContainer}
          >
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  {formMode === "create" ? "Novo veículo" : "Editar veículo"}
                </Text>
                <TouchableOpacity onPress={closeModal} accessibilityLabel="Fechar modal">
                  <Ionicons name="close" size={22} color="#2563EB" />
                </TouchableOpacity>
              </View>

              <ScrollView
                contentContainerStyle={styles.modalScroll}
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Placa *</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="ABC1D23"
                    placeholderTextColor="#94A3B8"
                    autoCapitalize="characters"
                    value={formData.plate}
                    onChangeText={(value) =>
                      setFormData((prev) => ({ ...prev, plate: value.toUpperCase() }))
                    }
                  />
                </View>

                <View style={styles.row}>
                  <View style={styles.rowItem}>
                    <Text style={styles.label}>Marca</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Ford"
                      placeholderTextColor="#94A3B8"
                      value={formData.make}
                      onChangeText={(value) =>
                        setFormData((prev) => ({ ...prev, make: value }))
                      }
                    />
                  </View>
                  <View style={styles.rowItem}>
                    <Text style={styles.label}>Modelo</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Fiesta"
                      placeholderTextColor="#94A3B8"
                      value={formData.model}
                      onChangeText={(value) =>
                        setFormData((prev) => ({ ...prev, model: value }))
                      }
                    />
                  </View>
                </View>

                <View style={styles.row}>
                  <View style={styles.rowItem}>
                    <Text style={styles.label}>Ano</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="2020"
                      placeholderTextColor="#94A3B8"
                      keyboardType="numeric"
                      value={formData.year}
                      onChangeText={(value) =>
                        setFormData((prev) => ({
                          ...prev,
                          year: value.replace(/[^0-9]/g, "").slice(0, 4),
                        }))
                      }
                    />
                  </View>
                  <View style={styles.rowItem}>
                    <Text style={styles.label}>Quilometragem</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="45000"
                      placeholderTextColor="#94A3B8"
                      keyboardType="numeric"
                      value={formData.mileage}
                      onChangeText={(value) =>
                        setFormData((prev) => ({
                          ...prev,
                          mileage: value.replace(/[^0-9]/g, ""),
                        }))
                      }
                    />
                  </View>
                </View>

                <Text style={styles.label}>Combustíveis aceitos</Text>
                <View style={styles.fuelOptionsContainer}>
                  {AVAILABLE_FUEL_TYPES.map((option) => {
                    const isSelected = selectedFuelSet.has(option.toLowerCase());
                    return (
                      <TouchableOpacity
                        key={option}
                        style={[
                          styles.fuelChip,
                          isSelected && styles.fuelChipSelected,
                        ]}
                        onPress={() => handleToggleFuelType(option)}
                        activeOpacity={0.8}
                      >
                        <Ionicons
                          name={isSelected ? "checkbox" : "square-outline"}
                          size={18}
                          color={isSelected ? "#FFF" : "#2563EB"}
                        />
                        <Text
                          style={[
                            styles.fuelChipText,
                            isSelected && styles.fuelChipTextSelected,
                          ]}
                        >
                          {option}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <View style={styles.fuelCustomRow}>
                  <TextInput
                    style={[styles.input, styles.fuelCustomInput]}
                    placeholder="Adicionar outro combustível"
                    placeholderTextColor="#94A3B8"
                    value={customFuelInput}
                    onChangeText={setCustomFuelInput}
                    autoCapitalize="words"
                  />
                  <TouchableOpacity
                    style={[
                      styles.addFuelButton,
                      !customFuelInput.trim() && styles.addFuelButtonDisabled,
                    ]}
                    onPress={handleAddCustomFuel}
                    disabled={!customFuelInput.trim()}
                  >
                    <Ionicons name="add" size={18} color="#FFF" />
                    <Text style={styles.addFuelButtonText}>Adicionar</Text>
                  </TouchableOpacity>
                </View>
                {selectedFuelTypes.length === 0 ? (
                  <Text style={styles.fuelHelperText}>
                    Se nenhum combustível for selecionado, o motorista poderá informar
                    qualquer tipo ao registrar o abastecimento.
                  </Text>
                ) : (
                  <View style={styles.selectedFuelPreview}>
                    {selectedFuelTypes.map((fuel) => (
                      <View style={styles.selectedFuelTag} key={`selected-${fuel}`}>
                        <Text style={styles.selectedFuelTagText}>{fuel}</Text>
                      </View>
                    ))}
                  </View>
                )}

                <Text style={styles.label}>Capacidade do tanque (L)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="60"
                  placeholderTextColor="#94A3B8"
                  keyboardType="decimal-pad"
                  value={formData.tank_capacity}
                  onChangeText={(value) =>
                    setFormData((prev) => ({
                      ...prev,
                      tank_capacity: value.replace(/[^0-9.,]/g, ""),
                    }))
                  }
                />

                <View style={styles.selectorGroup}>
                  <Text style={styles.label}>Contrato</Text>
                  <TouchableOpacity
                    style={styles.selector}
                    onPress={() => openSelector("contract")}
                  >
                  <Text style={styles.selectorText}>
                    {formData.contract
                        ? formatContractOption(formData.contract) ||
                          `Contrato #${formData.contract.id}`
                        : "Selecione um contrato (opcional)"}
                  </Text>
                    <Ionicons name="chevron-down" size={18} color="#2563EB" />
                  </TouchableOpacity>
                  {formData.contract && (
                    <TouchableOpacity
                      style={styles.selectorClear}
                      onPress={() => setFormData((prev) => ({ ...prev, contract: null }))}
                      accessibilityLabel="Remover contrato selecionado"
                    >
                      <Ionicons name="close-circle" size={18} color="#DC2626" />
                    </TouchableOpacity>
                  )}
                </View>

                <View style={styles.selectorGroup}>
                  <Text style={styles.label}>Template de checklist *</Text>
                  <TouchableOpacity
                    style={styles.selector}
                    onPress={() => openSelector("checklist")}
                  >
                  <Text style={styles.selectorText}>
                    {formData.checklist_template
                        ? formatTemplateOption(formData.checklist_template) ||
                          `Checklist #${formData.checklist_template.id}`
                        : "Selecione um template"}
                  </Text>
                    <Ionicons name="chevron-down" size={18} color="#2563EB" />
                  </TouchableOpacity>
                </View>

                {!!formError && <Text style={styles.formError}>{formError}</Text>}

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
                    {formMode === "create" ? "Salvar veículo" : "Atualizar veículo"}
                  </Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <Modal
        visible={selectorVisible}
        animationType="fade"
        transparent
        onRequestClose={closeSelector}
      >
        <View style={styles.selectorBackdrop}>
          <View style={styles.selectorModal}>
            <View style={styles.selectorHeader}>
              <Text style={styles.selectorTitle}>{selectorTitle}</Text>
              <TouchableOpacity onPress={closeSelector} accessibilityLabel="Fechar seleção">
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
                    onPress={() => handleSelectOption(item)}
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
  },
  addButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#2563EB",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
    gap: 8,
  },
  addButtonDisabled: {
    opacity: 0.5,
  },
  addButtonText: {
    color: "#FFF",
    fontWeight: "600",
    fontSize: 14,
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    color: "#94A3B8",
    fontSize: 14,
  },
  listContent: {
    paddingHorizontal: 24,
    paddingBottom: 32,
    gap: 16,
  },
  listEmptyContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingBottom: 32,
    justifyContent: "center",
    alignItems: "center",
  },
  emptyState: {
    alignItems: "center",
    gap: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: "#0F172A",
  },
  emptyDescription: {
    textAlign: "center",
    color: "#94A3B8",
    lineHeight: 20,
  },
  card: {
    backgroundColor: "#FFF",
    borderRadius: 16,
    padding: 18,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 4,
    gap: 12,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  cardSubtitle: {
    marginTop: 4,
    color: "#94A3B8",
    fontSize: 13,
  },
  cardActions: {
    flexDirection: "row",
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
  cardBody: {
    gap: 10,
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  detailText: {
    color: "#94A3B8",
    fontSize: 13,
  },
  tagsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  tag: {
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tagText: {
    color: "#2563EB",
    fontSize: 12,
    fontWeight: "600",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  modalContainer: {
    flex: 1,
    justifyContent: "center",
  },
  modalContent: {
    backgroundColor: "#FFF",
    borderRadius: 20,
    paddingVertical: 18,
    paddingHorizontal: 20,
    maxHeight: "90%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0F172A",
  },
  modalScroll: {
    paddingBottom: 16,
    gap: 16,
  },
  inputGroup: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#0F172A",
  },
  input: {
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#94A3B8",
    color: "#0F172A",
  },
  row: {
    flexDirection: "row",
    gap: 12,
  },
  rowItem: {
    flex: 1,
    gap: 6,
  },
  selectorGroup: {
    gap: 8,
  },
  selector: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#94A3B8",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  selectorText: {
    color: "#0F172A",
    flex: 1,
    marginRight: 8,
  },
  selectorClear: {
    position: "absolute",
    right: 10,
    top: 10,
  },
  formError: {
    color: "#DC2626",
    fontSize: 13,
    marginTop: 4,
  },
  saveButton: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#2563EB",
    paddingVertical: 14,
    borderRadius: 16,
  },
  saveButtonDisabled: {
    opacity: 0.7,
  },
  saveButtonText: {
    color: "#FFF",
    fontWeight: "600",
    fontSize: 15,
  },
  selectorBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.5)",
    justifyContent: "center",
    padding: 20,
  },
  selectorModal: {
    backgroundColor: "#FFF",
    borderRadius: 20,
    maxHeight: "80%",
    paddingBottom: 16,
  },
  selectorHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
  },
  selectorTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#0F172A",
  },
  searchContainerAlt: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#E2E8F0",
    margin: 16,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#94A3B8",
  },
  searchInputAlt: {
    flex: 1,
    marginLeft: 8,
    color: "#0F172A",
  },
  selectorLoading: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 40,
    gap: 12,
  },
  selectorItem: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
  },
  selectorItemText: {
    color: "#0F172A",
    fontSize: 14,
  },
  fuelOptionsContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  fuelChip: {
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
  fuelChipSelected: {
    backgroundColor: "#2563EB",
    borderColor: "#2563EB",
  },
  fuelChipText: {
    color: "#2563EB",
    fontWeight: "600",
  },
  fuelChipTextSelected: {
    color: "#FFF",
  },
  fuelCustomRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  fuelCustomInput: {
    flex: 1,
  },
  addFuelButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#2563EB",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  addFuelButtonDisabled: {
    opacity: 0.5,
  },
  addFuelButtonText: {
    color: "#FFF",
    fontWeight: "700",
  },
  fuelHelperText: {
    color: "#94A3B8",
    fontSize: 12,
    marginBottom: 12,
  },
  selectedFuelPreview: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  selectedFuelTag: {
    backgroundColor: "#E2E8F0",
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  selectedFuelTagText: {
    color: "#2563EB",
    fontWeight: "600",
  },
  emptySelector: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
    paddingHorizontal: 16,
  },
  emptySelectorText: {
    color: "#94A3B8",
  },
});
