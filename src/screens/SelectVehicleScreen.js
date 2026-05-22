// src/screens/SelectVehicleScreen.js
import React, { useState, useEffect, useContext, useMemo } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Image,
  Alert,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Platform,
  Switch,
} from "react-native";
import { AuthContext } from "../contexts/AuthContext";
import { EntityContext } from "../contexts/EntityContext";
import { useSync } from "../contexts/SyncContext";
import api from "../api/api";
import { cacheService, CacheKeys } from "../services/cache";
import { syncReferenceData } from "../services/offlineData/syncReferenceData";
import sessionStore from "../services/offlineChecklists/sessionStore";
import DatePickerField from "../components/DatePickerField";
import { extractContractOpeningFields } from "../utils/contractFields";
import { matchesCurrentEntity, requireEntitySelection } from "../utils/entity";
import {
  pickOptimizedPhoto,
  showPhotoSourceOptions,
} from "../utils/photoPicker";
import { createUuid, stableUuidFromValue } from "../utils/syncIdentifiers";
import { normalizeChecklistRecord } from "../utils/checklistResponse";
import {
  appendFormDataPayload,
  expandNestedFormPayload,
} from "../services/outbox/processors/helpers";

function sqlNow(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const Y = d.getFullYear();
  const M = pad(d.getMonth() + 1);
  const D = pad(d.getDate());
  const h = pad(d.getHours());
  const m = pad(d.getMinutes());
  const s = pad(d.getSeconds());
  return `${Y}-${M}-${D} ${h}:${m}:${s}`;
}

const createChecklistTraceId = (mode, vehicleId) =>
  `checklist-start-${mode || "CHECKLIST"}-${vehicleId || "vehicle"}-${Date.now().toString(36)}`;

const logChecklistStart = (event, details = {}) => {
  console.log(`[ChecklistStart:${event}]`, details);
};

export default function SelectVehicleScreen({ route, navigation }) {
  const { user } = useContext(AuthContext);
  const { currentEntity, currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const { enqueueSubmission, online } = useSync();

  // modos:
  // - 'CHECKLIST_ONLY' (default): checklist avulso
  // - 'RDA_OPEN': checklist de abertura e depois cria RDA
  const mode = route?.params?.mode || "CHECKLIST_ONLY";

  const HOME_ROUTE = "Dashboard";

  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);
  const entityLabel = useMemo(() => {
    if (!currentEntity) {
      return currentEntityId ? `Entidade #${currentEntityId}` : null;
    }
    const nameCandidates = [
      currentEntity.name,
      currentEntity.fantasy_name,
      currentEntity.business_name,
      currentEntity.social_name,
      currentEntity.description,
    ];
    const name = nameCandidates.find(
      (value) => typeof value === "string" && value.trim().length > 0
    );
    if (name) {
      return name;
    }
    return currentEntityId ? `Entidade #${currentEntityId}` : null;
  }, [currentEntity, currentEntityId]);

  const [cityQuery, setCityQuery] = useState("");
  const [cityList, setCityList] = useState([]);
  const [selectedCity, setSelectedCity] = useState(null);

  const [contractQuery, setContractQuery] = useState("");
  const [contractList, setContractList] = useState([]);
  const [selectedContract, setSelectedContract] = useState(null);

  const [vehicleQuery, setVehicleQuery] = useState("");
  const [vehicleList, setVehicleList] = useState([]);
  const [filteredVehicles, setFilteredVehicles] = useState([]);
  const [selectedVehicle, setSelectedVehicle] = useState(null);

  const [allCities, setAllCities] = useState([]);
  const [allContracts, setAllContracts] = useState([]);
  const [allVehicles, setAllVehicles] = useState([]);

  // Só para RDA_OPEN: origem digitada para enviar no /routes
  const [originText, setOriginText] = useState("");

  const [odometer, setOdometer] = useState("");
  const [photo, setPhoto] = useState(null);
  const [loading, setLoading] = useState(false);

  // Campos adicionais de ABERTURA (contrato)
  const [openingFieldGroups, setOpeningFieldGroups] = useState([]);
  const [openingAdditionalValues, setOpeningAdditionalValues] = useState({});
  const [openingAdditionalErrors, setOpeningAdditionalErrors] = useState({});

  const openingFields = useMemo(
    () =>
      openingFieldGroups.flatMap((group) =>
        Array.isArray(group.fields) ? group.fields : []
      ),
    [openingFieldGroups]
  );

  useEffect(() => {
    if (!isSuperAdmin) {
      return;
    }

    setCityQuery("");
    setCityList([]);
    setSelectedCity(null);
    setContractQuery("");
    setContractList([]);
    setSelectedContract(null);
    setVehicleQuery("");
    setVehicleList([]);
    setFilteredVehicles([]);
    setSelectedVehicle(null);
    setOriginText("");
    setOpeningFieldGroups([]);
    setOpeningAdditionalValues({});
    setOpeningAdditionalErrors({});
  }, [isSuperAdmin, currentEntityId]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (selectedCity && !matchesCurrentEntity(selectedCity, currentEntityId)) {
      setSelectedCity(null);
    }
  }, [selectedCity, isSuperAdmin, currentEntityId]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (
      selectedContract &&
      !matchesCurrentEntity(selectedContract, currentEntityId)
    ) {
      setSelectedContract(null);
    }
  }, [selectedContract, isSuperAdmin, currentEntityId]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (
      selectedVehicle &&
      !matchesCurrentEntity(selectedVehicle, currentEntityId)
    ) {
      setSelectedVehicle(null);
    }
  }, [selectedVehicle, isSuperAdmin, currentEntityId]);

  useEffect(() => {
    let active = true;

    if (requireEntity) {
      setAllCities([]);
      setAllContracts([]);
      setAllVehicles([]);
      return () => {
        active = false;
      };
    }

    const scope = currentEntityId ?? null;

    const loadInitial = async () => {
      try {
        const [cities, contracts, vehicles] = await Promise.all([
          cacheService.getScoped(CacheKeys.CITIES, scope, []),
          cacheService.getScoped(CacheKeys.CONTRACTS, scope, []),
          cacheService.getScoped(CacheKeys.VEHICLES, scope, []),
        ]);

        if (!active) return;

        setAllCities(Array.isArray(cities) ? cities : []);
        setAllContracts(Array.isArray(contracts) ? contracts : []);
        setAllVehicles(Array.isArray(vehicles) ? vehicles : []);
      } catch (error) {
        if (!active) return;
        console.warn('Falha ao carregar dados de referência do cache', error);
        setAllCities([]);
        setAllContracts([]);
        setAllVehicles([]);
      }
    };

    loadInitial();

    let unsubscribeCities = () => { };
    let unsubscribeContracts = () => { };
    let unsubscribeVehicles = () => { };

    try {
      unsubscribeCities = cacheService.subscribeScoped(
        CacheKeys.CITIES,
        scope,
        (value) => {
          if (!active) return;
          setAllCities(Array.isArray(value) ? value : []);
        }
      );
    } catch (error) {
      console.warn('Falha ao inscrever cidades no cache', error);
    }

    try {
      unsubscribeContracts = cacheService.subscribeScoped(
        CacheKeys.CONTRACTS,
        scope,
        (value) => {
          if (!active) return;
          setAllContracts(Array.isArray(value) ? value : []);
        }
      );
    } catch (error) {
      console.warn('Falha ao inscrever contratos no cache', error);
    }

    try {
      unsubscribeVehicles = cacheService.subscribeScoped(
        CacheKeys.VEHICLES,
        scope,
        (value) => {
          if (!active) return;
          setAllVehicles(Array.isArray(value) ? value : []);
        }
      );
    } catch (error) {
      console.warn('Falha ao inscrever veículos no cache', error);
    }

    return () => {
      active = false;
      unsubscribeCities?.();
      unsubscribeContracts?.();
      unsubscribeVehicles?.();
    };
  }, [requireEntity, currentEntityId]);

  useEffect(() => {
    if (requireEntity) {
      return;
    }
    syncReferenceData({ entityId: currentEntityId }).catch((error) => {
      console.warn(
        'Falha ao sincronizar dados de referência para seleção de veículo',
        error
      );
    });
  }, [requireEntity, currentEntityId]);

  const includesTerm = (value, term) => {
    if (!term) {
      return true;
    }
    if (value === undefined || value === null) {
      return false;
    }
    return String(value).toLowerCase().includes(term);
  };

  const matchesTerm = (values, term) => values.some((value) => includesTerm(value, term));

  useEffect(() => {
    if (requireEntity) {
      setCityList([]);
      return;
    }

    const trimmed = cityQuery.trim().toLowerCase();
    if (trimmed.length < 2) {
      setCityList([]);
      return;
    }

    const filtered = allCities.filter((city) => {
      if (!city) return false;
      if (
        isSuperAdmin &&
        !matchesCurrentEntity(city, currentEntityId, { allowMissing: true })
      ) {
        return false;
      }

      return matchesTerm(
        [
          city.name,
          city.description,
          city.slug,
          city.state,
          city.city_name,
          city.ibge_code,
          city.code,
        ],
        trimmed
      );
    });

    setCityList(filtered);
  }, [
    cityQuery,
    allCities,
    requireEntity,
    isSuperAdmin,
    currentEntityId,
  ]);

  useEffect(() => {
    if (requireEntity) {
      setContractList([]);
      return;
    }

    const trimmed = contractQuery.trim().toLowerCase();
    if (!selectedCity || trimmed.length < 1) {
      setContractList([]);
      return;
    }

    if (
      isSuperAdmin &&
      !matchesCurrentEntity(selectedCity, currentEntityId, { allowMissing: true })
    ) {
      setContractList([]);
      return;
    }

    const cityId = selectedCity?.id ?? null;

    const filtered = allContracts.filter((contract) => {
      if (!contract) return false;

      if (
        isSuperAdmin &&
        !matchesCurrentEntity(contract, currentEntityId, { allowMissing: true })
      ) {
        return false;
      }

      if (cityId != null) {
        const contractCityId =
          contract.city_id ??
          contract.cityId ??
          contract.cityID ??
          contract.city?.id ??
          contract.city?.city_id ??
          contract.city?.cityId ??
          null;

        if (
          contractCityId != null &&
          Number(contractCityId) !== Number(cityId)
        ) {
          return false;
        }
      }

      return matchesTerm(
        [
          contract.name,
          contract.description,
          contract.number,
          contract.code,
          contract.identifier,
          contract.alias,
        ],
        trimmed
      );
    });

    setContractList(filtered);
  }, [
    selectedCity,
    contractQuery,
    allContracts,
    requireEntity,
    isSuperAdmin,
    currentEntityId,
  ]);

  useEffect(() => {
    if (requireEntity) {
      setVehicleList([]);
      setFilteredVehicles([]);
      return;
    }

    if (!selectedContract) {
      setVehicleList([]);
      setFilteredVehicles([]);
      return;
    }

    if (
      isSuperAdmin &&
      !matchesCurrentEntity(selectedContract, currentEntityId, { allowMissing: true })
    ) {
      setVehicleList([]);
      setFilteredVehicles([]);
      return;
    }

    const contractId = selectedContract?.id ?? null;

    const filtered = allVehicles.filter((vehicle) => {
      if (!vehicle) return false;

      if (
        isSuperAdmin &&
        !matchesCurrentEntity(vehicle, currentEntityId, { allowMissing: true })
      ) {
        return false;
      }

      if (contractId != null) {
        const vehicleContractId =
          vehicle.contract_id ??
          vehicle.contractId ??
          vehicle.contractID ??
          vehicle.contract?.id ??
          vehicle.contract?.contract_id ??
          vehicle.contract?.contractId ??
          null;

        if (
          vehicleContractId != null &&
          Number(vehicleContractId) !== Number(contractId)
        ) {
          return false;
        }
      }

      return true;
    });

    setVehicleList(filtered);
    setFilteredVehicles(filtered);
  }, [
    selectedContract,
    allVehicles,
    requireEntity,
    isSuperAdmin,
    currentEntityId,
  ]);

  // Hidrata campos adicionais de abertura ao selecionar contrato
  useEffect(() => {
    if (!selectedContract) {
      setOpeningFieldGroups([]);
      setOpeningAdditionalValues({});
      setOpeningAdditionalErrors({});
      return;
    }
    const { groups, fields } = extractContractOpeningFields(selectedContract);
    setOpeningFieldGroups(groups);
    const initial = {};
    fields.forEach((f) => {
      initial[f.key] = f.type === "boolean" ? false : "";
    });
    setOpeningAdditionalValues(initial);
    setOpeningAdditionalErrors({});
  }, [selectedContract]);

  // Filtra veículos pelo texto
  useEffect(() => {
    if (requireEntity) {
      setFilteredVehicles([]);
      return;
    }

    if (!selectedContract) return;
    if (vehicleQuery.trim().length < 1) {
      setFilteredVehicles(vehicleList);
    } else {
      const q = vehicleQuery.toLowerCase();
      setFilteredVehicles(
        vehicleList.filter((v) => String(v.plate).toLowerCase().includes(q))
      );
    }
  }, [vehicleQuery, vehicleList, selectedContract, requireEntity]);

  const saveOdometerPhoto = async (source) => {
    if (requireEntity) return;
    const uri = await pickOptimizedPhoto({
      source,
      cameraPermissionMessage:
        "Precisamos de acesso à câmera para registrar a foto do hodômetro.",
      libraryPermissionMessage:
        "Precisamos de acesso à galeria para selecionar a foto do hodômetro.",
      missingPhotoMessage: "Não foi possível obter a foto do hodômetro.",
      optimizeWarning: "Falha ao otimizar imagem do hodômetro",
    });
    if (!uri) return;
    setPhoto(uri);
  };

  const pickImage = () => {
    if (requireEntity) return;
    showPhotoSourceOptions({
      title: "Foto do hodômetro",
      message: "Escolha como deseja anexar a foto.",
      cameraLabel: photo ? "Refazer foto" : "Tirar foto",
      libraryLabel: photo ? "Trocar pela galeria" : "Escolher da galeria",
      onSelect: saveOdometerPhoto,
    });
  };

  const updateOpeningAdditionalValue = (key, value) => {
    setOpeningAdditionalValues((prev) => ({ ...prev, [key]: value }));
    setOpeningAdditionalErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const buildOpeningAdditionalData = () => {
    if (!openingFields.length) return {};
    const errors = {};
    const out = {};

    openingFields.forEach((field) => {
      const raw = openingAdditionalValues[field.key];
      const has =
        raw !== undefined && raw !== null && raw !== "" &&
        !(Array.isArray(raw) && raw.length === 0);

      if (field.is_required && !has) {
        errors[field.key] = "Campo obrigatório";
        return;
      }
      if (!has) return;

      if (field.type === "number") {
        const normalized = typeof raw === "string" ? raw.replace(/,/g, ".") : raw;
        const num = Number(normalized);
        if (Number.isNaN(num)) {
          errors[field.key] = "Informe um número válido";
        } else {
          out[field.key] = num;
        }
        return;
      }
      if (field.type === "boolean") {
        out[field.key] = Boolean(raw);
        return;
      }
      if (field.type === "select" && field.options.length) {
        const v = String(raw);
        if (!field.options.includes(v)) {
          errors[field.key] = "Selecione uma opção válida";
          return;
        }
        out[field.key] = v;
        return;
      }
      out[field.key] = String(raw);
    });

    if (Object.keys(errors).length) {
      setOpeningAdditionalErrors(errors);
      return null;
    }
    setOpeningAdditionalErrors({});
    return out;
  };

  const renderOpeningField = (field) => {
    const value = openingAdditionalValues[field.key];
    const error = openingAdditionalErrors[field.key];
    const requiredIndicator = field.is_required ? " *" : "";

    if (field.type === "boolean") {
      return (
        <View key={field.key} style={styles.openField}>
          <View style={styles.openBooleanRow}>
            <Text style={styles.openLabel}>
              {field.label}
              {requiredIndicator}
            </Text>
            <Switch
              value={Boolean(value)}
              onValueChange={(checked) => updateOpeningAdditionalValue(field.key, checked)}
              trackColor={{ false: "#2563EB", true: "#22C55E" }}
              thumbColor={value ? "#FFFFFF" : undefined}
              disabled={requireEntity}
            />
          </View>
          {error ? <Text style={styles.openError}>{error}</Text> : null}
        </View>
      );
    }

    if (field.type === "select" && field.options.length) {
      return (
        <View key={field.key} style={styles.openField}>
          <Text style={styles.openLabel}>
            {field.label}
            {requiredIndicator}
          </Text>
          <View style={styles.openChipsRow}>
            {field.options.map((option) => {
              const selected = value === option;
              return (
                <TouchableOpacity
                  key={option}
                  style={[
                    styles.openChip,
                    selected && styles.openChipSelected,
                    requireEntity && styles.openChipDisabled,
                  ]}
                  onPress={() => updateOpeningAdditionalValue(field.key, option)}
                  disabled={requireEntity}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.openChipText, selected && styles.openChipTextSelected]}>
                    {option}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {error ? <Text style={styles.openError}>{error}</Text> : null}
        </View>
      );
    }

    if (field.type === "date") {
      return (
        <View key={field.key} style={styles.openField}>
          <Text style={styles.openLabel}>
            {field.label}
            {requiredIndicator}
          </Text>
          <DatePickerField
            value={value}
            onChange={(date) => updateOpeningAdditionalValue(field.key, date)}
            placeholder="Selecione a data"
            disabled={requireEntity}
          />
          {error ? <Text style={styles.openError}>{error}</Text> : null}
        </View>
      );
    }

    const isNumeric = field.type === "number";
    const isMultiline = field.type === "textarea" || field.type === "multiline";
    return (
      <View key={field.key} style={styles.openField}>
        <Text style={styles.openLabel}>
          {field.label}
          {requiredIndicator}
        </Text>
        <TextInput
          style={[styles.input, isMultiline && styles.openMultilineInput]}
          value={value == null ? "" : String(value)}
          onChangeText={(text) => {
            if (requireEntity) return;
            updateOpeningAdditionalValue(field.key, text);
          }}
          placeholderTextColor="#94A3B8"
          keyboardType={isNumeric ? "numeric" : "default"}
          multiline={isMultiline}
          numberOfLines={isMultiline ? 3 : undefined}
          placeholder={isNumeric ? "Informe um número" : undefined}
          editable={!requireEntity}
        />
        {error ? <Text style={styles.openError}>{error}</Text> : null}
      </View>
    );
  };

  // Inicia checklist e, no onDone, cria RDA se necessário
  const handleConfirm = async () => {
    logChecklistStart("confirm-start", {
      mode,
      online,
      isSuperAdmin,
      currentEntityId,
      hasCity: Boolean(selectedCity),
      hasContract: Boolean(selectedContract),
      hasVehicle: Boolean(selectedVehicle),
      hasPhoto: Boolean(photo),
      odometerFilled: Boolean(odometer.trim()),
    });
    if (requireEntity) {
      logChecklistStart("blocked-missing-entity", { mode, currentEntityId });
      Alert.alert(
        "Selecione a entidade",
        "Como super administrador, selecione uma entidade para continuar."
      );
      return;
    }

    if (
      isSuperAdmin &&
      (selectedCity || selectedContract || selectedVehicle)
    ) {
      const mismatched = [
        { label: "cidade", value: selectedCity },
        { label: "contrato", value: selectedContract },
        { label: "veículo", value: selectedVehicle },
      ].find(
        ({ value }) => value && !matchesCurrentEntity(value, currentEntityId)
      );
      if (mismatched) {
        logChecklistStart("blocked-entity-mismatch", {
          mode,
          currentEntityId,
          field: mismatched.label,
          selectedId: mismatched.value?.id || null,
          selectedEntityId:
            mismatched.value?.entity_id || mismatched.value?.entityId || null,
        });
        Alert.alert(
          "Entidade inválida",
          `O ${mismatched.label} selecionado não pertence à entidade atual.`
        );
        return;
      }
    }

    if (!selectedVehicle || !odometer.trim() || !photo) {
      logChecklistStart("blocked-incomplete-data", {
        mode,
        hasVehicle: Boolean(selectedVehicle),
        odometerFilled: Boolean(odometer.trim()),
        hasPhoto: Boolean(photo),
      });
      Alert.alert(
        "Dados incompletos",
        "Selecione veículo, informe o hodômetro e anexe a foto do hodômetro."
      );
      return;
    }

    // SE for RDA_OPEN, exigir origem (não mandar no checklist; só no routes)
    if (mode === "RDA_OPEN" && !originText.trim()) {
      logChecklistStart("blocked-missing-origin", { mode });
      Alert.alert("Campo obrigatório", "Informe o local de origem.");
      return;
    }

    const minMileage = parseInt(String(selectedVehicle.mileage || 0), 10);
    const newMileage = parseInt(odometer.replace(/\D/g, ""), 10);
    if (
      Number.isFinite(minMileage) &&
      Number.isFinite(newMileage) &&
      newMileage < minMileage
    ) {
      logChecklistStart("blocked-invalid-mileage", {
        mode,
        vehicleId: selectedVehicle?.id || null,
        minMileage,
        newMileage,
      });
      Alert.alert(
        "Valor inválido",
        `O hodômetro atual (${newMileage}) não pode ser menor que o anterior (${minMileage}).`
      );
      return;
    }

    // Validar campos adicionais de abertura (se for abrir RDA)
    let openingData = {};
    if (mode === "RDA_OPEN") {
      const built = buildOpeningAdditionalData();
      if (built === null) {
        Alert.alert(
          "Campos obrigatórios",
          "Preencha os campos adicionais definidos no contrato para abertura do RDA."
        );
        return;
      }
      openingData = built || {};
    }

    const templateId =
      selectedVehicle?.checklist_template_id ||
      selectedVehicle?.checklistTemplateId ||
      selectedVehicle?.checklist_template?.id ||
      selectedVehicle?.template_id ||
      null;

    if (!templateId) {
      logChecklistStart("blocked-missing-template", {
        mode,
        vehicleId: selectedVehicle?.id || null,
      });
      Alert.alert(
        "Template não encontrado",
        "Não foi possível identificar o template de checklist do veículo."
      );
      return;
    }

    const checklistTraceId = createChecklistTraceId(mode, selectedVehicle.id);
    logChecklistStart("ready", {
      traceId: checklistTraceId,
      mode,
      online,
      vehicleId: selectedVehicle.id,
      templateId,
      contractId: selectedContract?.id ?? null,
      entityId: isSuperAdmin ? currentEntityId ?? null : null,
      mileage: newMileage,
    });

    if (!online) {
      setLoading(true);
      try {
        logChecklistStart("offline-session-create-start", {
          traceId: checklistTraceId,
          vehicleId: selectedVehicle.id,
          templateId,
          entityId: isSuperAdmin ? currentEntityId ?? null : null,
        });
        const offlineSession = await sessionStore.createSession({
          vehicleId: selectedVehicle.id,
          vehicle: selectedVehicle,
          vehicleLabel:
            selectedVehicle?.plate ||
            selectedVehicle?.label ||
            selectedVehicle?.name ||
            `#${selectedVehicle.id}`,
          mileage: newMileage,
          odometerPhoto: photo,
          contractId: selectedContract?.id ?? null,
          contract: selectedContract || null,
          mode,
          entityId: isSuperAdmin ? currentEntityId ?? null : null,
          templateId,
          origin: originText.trim(),
          openingAdditionalData: openingData,
          routeSnapshot:
            mode === "RDA_OPEN"
              ? {
                id: null,
                vehicle_id: selectedVehicle.id,
                vehicle: selectedVehicle,
                origin: originText.trim(),
                destination: selectedContract?.name || "—",
                start_date: sqlNow(),
                mileage_start: newMileage,
                contract_id: selectedContract?.id ?? null,
                contract: selectedContract || null,
                opening_additional_data:
                  openingData && Object.keys(openingData).length
                    ? openingData
                    : undefined,
              }
              : null,
          closingAdditionalData: {},
          closingMileage: "",
          closingDestination: "",
        });
        logChecklistStart("offline-session-created", {
          traceId: checklistTraceId,
          sessionId: offlineSession?.id || null,
          status: offlineSession?.status || null,
          syncStatus: offlineSession?.syncStatus || null,
        });

        const attachments = [];
        attachments.push({
          field: "photo_odometer",
          uri: photo,
          name: "odometer.jpg",
          mimeType: "image/jpeg",
        });

        const checklistUuid = stableUuidFromValue(offlineSession.id);
        const checklistPayload = {
          uuid: checklistUuid,
          client_uuid: checklistUuid,
          vehicle_id: String(selectedVehicle.id),
          date: new Date().toISOString().split("T")[0],
          status: "OK",
          vehicle_mileage: String(newMileage),
          checklist_template_id: templateId,
          contract_id: selectedContract?.id ?? undefined,
        };

        const entry = await enqueueSubmission("checklist", {
          payload: checklistPayload,
          attachments,
          meta: {
            operation: "create-checklist",
            traceId: checklistTraceId,
            includeEntity: Boolean(isSuperAdmin && currentEntityId),
            entityId: currentEntityId ?? null,
            vehicleId: selectedVehicle.id,
            vehicleMileage: newMileage,
            templateId,
            mode,
            localSessionId: offlineSession.id,
            clientChecklistUuid: offlineSession.id,
            openRda:
              mode === "RDA_OPEN"
                ? {
                  payload: {
                    uuid: stableUuidFromValue(`${offlineSession.id}:rda-open`),
                    client_uuid: stableUuidFromValue(`${offlineSession.id}:rda-open`),
                    vehicle_id: String(selectedVehicle.id),
                    user_id: user.id,
                    start_date: sqlNow(),
                    origin: originText.trim(),
                    destination: selectedContract?.name || "—",
                    mileage_start: newMileage,
                    checklist_template_id: templateId, 
                    status: "OK",                      
                    date: sqlNow().slice(0, 10),       
                    opening_additional_data:
                      openingData && Object.keys(openingData).length
                        ? openingData
                        : undefined,
                  },
                }
                : null,
          },
        });
        logChecklistStart("offline-create-enqueued", {
          traceId: checklistTraceId,
          entryId: entry?.id || null,
          status: entry?.status || null,
          localSessionId: offlineSession.id,
          lastError: entry?.lastError || null,
        });

        if (entry?.id) {
          await sessionStore.linkQueueEntry(offlineSession.id, entry.id);
          logChecklistStart("offline-session-linked-outbox", {
            traceId: checklistTraceId,
            sessionId: offlineSession.id,
            entryId: entry.id,
          });
        }

        Alert.alert(
          "Checklist offline",
          "Você está sem conexão. O checklist será criado automaticamente quando a internet voltar."
        );

        navigation.navigate("ChecklistQuestions", {
          checklistId: offlineSession.id,
          templateId,
          mode,
          entityId: currentEntityId ?? offlineSession.entityId ?? null,
          traceId: checklistTraceId,
          onDone: () => {
            if (mode === "RDA_OPEN") {
              navigation.replace("RDAOpen", { sessionId: offlineSession.id });
              return true;
            }
            return false;
          },
          onPending: () => {
            if (mode === "RDA_OPEN") {
              Alert.alert(
                "Envio pendente",
                "O RDA continuará offline e será sincronizado quando a conexão retornar."
              );
              navigation.replace("RDAOpen", { sessionId: offlineSession.id });
              return true;
            }
            return false;
          },
        });
	      } catch (error) {
	        console.error("Erro ao iniciar checklist offline", {
	          traceId: checklistTraceId,
	          message: error?.message || null,
	          response: error?.response || null,
	          error,
	        });
        Alert.alert(
          "Erro",
          "Não foi possível preparar o checklist offline. Tente novamente."
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      // 1) Instância de checklist de ABERTURA (NÃO envia origin!)
      const checklistUuid = createUuid();
      const form = new FormData();
      form.append("uuid", checklistUuid);
      form.append("client_uuid", checklistUuid);
      form.append("vehicle_id", String(selectedVehicle.id));
      form.append("date", new Date().toISOString().split("T")[0]);
      form.append("status", "OK");
      form.append("checklist_template_id", String(templateId));
      if (selectedContract?.id) {
        form.append("contract_id", String(selectedContract.id));
      }
      form.append("vehicle_mileage", String(newMileage));
      // form.append("photo_odometer", {
      //   uri: photo,
      //   name: "odometer.jpg",
      //   type: "image/jpeg",
      // });

      if (Platform.OS === "web") {
        const blob = await fetch(photo).then((r) => r.blob());
        form.append("photo_odometer", blob, "odometer.jpg");
      } else {
        form.append("photo_odometer", {
          uri: photo,
          name: "odometer.jpg",
          type: "image/jpeg",
        });
      }

	      if (isSuperAdmin && currentEntityId) {
	        form.append("entity_id", String(currentEntityId));
	      }

	      logChecklistStart("online-create-request", {
	        traceId: checklistTraceId,
	        endpoint: "/checklists",
	        vehicleId: selectedVehicle.id,
	        templateId,
	        entityId: isSuperAdmin ? currentEntityId ?? null : null,
	        hasOdometerPhoto: Boolean(photo),
	        clientUuid: checklistUuid,
	      });
	      const resp = await api.post("/checklists", form, {
	        headers: { "Content-Type": "multipart/form-data" },
	        debugTraceId: checklistTraceId,
	      });
	      const createdChecklist = normalizeChecklistRecord(resp, {
	        templateId,
	        entityId:
	          currentEntityId ??
          selectedVehicle?.entity_id ??
          selectedVehicle?.entityId ??
          null,
      });

	      if (!createdChecklist.id) {
	        throw new Error("A API criou o checklist, mas nao retornou o ID.");
	      }
	      logChecklistStart("online-create-response", {
	        traceId: checklistTraceId,
	        checklistId: createdChecklist.id,
	        templateId: createdChecklist.checklist_template_id ?? templateId,
	        entityId: createdChecklist.entity_id ?? null,
	      });

	      // 2) Atualiza km do veículo
	      const vehiclePayload = { mileage: newMileage };
	      if (isSuperAdmin && currentEntityId) {
	        vehiclePayload.entity_id = currentEntityId;
	      }
	      logChecklistStart("vehicle-mileage-update-request", {
	        traceId: checklistTraceId,
	        vehicleId: selectedVehicle.id,
	        mileage: newMileage,
	        entityId: vehiclePayload.entity_id ?? null,
	      });
	      await api.put(`/vehicles/${selectedVehicle.id}`, vehiclePayload, {
	        debugTraceId: checklistTraceId,
	      });
	      logChecklistStart("vehicle-mileage-update-response", {
	        traceId: checklistTraceId,
	        vehicleId: selectedVehicle.id,
	      });

	      // 3) Abre perguntas; no onDone, cria RDA (se for RDA_OPEN)
	      logChecklistStart("navigate-questions", {
	        traceId: checklistTraceId,
	        checklistId: createdChecklist.id,
	        mode,
	        templateId: createdChecklist.checklist_template_id ?? templateId,
	      });
	      navigation.navigate("ChecklistQuestions", {
	        checklistId: createdChecklist.id,
	        templateId: createdChecklist.checklist_template_id ?? templateId,
	        mode,
	        traceId: checklistTraceId,
	        entityId:
	          currentEntityId ??
	          createdChecklist.entity_id ??
	          selectedVehicle?.entity_id ??
	          selectedVehicle?.entityId ??
	          null,
	        onDone: async () => {
	          if (mode === "RDA_OPEN") {
	            try {
              // 4) Agora sim: cria RDA e envia ORIGIN somente aqui
              const routeUuid = createUuid();
              const payload = {
                uuid: routeUuid,
                client_uuid: routeUuid,
                vehicle_id: selectedVehicle.id,
                user_id: user.id,
                start_date: sqlNow(),
                origin: originText.trim(), // <— apenas no /routes
                destination: selectedContract?.name || "—",
                mileage_start: newMileage,
                opening_additional_data:
                  openingData && Object.keys(openingData).length
                    ? openingData
                    : undefined,
	              };
	              if (isSuperAdmin && currentEntityId) {
	                payload.entity_id = currentEntityId;
	              }
	              logChecklistStart("rda-open-after-answers-request", {
	                traceId: checklistTraceId,
	                endpoint: "/routes",
	                vehicleId: selectedVehicle.id,
	                checklistId: createdChecklist.id,
	                entityId: payload.entity_id ?? null,
	                clientUuid: routeUuid,
	              });
	              const routeForm = new FormData();
	              appendFormDataPayload(
	                routeForm,
	                expandNestedFormPayload(payload, ["opening_additional_data"])
	              );
	              const r = await api.post("/routes", routeForm, {
	                headers: { "Content-Type": "multipart/form-data" },
	                debugTraceId: checklistTraceId,
	              });
	              logChecklistStart("rda-open-after-answers-response", {
	                traceId: checklistTraceId,
	                routeId: r?.data?.id || null,
	              });
	              navigation.replace("RDAOpen", { rdaId: r.data.id });
	              return true;
	            } catch (err) {
	              console.error("POST /routes error", {
	                traceId: checklistTraceId,
	                response: err?.response?.data || null,
	                message: err?.message || null,
	              });
	              Alert.alert(
	                "Erro",
	                "Não foi possível abrir o RDA após o checklist."
              );
              return true;
	            }
	          } else {
	            logChecklistStart("onDone-checklist-only", {
	              traceId: checklistTraceId,
	              checklistId: createdChecklist.id,
	            });
	            navigation.reset({ index: 0, routes: [{ name: "ChecklistList" }] });
	            return true;
	          }
	        },
	      });
	    } catch (err) {
	      console.error("Error POST /checklists or PUT /vehicles", {
	        traceId: checklistTraceId,
	        response: err?.response || null,
	        message: err?.message || null,
	        error: err,
	      });
      Alert.alert(
        "Erro",
        "Falha ao iniciar o checklist. Confira os dados e tente novamente."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.topBar}>
        <TouchableOpacity
          style={[styles.topBtn, styles.menuBtn]}
          onPress={() => {
            navigation.reset({ index: 0, routes: [{ name: HOME_ROUTE }] });
          }}
        >
          <Text style={styles.topBtnText}>Voltar</Text>
        </TouchableOpacity>

        <Text style={styles.headerTitle}>
          {mode === "RDA_OPEN" ? "Abertura de RDA" : "Checklist do Veículo"}
        </Text>
        {/* <Text style={styles.headerTitle}>Meus RDAs</Text>

        <TouchableOpacity
          style={[styles.topBtn, styles.newBtn]}
          onPress={() => navigation.navigate("SelectVehicle", { mode: "RDA_OPEN" })}
        >
          <Text style={styles.topBtnText}>Iniciar RDA</Text>
        </TouchableOpacity> */}
      </View>

      {isSuperAdmin ? (
        <View style={styles.entityNotice}>
          <Text style={styles.entityNoticeText}>
            {requireEntity
              ? "Selecione uma entidade para carregar os dados."
              : `Entidade atual: ${entityLabel || `#${currentEntityId}`}`}
          </Text>
        </View>
      ) : null}

      {/* Cidade */}
      <Text style={styles.label}>Cidade</Text>
      <TextInput
        style={[styles.input, requireEntity && styles.disabled]}
        placeholder="Digite a cidade"
        placeholderTextColor="#94A3B8"
        value={cityQuery}
        editable={!requireEntity}
        onChangeText={(text) => {
          if (requireEntity) return;
          setCityQuery(text);
          setSelectedCity(null);
          // reset encadeado
          setContractQuery("");
          setContractList([]);
          setSelectedContract(null);
          setVehicleQuery("");
          setFilteredVehicles([]);
          setSelectedVehicle(null);
          setOdometer("");
          setPhoto(null);
          setOriginText("");
        }}
      />
      {cityList.length > 0 && !selectedCity && (
        <View style={styles.suggestionContainer}>
          {cityList.map((c) => (
            <TouchableOpacity
              key={c.id}
              style={styles.suggestion}
              disabled={requireEntity}
              onPress={() => {
                if (requireEntity) return;
                setSelectedCity(c);
                setCityQuery(c.name);
                setCityList([]);
              }}
            >
              <Text style={styles.suggestionText}>{c.name}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Contrato */}
      <Text style={styles.label}>Contrato</Text>
      <TextInput
        style={[
          styles.input,
          (!selectedCity || requireEntity) && styles.disabled,
        ]}
        placeholder="Selecione o contrato"
        placeholderTextColor="#94A3B8"
        value={contractQuery}
        editable={!requireEntity && !!selectedCity}
        onChangeText={(text) => {
          if (requireEntity) return;
          setContractQuery(text);
          setSelectedContract(null);
          setVehicleQuery("");
          setFilteredVehicles([]);
          setSelectedVehicle(null);
          setOdometer("");
          setPhoto(null);
          setOriginText("");
        }}
      />
      {contractList.length > 0 && selectedCity && !selectedContract && (
        <View style={styles.suggestionContainer}>
          {contractList.map((c) => (
            <TouchableOpacity
              key={c.id}
              style={styles.suggestion}
              disabled={requireEntity}
              onPress={() => {
                if (requireEntity) return;
                setSelectedContract(c);
                setContractQuery(c.name);
                setContractList([]);
              }}
            >
              <Text style={styles.suggestionText}>{c.name}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Veículo */}
      <Text style={styles.label}>Veículo</Text>
      <TextInput
        style={[
          styles.input,
          (!selectedContract || requireEntity) && styles.disabled,
        ]}
        placeholder="Selecione o veículo"
        placeholderTextColor="#94A3B8"
        value={selectedVehicle?.plate || vehicleQuery}
        editable={!requireEntity && !!selectedContract}
        onChangeText={(text) => {
          if (requireEntity) return;
          setVehicleQuery(text);
          setSelectedVehicle(null);
          setOdometer("");
          setPhoto(null);
          setOriginText("");
        }}
      />
      {filteredVehicles.length > 0 && selectedContract && !selectedVehicle && (
        <View style={styles.suggestionContainer}>
          {filteredVehicles.map((v) => (
            <TouchableOpacity
              key={v.id}
              style={styles.suggestion}
              disabled={requireEntity}
              onPress={() => {
                if (requireEntity) return;
                setSelectedVehicle(v);
                setVehicleQuery(v.plate);
                setFilteredVehicles([]);
                setOdometer(String(v.mileage || 0));
                setPhoto(null);
                // mantém originText do usuário, se já digitou
              }}
            >
              <Text style={styles.suggestionText}>
                {v.plate} • KM {v.mileage ?? 0}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* MOSTRAR APENAS SE FOR RDA_OPEN */}
      {mode === "RDA_OPEN" && (
        <>
          <Text style={styles.label}>Local de origem</Text>
          <TextInput
            style={[
              styles.input,
              (!selectedVehicle || requireEntity) && styles.disabled,
            ]}
            placeholder="Ex.: Garagem / Depósito"
            placeholderTextColor="#94A3B8"
            value={originText}
            editable={!requireEntity && !!selectedVehicle}
            onChangeText={(text) => {
              if (requireEntity) return;
              setOriginText(text);
            }}
            maxLength={80}
          />
          {openingFieldGroups.length > 0 && (
            <View style={styles.openSection}>
              <Text style={styles.openSectionTitle}>Campos adicionais do contrato</Text>
              <Text style={styles.openSectionSubtitle}>
                Informações configuradas no contrato para abertura do RDA.
              </Text>
              {openingFieldGroups.map((group) => (
                <View key={group.key || group.title}>
                  {Array.isArray(group.fields) && group.fields.length
                    ? group.fields.map(renderOpeningField)
                    : null}
                </View>
              ))}
            </View>
          )}
        </>
      )}

      {/* Hodômetro + Foto */}
      <Text style={styles.label}>Hodômetro atual (km)</Text>
      <TextInput
        style={[
          styles.input,
          (!selectedVehicle || requireEntity) && styles.disabled,
        ]}
        placeholder="Ex.: 123456"
        placeholderTextColor="#94A3B8"
        keyboardType="numeric"
        value={odometer}
        editable={!requireEntity && !!selectedVehicle}
        onChangeText={(text) => {
          if (requireEntity) return;
          setOdometer(text);
        }}
      />

      <TouchableOpacity
        style={[
          styles.photoBtn,
          (!selectedVehicle || requireEntity) && { opacity: 0.6 },
        ]}
        onPress={() => {
          if (requireEntity) return;
          pickImage();
        }}
        disabled={!selectedVehicle || requireEntity}
      >
        <Text style={styles.photoBtnText}>
          {photo ? "Alterar foto do hodômetro" : "Anexar foto do hodômetro"}
        </Text>
      </TouchableOpacity>

      {photo && <Image source={{ uri: photo }} style={styles.photo} />}

      <TouchableOpacity
        style={[
          styles.submitBtn,
          (loading || requireEntity) && { opacity: 0.7 },
        ]}
        onPress={handleConfirm}
        disabled={loading || requireEntity}
      >
        {loading ? (
          <ActivityIndicator color="#2563EB" />
        ) : (
          <Text style={styles.submitText}>
            {mode === "RDA_OPEN" ? "Iniciar RDA" : "Iniciar Checklist"}
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, backgroundColor: "#0F172A", minHeight: "100%" },
  title: { color: "#FFF", fontSize: 18, fontWeight: "700", marginBottom: 12 },
  label: { color: "#FFF", marginTop: 14, marginBottom: 6, fontWeight: "600" },
  entityNotice: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  entityNoticeText: { color: "#94A3B8", fontSize: 13 },
  input: {
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    color: "#FFF",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  disabled: { opacity: 0.6 },
  suggestionContainer: {
    backgroundColor: "#0F172A",
    borderRadius: 10,
    marginTop: 6,
    overflow: "hidden",
  },
  suggestion: {
    padding: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(226, 232, 240, 0.16)",
  },
  suggestionText: { color: "#FFF" },
  photoBtn: {
    marginTop: 12,
    backgroundColor: "#2563EB",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  photoBtnText: { color: "#FFF", fontWeight: "700" },
  photo: {
    width: 120,
    height: 120,
    borderRadius: 10,
    marginTop: 10,
    alignSelf: "center",
  },
  // Abertura - seção de campos adicionais (tema AxisOps)
  openSection: {
    marginTop: 16,
    backgroundColor: "rgba(226, 232, 240, 0.08)",
    borderRadius: 12,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#2563EB",
  },
  openSectionTitle: {
    color: "#FFF",
    fontWeight: "700",
    fontSize: 16,
  },
  openSectionSubtitle: {
    color: "#94A3B8",
    marginTop: 6,
    fontSize: 13,
  },
  openField: { marginTop: 12 },
  openLabel: { color: "#FFF", fontWeight: "600", marginBottom: 6 },
  openError: { color: "#FFD0D6", marginTop: 4 },
  openChipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  openChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#2563EB",
    backgroundColor: "rgba(226, 232, 240, 0.08)",
  },
  openChipSelected: {
    backgroundColor: "#2563EB",
    borderColor: "#2563EB",
  },
  openChipDisabled: {
    opacity: 0.6,
  },
  openChipText: { color: "#94A3B8", fontWeight: "600" },
  openChipTextSelected: { color: "#FFF" },
  openBooleanRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  openMultilineInput: { height: 100, textAlignVertical: "top" },
  submitBtn: {
    marginTop: 18,
    backgroundColor: "#FFF",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center",
    marginBottom: 28,
  },
  submitText: { color: "#2563EB", fontWeight: "800" },

  topBar: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
    color: "#fff",
  },

  topBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  menuBtn: {
    backgroundColor: "#E2E8F0",
  },
  newBtn: {
    backgroundColor: "#fff",
  },
  topBtnText: { color: "#2563EB", fontWeight: "700" },
});
