import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  TextInput,
  Image,
  ScrollView,
  Switch,
} from "react-native";
import api from "../api/api";
import DatePickerField from "../components/DatePickerField";
import { EntityContext } from "../contexts/EntityContext";
import { useSync } from "../contexts/SyncContext";
import {
  extractContractClosingFields,
  extractContractOpeningFields,
} from "../utils/contractFields";
import {
  appendEntityParam,
  matchesCurrentEntity,
  normalizeEntityId,
  requireEntitySelection,
  resolveEntityId,
} from "../utils/entity";
import {
  pickOptimizedPhoto,
  showPhotoSourceOptions,
} from "../utils/photoPicker";
import sessionStore from "../services/offlineChecklists/sessionStore";
import RDAService from "../services/rda/RDAService";

function sqlNow(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const Y = d.getFullYear(),
    M = pad(d.getMonth() + 1),
    D = pad(d.getDate());
  const h = pad(d.getHours()),
    m = pad(d.getMinutes()),
    s = pad(d.getSeconds());
  return `${Y}-${M}-${D} ${h}:${m}:${s}`;
}

const VEHICLE_GET = (id) => `/vehicles/${id}`;

const unwrapResponseData = (response) => {
  if (!response) return response;
  if (response.data?.data !== undefined) return response.data.data;
  return response.data ?? response;
};

const resolveEntityCandidate = (value) => {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value === "object") {
    return resolveEntityId(value);
  }
  return normalizeEntityId(value);
};

export default function RDAOpenScreen({ route, navigation }) {
  const { rdaId, sessionId: routeSessionIdParam } = route.params || {};
  const [rda, setRda] = useState(null);
  const [loading, setLoading] = useState(true);

  const [endOdo, setEndOdo] = useState("");
  const [closing, setClosing] = useState(false);
  const [photoUri, setPhotoUri] = useState(null);

  const [closingFieldGroups, setClosingFieldGroups] = useState([]);
  const [openingFieldGroups, setOpeningFieldGroups] = useState([]);
  const [additionalValues, setAdditionalValues] = useState({});
  const [additionalErrors, setAdditionalErrors] = useState({});

  // NOVO: destino digitado no fechamento
  const [destText, setDestText] = useState("");

  const { currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const { enqueueSubmission, online } = useSync();
  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);
  const sessionRef = useRef(null);
  const [sessionId, setSessionId] = useState(null);

  const updateSessionRef = useCallback((session) => {
    sessionRef.current = session;
    setSessionId(session?.id ?? null);
  }, []);
  const hasOwn = Object.prototype.hasOwnProperty;
  const resolveAvailableEntityId = useCallback(
    (...sources) => {
      const candidates = [currentEntityId, ...sources];
      for (const candidate of candidates) {
        const resolved = resolveEntityCandidate(candidate);
        if (resolved !== null) {
          return resolved;
        }
      }
      return null;
    },
    [currentEntityId]
  );

  const closingFields = useMemo(
    () =>
      closingFieldGroups.flatMap((group) =>
        Array.isArray(group.fields) ? group.fields : []
      ),
    [closingFieldGroups]
  );

  const openingFields = useMemo(
    () =>
      openingFieldGroups.flatMap((group) =>
        Array.isArray(group.fields) ? group.fields : []
      ),
    [openingFieldGroups]
  );

  const openingFieldMap = useMemo(() => {
    const map = new Map();
    openingFields.forEach((field) => {
      if (field?.key) {
        map.set(field.key, field);
      }
    });
    return map;
  }, [openingFields]);

  const formatAdditionalValue = (field, value) => {
    if (value === undefined || value === null || value === "") {
      return "Não preenchido";
    }
    if (field?.type === "boolean") {
      return value ? "Sim" : "Não";
    }
    if (Array.isArray(value)) {
      return value.join(", ");
    }
    return String(value);
  };

  const openingResponses = rda?.opening_additional_data || {};
  const openingUnmatchedEntries = useMemo(() => {
    return Object.entries(openingResponses).filter(([key]) => !openingFieldMap.has(key));
  }, [openingResponses, openingFieldMap]);

  const hydrateContractFields = async (routeData) => {
    if (!routeData) {
      setClosingFieldGroups([]);
      setAdditionalValues({});
      setAdditionalErrors({});
      return;
    }

    let contractData = routeData.contract;
    if (!contractData && routeData.contract_id) {
      try {
        const contractResponse = await api.get(
          `/contracts/${routeData.contract_id}`,
          {
            params: appendEntityParam({}, isSuperAdmin, currentEntityId),
          }
        );
        contractData = unwrapResponseData(contractResponse);
      } catch (error) {
        console.warn(
          "Falha ao carregar contrato do RDA",
          error?.response?.data || error?.message
        );
      }
    }

    const { groups, fields } = extractContractClosingFields(
      contractData || routeData.contract || {},
      routeData
    );

    setClosingFieldGroups(groups);
    setAdditionalErrors({});

    const existingData = routeData.closing_additional_data || {};
    const initialValues = {};
    fields.forEach((field) => {
      if (existingData[field.key] !== undefined && existingData[field.key] !== null) {
        initialValues[field.key] = existingData[field.key];
      } else {
        initialValues[field.key] = field.type === "boolean" ? false : "";
      }
    });
    setAdditionalValues(initialValues);

    const openingExtraction = extractContractOpeningFields(
      contractData || routeData.contract || {},
      routeData
    );
    setOpeningFieldGroups(openingExtraction.groups || []);
  };

  const updateAdditionalValue = (key, value) => {
    setAdditionalValues((prev) => ({ ...prev, [key]: value }));
    setAdditionalErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const buildClosingAdditionalData = () => {
    if (!closingFields.length) return {};
    const errors = {};
    const normalized = {};

    closingFields.forEach((field) => {
      const rawValue = additionalValues[field.key];
      const hasValue =
        rawValue !== undefined &&
        rawValue !== null &&
        rawValue !== "" &&
        !(Array.isArray(rawValue) && rawValue.length === 0);

      if (field.is_required && !hasValue) {
        errors[field.key] = "Campo obrigatório";
        return;
      }

      if (!hasValue) {
        return;
      }

      if (field.type === "number") {
        const normalizedValue =
          typeof rawValue === "string" ? rawValue.replace(/,/g, ".") : rawValue;
        const parsed = Number(normalizedValue);
        if (Number.isNaN(parsed)) {
          errors[field.key] = "Informe um número válido";
        } else {
          normalized[field.key] = parsed;
        }
        return;
      }

      if (field.type === "boolean") {
        normalized[field.key] = Boolean(rawValue);
        return;
      }

      if (field.type === "select" && field.options.length) {
        const valueText = String(rawValue);
        if (!field.options.includes(valueText)) {
          errors[field.key] = "Selecione uma opção válida";
          return;
        }
        normalized[field.key] = valueText;
        return;
      }

      normalized[field.key] = String(rawValue);
    });

    if (Object.keys(errors).length) {
      setAdditionalErrors(errors);
      Alert.alert(
        "Campos obrigatórios",
        "Preencha os campos adicionais definidos no contrato antes de encerrar o RDA."
      );
      return null;
    }

    setAdditionalErrors({});
    return normalized;
  };

  const renderAdditionalField = (field) => {
    const value = additionalValues[field.key];
    const error = additionalErrors[field.key];
    const requiredIndicator = field.is_required ? " *" : "";

    if (field.type === "boolean") {
      return (
        <View key={field.key} style={styles.additionalField}>
          <View style={styles.additionalBooleanRow}>
            <Text style={styles.additionalLabel}>
              {field.label}
              {requiredIndicator}
            </Text>
            <Switch
              value={Boolean(value)}
              onValueChange={(checked) => updateAdditionalValue(field.key, checked)}
              trackColor={{ false: "#94A3B8", true: "#2563EB" }}
              thumbColor={value ? "#FFFFFF" : undefined}
            />
          </View>
          {error ? <Text style={styles.additionalError}>{error}</Text> : null}
        </View>
      );
    }

    if (field.type === "select" && field.options.length) {
      return (
        <View key={field.key} style={styles.additionalField}>
          <Text style={styles.additionalLabel}>
            {field.label}
            {requiredIndicator}
          </Text>
          <View style={styles.additionalChipsRow}>
            {field.options.map((option) => {
              const selected = value === option;
              return (
                <TouchableOpacity
                  key={option}
                  style={[
                    styles.additionalChip,
                    selected && styles.additionalChipSelected,
                  ]}
                  onPress={() => updateAdditionalValue(field.key, option)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.additionalChipText,
                      selected && styles.additionalChipTextSelected,
                    ]}
                  >
                    {option}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {error ? <Text style={styles.additionalError}>{error}</Text> : null}
        </View>
      );
    }

    if (field.type === "date") {
      return (
        <View key={field.key} style={styles.additionalField}>
          <Text style={styles.additionalLabel}>
            {field.label}
            {requiredIndicator}
          </Text>
          <DatePickerField
            value={value}
            onChange={(date) => updateAdditionalValue(field.key, date)}
            placeholder="Selecione a data"
          />
          {error ? <Text style={styles.additionalError}>{error}</Text> : null}
        </View>
      );
    }

    const isNumeric = field.type === "number";
    const isMultiline = field.type === "textarea" || field.type === "multiline";

    return (
      <View key={field.key} style={styles.additionalField}>
        <Text style={styles.additionalLabel}>
          {field.label}
          {requiredIndicator}
        </Text>
        <TextInput
          style={[styles.input, isMultiline && styles.additionalMultilineInput]}
          value={value == null ? "" : String(value)}
          onChangeText={(text) => updateAdditionalValue(field.key, text)}
          keyboardType={isNumeric ? "numeric" : "default"}
          multiline={isMultiline}
          numberOfLines={isMultiline ? 3 : undefined}
          placeholder={isNumeric ? "Informe um número" : undefined}
        />
        {error ? <Text style={styles.additionalError}>{error}</Text> : null}
      </View>
    );
  };

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        if (requireEntity) {
          updateSessionRef(null);
          setRda(null);
          setClosingFieldGroups([]);
          setOpeningFieldGroups([]);
          setAdditionalValues({});
          setAdditionalErrors({});
          setPhotoUri(null);
          setEndOdo("");
          setDestText("");
          return;
        }

        let session = null;
        try {
          const storedSession = routeSessionIdParam
            ? await sessionStore.getSession(routeSessionIdParam)
            : await sessionStore.findSessionByRouteId(rdaId);
          if (cancelled) {
            return;
          }
          if (storedSession) {
            session = storedSession;
            updateSessionRef(storedSession);
          } else {
            updateSessionRef(null);
          }
        } catch (sessionError) {
          console.warn("Falha ao carregar sessão local do RDA", sessionError);
        }

        let routeData = session?.routeSnapshot
          ? {
              ...session.routeSnapshot,
              contract: session.routeSnapshot.contract || session.contract || null,
              vehicle: session.routeSnapshot.vehicle || session.vehicle || null,
              id: session.routeSnapshot.id ?? session.serverRouteId ?? rdaId ?? null,
            }
          : null;

        if (!routeData && rdaId) {
          try {
            const res = await RDAService.getRDAById(
              rdaId,
              appendEntityParam({}, isSuperAdmin, currentEntityId)
            );
            routeData = res?.data ?? res ?? null;
          } catch (apiError) {
            if (!routeData) {
              throw apiError;
            }
          }
        }

        if (!routeData) {
          throw new Error("RDA indisponível offline.");
        }

        if (
          isSuperAdmin &&
          !matchesCurrentEntity(routeData, currentEntityId, { allowMissing: true })
        ) {
          setRda(null);
          Alert.alert(
            "Rota não disponível",
            "A rota selecionada não pertence à entidade atual."
          );
          navigation.replace("RDAList");
          return;
        }

        if (cancelled) {
          return;
        }

        setRda(routeData);

        const storedDestination =
          session && hasOwn.call(session, "closingDestination")
            ? session.closingDestination ?? ""
            : undefined;
        const resolvedDestination =
          storedDestination !== undefined
            ? String(storedDestination)
            : routeData?.destination || "";
        setDestText(resolvedDestination);

        const storedMileage =
          session && hasOwn.call(session, "closingMileage")
            ? session.closingMileage
            : undefined;
        const hasStoredMileage =
          storedMileage !== undefined && storedMileage !== null;
        const resolvedMileage = hasStoredMileage
          ? String(storedMileage)
          : routeData?.mileage_end != null
          ? String(routeData.mileage_end)
          : routeData?.vehicle?.mileage != null
          ? String(routeData.vehicle.mileage)
          : "";
        setEndOdo(resolvedMileage);

        setPhotoUri(session?.closingOdometerPhoto ?? null);

        await hydrateContractFields(routeData);

        if (!cancelled && session?.closingAdditionalData) {
          setAdditionalValues((prev) => ({
            ...prev,
            ...session.closingAdditionalData,
          }));
        }

        try {
          const routeIdentity = routeData?.id ?? rdaId ?? null;
          const routeEntityId = resolveAvailableEntityId(session, routeData);
          const sessionPatch = {
            routeSnapshot: routeData,
            entityId: routeEntityId,
          };
          const ensured =
            routeIdentity != null
              ? await sessionStore.ensureRouteSession(
                  routeIdentity,
                  routeData,
                  {
                    entityId: routeEntityId,
                  }
                )
              : session?.id
              ? await sessionStore.updateSession(session.id, sessionPatch)
              : null;
          if (!cancelled && ensured) {
            updateSessionRef(ensured);
          }
        } catch (sessionError) {
          console.warn("Falha ao preparar sessão local do RDA", sessionError);
        }
      } catch (e) {
        console.error(e?.response?.data || e?.message || e);
        if (!cancelled) {
          Alert.alert("Erro", "Não foi possível carregar o RDA.");
          navigation.replace("RDAList");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [
    rdaId,
    routeSessionIdParam,
    currentEntityId,
    isSuperAdmin,
    requireEntity,
    navigation,
    updateSessionRef,
    resolveAvailableEntityId,
  ]);

  useEffect(() => {
    let cancelled = false;
    const needsFetch =
      (!endOdo || String(endOdo).trim() === "") &&
      rda?.vehicle_id &&
      !(rda?.vehicle && rda.vehicle.mileage != null);
    if (!needsFetch) {
      return undefined;
    }

    const fetchMileage = async () => {
      try {
        const resp = await api.get(VEHICLE_GET(rda.vehicle_id), {
          params: appendEntityParam({}, isSuperAdmin, currentEntityId),
        });
        const vehicle = unwrapResponseData(resp) || {};
        if (!cancelled && vehicle?.mileage != null) {
          setEndOdo(String(vehicle.mileage));
          return;
        }
        if (!cancelled && (!endOdo || String(endOdo).trim() === "") && rda?.mileage_start != null) {
          setEndOdo(String(rda.mileage_start));
        }
      } catch (error) {
        console.warn(
          "Falha ao obter quilometragem atual do veiculo",
          error?.response?.data || error?.message
        );
        if (!cancelled && (!endOdo || String(endOdo).trim() === "") && rda?.mileage_start != null) {
          setEndOdo(String(rda.mileage_start));
        }
      }
    };

    fetchMileage();

    return () => {
      cancelled = true;
    };
  }, [endOdo, rda?.vehicle_id, rda?.vehicle?.mileage, rda?.mileage_start, isSuperAdmin, currentEntityId]);

  useEffect(() => {
    if (!sessionId) {
      return;
    }

    let cancelled = false;

    const persistState = async () => {
      try {
        const patch = {
          closingAdditionalData: additionalValues,
          closingMileage: endOdo,
          closingDestination: destText,
          closingOdometerPhoto: photoUri,
          mileage: endOdo,
        };
        const updated = await sessionStore.updateSession(sessionId, patch);
        if (!cancelled && updated) {
          updateSessionRef(updated);
        }
      } catch (error) {
        console.warn("Falha ao atualizar sessão do RDA", error);
      }
    };

    persistState();

    return () => {
      cancelled = true;
    };
  }, [
    sessionId,
    additionalValues,
    endOdo,
    destText,
    photoUri,
    updateSessionRef,
  ]);

  const saveOdometerPhoto = async (source) => {
    const uri = await pickOptimizedPhoto({
      source,
      cameraPermissionMessage:
        "Precisamos de acesso à câmera para registrar a foto do hodômetro.",
      libraryPermissionMessage:
        "Precisamos de acesso à galeria para selecionar a foto do hodômetro.",
      missingPhotoMessage: "Não foi possível obter a foto do hodômetro.",
      optimizeWarning: "Falha ao otimizar imagem do hodômetro do RDA",
    });
    if (!uri) return;
    setPhotoUri(uri);
  };

  const pickOdometerPhoto = () => {
    showPhotoSourceOptions({
      title: "Foto do hodômetro",
      message: "Escolha como deseja anexar a foto.",
      cameraLabel: photoUri ? "Refazer foto" : "Tirar foto",
      libraryLabel: photoUri ? "Trocar pela galeria" : "Escolher da galeria",
      onSelect: saveOdometerPhoto,
    });
  };

  const resolveVehicleTemplateId = async () => {
    const vehicle = rda?.vehicle || {};
    const inline =
      vehicle?.checklist_template_id ||
      vehicle?.template_id ||
      vehicle?.checklist_template?.id;
    if (inline) return inline;
    try {
      const resp = await api.get(VEHICLE_GET(vehicle?.id || rda?.vehicle_id), {
        params: appendEntityParam({}, isSuperAdmin, currentEntityId),
      });
      const v = unwrapResponseData(resp) || {};
      return (
        v.checklist_template_id ||
        v.template_id ||
        v.checklist_template?.id ||
        null
      );
    } catch (e) {
      console.warn(
        "Falha ao obter veículo p/ templateId",
        e?.response?.data || e?.message
      );
      return null;
    }
  };

  const doClose = async () => {
    if (closing) {
      return;
    }

    try {
      const end = parseInt(String(endOdo).replace(/\D/g, ""), 10);
      if (!end || !rda?.mileage_start) {
        Alert.alert(
          "Atenção",
          "Informe o hodômetro final e garanta km inicial no RDA."
        );
        return;
      }
      if (end < rda.mileage_start) {
        Alert.alert(
          "Atenção",
          "O hodômetro final não pode ser menor que o inicial."
        );
        return;
      }
      if (!photoUri) {
        Alert.alert(
          "Foto obrigatória",
          "Anexe a foto do hodômetro para encerrar o RDA."
        );
        return;
      }

      const closingAdditionalData = buildClosingAdditionalData();
      if (closingAdditionalData === null) {
        return;
      }

      setClosing(true);

      const templateId = await resolveVehicleTemplateId();
      if (!templateId) {
        setClosing(false);
        Alert.alert(
          "Atenção",
          "Não foi possível identificar o template de checklist do veículo."
        );
        return;
      }

      const normalizedDestination = (destText || "").trim();
      const routeSnapshot = rda || sessionRef.current?.routeSnapshot || {};
      const entityForSession = resolveAvailableEntityId(
        sessionRef.current,
        rda,
        routeSnapshot
      );

      let session = sessionRef.current || null;

      try {
        const routeIdentity =
          rda?.id ?? rdaId ?? session?.serverRouteId ?? routeSnapshot?.id ?? null;
        const ensured =
          routeIdentity != null
            ? await sessionStore.ensureRouteSession(routeIdentity, routeSnapshot, {
                entityId: entityForSession,
              })
            : session?.id
            ? await sessionStore.updateSession(session.id, {
                routeSnapshot,
                entityId: entityForSession,
              })
            : null;
        if (ensured) {
          session = ensured;
        }
      } catch (sessionError) {
        console.warn("Falha ao preparar sessão local do RDA", sessionError);
      }

      if (!session?.id) {
        const created = await sessionStore.createSession({
          serverRouteId: rda?.id ?? rdaId ?? null,
          routeSnapshot,
          entityId: entityForSession,
        });
        session = created;
      }

      if (!session?.id) {
        throw new Error("Sessão local indisponível para o RDA.");
      }

      const vehicleId = rda?.vehicle_id ?? session.vehicleId ?? null;
      if (!vehicleId) {
        setClosing(false);
        Alert.alert(
          "Atenção",
          "Não foi possível identificar o veículo relacionado ao RDA."
        );
        return;
      }

      let activeSession = session;
      const routeSessionId = activeSession.id;
      const scopedEntityId = resolveAvailableEntityId(
        activeSession,
        routeSnapshot,
        rda
      );
      const routeSessionMeta = activeSession.meta || {};
      let closingChecklistSession = null;
      const existingClosingChecklistSessionId =
        routeSessionMeta.closingChecklistSessionId || null;

      if (existingClosingChecklistSessionId) {
        try {
          closingChecklistSession = await sessionStore.getSession(
            existingClosingChecklistSessionId
          );
        } catch (sessionError) {
          console.warn(
            "Falha ao recuperar sessão do checklist de fechamento",
            sessionError
          );
        }
      }

      const vehicleData =
        rda?.vehicle || activeSession.vehicle || routeSnapshot?.vehicle || null;
      const contractData =
        rda?.contract || activeSession.contract || routeSnapshot?.contract || null;
      const closingChecklistPatch = {
        vehicleId,
        vehicle: vehicleData,
        vehicleLabel:
          vehicleData?.plate ||
          vehicleData?.label ||
          vehicleData?.name ||
          activeSession.vehicleLabel ||
          `#${vehicleId}`,
        mileage: end,
        odometerPhoto: photoUri,
        contractId:
          rda?.contract_id ??
          activeSession.contractId ??
          routeSnapshot?.contract_id ??
          null,
        contract: contractData,
        mode: "RDA_CLOSE",
        entityId: scopedEntityId,
        templateId,
        closingAdditionalData,
        closingMileage: String(endOdo),
        closingDestination: normalizedDestination,
        closingOdometerPhoto: photoUri,
        meta: {
          ...(closingChecklistSession?.meta || {}),
          routeSessionId,
          role: "rda-closing-checklist",
        },
      };

      if (closingChecklistSession?.id) {
        const updatedClosingSession = await sessionStore.updateSession(
          closingChecklistSession.id,
          closingChecklistPatch
        );
        if (updatedClosingSession) {
          closingChecklistSession = updatedClosingSession;
        }
      } else {
        closingChecklistSession = await sessionStore.createSession(
          closingChecklistPatch
        );
      }

      if (!closingChecklistSession?.id) {
        throw new Error("Sessão local indisponível para o checklist de fechamento.");
      }

      const closingChecklistSessionId = closingChecklistSession.id;

      try {
        const updatedRouteSession = await sessionStore.updateSession(routeSessionId, {
          templateId,
          closingAdditionalData,
          closingMileage: endOdo,
          closingDestination: normalizedDestination,
          closingOdometerPhoto: photoUri,
          meta: {
            ...routeSessionMeta,
            closingChecklistSessionId,
          },
        });
        if (updatedRouteSession) {
          activeSession = updatedRouteSession;
        }
      } catch (sessionError) {
        console.warn("Falha ao atualizar sessão local do RDA", sessionError);
      }
      updateSessionRef(activeSession);

      const attachments = [
        {
          field: "photo_odometer",
          uri: photoUri,
          name: "odometer_close.jpg",
          mimeType: "image/jpeg",
        },
      ];

      const checklistPayload = {
        vehicle_id: String(vehicleId),
        date: sqlNow().slice(0, 10),
        status: "OK",
        vehicle_mileage: String(end),
        checklist_template_id: templateId,
        contract_id: rda?.contract_id || undefined,
      };

      const checklistMeta = {
        operation: "create-checklist",
        includeEntity: scopedEntityId != null,
        entityId: scopedEntityId,
        vehicleId,
        vehicleMileage: end,
        templateId,
        mode: "RDA_CLOSE",
        localSessionId: closingChecklistSessionId,
        routeId: rda?.id ?? null,
        routeSessionId,
      };

      const checklistEntry = await enqueueSubmission(
        "checklist",
        {
          payload: checklistPayload,
          attachments,
          meta: checklistMeta,
        },
        { processImmediately: online }
      );

      if (checklistEntry?.status === "error") {
        Alert.alert(
          "Erro",
          checklistEntry?.lastError ||
            "Falha ao preparar o checklist de fechamento. Tente novamente."
        );
        setClosing(false);
        return;
      }

      if (checklistEntry?.id) {
        try {
          if (typeof sessionStore.linkQueueEntry === "function") {
            await sessionStore.linkQueueEntry(
              closingChecklistSessionId,
              checklistEntry.id,
              { templateId }
            );
          } else {
            await sessionStore.updateSession(closingChecklistSessionId, {
              queueEntryId: checklistEntry.id,
              templateId,
            });
          }

          const updatedRouteSession = await sessionStore.updateSession(
            routeSessionId,
            {
              closingChecklistQueueEntryId: checklistEntry.id,
              meta: {
                ...(activeSession.meta || {}),
                closingChecklistSessionId,
              },
            }
          );
          if (updatedRouteSession) {
            activeSession = updatedRouteSession;
            updateSessionRef(updatedRouteSession);
          }
        } catch (sessionError) {
          console.warn(
            "Falha ao registrar checklist offline para o RDA",
            sessionError
          );
        }
      }

      const enqueueRouteClose = async () => {
        setClosing(true);
        try {
          let latestRouteSession = sessionRef.current || activeSession;
          let latestClosingSession = closingChecklistSession || null;
          try {
            const storedRouteSession = await sessionStore.getSession(routeSessionId);
            if (storedRouteSession) {
              latestRouteSession = storedRouteSession;
              updateSessionRef(storedRouteSession);
            }
          } catch (sessionError) {
            console.warn(
              "Falha ao recuperar sessão local do RDA antes de fechar",
              sessionError
            );
          }

          try {
            const storedClosingSession = await sessionStore.getSession(
              closingChecklistSessionId
            );
            if (!storedClosingSession?.id) {
              throw new Error("Checklist de fechamento indisponível.");
            }
            latestClosingSession = storedClosingSession;
          } catch (sessionError) {
            console.warn(
              "Falha ao recuperar checklist de fechamento antes de fechar o RDA",
              sessionError
            );
          }

          const closeEntityId = resolveAvailableEntityId(
            latestRouteSession,
            latestClosingSession,
            latestRouteSession?.routeSnapshot,
            latestClosingSession?.routeSnapshot,
            rda,
            routeSnapshot,
            scopedEntityId
          );

          const sessionClosingData =
            latestRouteSession?.closingAdditionalData ||
            closingAdditionalData ||
            {};
          const destinationSource =
            latestRouteSession &&
            hasOwn.call(latestRouteSession, "closingDestination")
              ? latestRouteSession.closingDestination
              : normalizedDestination;
          const resolvedDestination =
            (destinationSource || "").trim() || rda?.destination || undefined;

          const mileageSource =
            latestRouteSession && hasOwn.call(latestRouteSession, "closingMileage")
              ? latestRouteSession.closingMileage
              : endOdo;
          const parsedMileage = parseInt(
            String(mileageSource ?? end).replace(/\D/g, ""),
            10
          );
          const mileageValue = Number.isFinite(parsedMileage)
            ? parsedMileage
            : end;
          const resolvedRouteId =
            rda?.id ??
            latestRouteSession?.serverRouteId ??
            latestRouteSession?.routeSnapshot?.id ??
            null;

          const routePayload = {
            route_id: resolvedRouteId,
            end_date: sqlNow(),
            mileage_end: mileageValue,
            destination: resolvedDestination,
            entity_id: closeEntityId ?? undefined,
            closing_additional_data:
              sessionClosingData && Object.keys(sessionClosingData).length
                ? sessionClosingData
                : undefined,
          };

          const routeMeta = {
            operation: "close",
            includeEntity: closeEntityId != null,
            entityId: closeEntityId,
            localSessionId: routeSessionId,
            checklistSessionId: closingChecklistSessionId,
            routeSessionId,
            requireChecklistId: true,
            vehicleId,
            mileageEnd: mileageValue,
          };

          const routeEntry = await enqueueSubmission(
            "rda",
            { payload: routePayload, meta: routeMeta },
            { processImmediately: online }
          );

          if (routeEntry?.status === "error") {
            Alert.alert(
              "Erro",
              routeEntry?.lastError ||
                "Falha ao preparar o fechamento do RDA. Tente novamente."
            );
            return true;
          }

          if (routeEntry?.id) {
            try {
              const updatedRouteSession = await sessionStore.updateSession(
                routeSessionId,
                {
                  closingRouteQueueEntryId: routeEntry.id,
                  meta: {
                    ...(latestRouteSession?.meta || {}),
                    closingChecklistSessionId,
                  },
                }
              );
              if (updatedRouteSession) {
                updateSessionRef(updatedRouteSession);
              }
            } catch (sessionError) {
              console.warn(
                "Falha ao registrar envio de fechamento do RDA",
                sessionError
              );
            }
          }

          if (routeEntry?.status === "sent") {
            Alert.alert("Pronto!", "RDA encerrado com sucesso.");
          } else {
            Alert.alert(
              "Sincronização pendente",
              "O fechamento do RDA será concluído automaticamente quando a conexão estiver disponível."
            );
          }

          navigation.reset({ index: 0, routes: [{ name: "RDAList" }] });
          return true;
        } catch (error) {
          console.error(
            "Erro ao enfileirar fechamento do RDA",
            error?.response?.data || error?.message || error
          );
          Alert.alert(
            "Erro",
            "Não foi possível preparar o fechamento do RDA. Tente novamente."
          );
          return true;
        } finally {
          setClosing(false);
        }
      };

      setClosing(false);

      navigation.navigate("ChecklistQuestions", {
        checklistId: closingChecklistSessionId,
        templateId,
        entityId: scopedEntityId,
        onDone: enqueueRouteClose,
        onPending: enqueueRouteClose,
      });
    } catch (e) {
      console.error(
        "Erro ao iniciar checklist de fechamento",
        e?.response?.data || e?.message || e
      );
      Alert.alert(
        "Erro",
        "Não foi possível iniciar o checklist de fechamento."
      );
      setClosing(false);
    }
  };

const kmCalc =
  rda?.mileage_start && endOdo
  ? parseInt(String(endOdo).replace(/\D/g, ""), 10) - rda.mileage_start
  : null;
  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
        <Text style={{ marginTop: 8 }}>Carregando RDA...</Text>
      </View>
    );
  }

  if (requireEntity) {
    return (
      <View style={styles.center}>
        <Text style={styles.requireEntityText}>
          Selecione uma entidade para visualizar e encerrar o RDA.
        </Text>
      </View>
    );
  }

  if (!rda) {
    return (
      <View style={styles.center}>
        <Text>RDA não encontrado.</Text>
        <TouchableOpacity
          style={styles.btn}
          onPress={() => navigation.replace("RDAList")}
        >
          <Text style={styles.btnText}>Voltar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>RDA #{rda.id}</Text>
      <Text style={styles.sub}>
        Veículo: {rda.vehicle?.plate || rda.vehicle_id} • Início:{" "}
        {rda.start_date || "-"}
      </Text>
      <Text style={styles.sub}>
        Origem: {rda.origin || "-"} → Destino: {rda.destination || "-"}
      </Text>

      {/* NOVO: destino no fechamento */}
      <Text style={[styles.label, { marginTop: 16 }]}>Local de destino</Text>
      <TextInput
        style={styles.input}
        placeholder="Ex.: Cliente X / Base"
        placeholderTextColor="#94A3B8"
        value={destText}
        onChangeText={setDestText}
        maxLength={80}
      />

      {openingFieldGroups.length || openingUnmatchedEntries.length ? (
        <View style={styles.openingSummary}>
          <Text style={styles.openingSummaryTitle}>Informações da abertura</Text>
          <Text style={styles.openingSummarySubtitle}>
            Resumos dos campos preenchidos na abertura do RDA.
          </Text>

          {openingFieldGroups.map((group) => (
            <View key={group.key || group.title} style={styles.openingGroup}>
              {group.title ? (
                <Text style={styles.openingGroupTitle}>{group.title}</Text>
              ) : null}
              {Array.isArray(group.fields) && group.fields.length ? (
                group.fields.map((field) => {
                  const value = openingResponses[field.key];
                  return (
                    <View key={field.key} style={styles.openingRow}>
                      <Text style={styles.openingRowLabel}>{field.label}</Text>
                      <Text style={styles.openingRowValue}>
                        {formatAdditionalValue(field, value)}
                      </Text>
                    </View>
                  );
                })
              ) : null}
            </View>
          ))}

          {openingUnmatchedEntries.length ? (
            <View style={styles.openingGroup}>
              <Text style={styles.openingGroupTitle}>Outros dados</Text>
              {openingUnmatchedEntries.map(([key, value]) => (
                <View key={key} style={styles.openingRow}>
                  <Text style={styles.openingRowLabel}>{key}</Text>
                  <Text style={styles.openingRowValue}>{String(value)}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {closingFieldGroups.map((group) => (
        <View key={group.key || group.title} style={styles.additionalSection}>
          <Text style={styles.additionalSectionTitle}>{group.title}</Text>
          {group.description ? (
            <Text style={styles.additionalSectionSubtitle}>{group.description}</Text>
          ) : null}
          {Array.isArray(group.fields) && group.fields.length
            ? group.fields.map(renderAdditionalField)
            : null}
        </View>
      ))}

      <Text style={[styles.label, { marginTop: 16 }]}>
        Hodômetro final (km)
      </Text>
      <TextInput
        style={styles.input}
        keyboardType="numeric"
        value={endOdo}
        onChangeText={setEndOdo}
        placeholder="Ex.: 12890"
        placeholderTextColor="#94A3B8"
      />

      {kmCalc != null && (
        <Text style={{ marginTop: 8, fontWeight: "600" }}>
          Km percorridos: {kmCalc}
        </Text>
      )}

      <View style={{ marginTop: 16 }}>
        <Text style={styles.label}>Foto do hodômetro (obrigatória!)</Text>
        {photoUri ? (
          <Image source={{ uri: photoUri }} style={styles.photo} />
        ) : (
          <Text style={{ color: "#94A3B8" }}>Nenhuma foto anexada</Text>
        )}
        <TouchableOpacity
          style={[styles.btn, { marginTop: 8 }]}
          onPress={pickOdometerPhoto}
        >
          <Text style={styles.btnText}>
            {photoUri ? "Alterar foto" : "Anexar foto do hodômetro"}
          </Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[styles.btn, { marginTop: 16 }, closing && { opacity: 0.6 }]}
        onPress={doClose}
        disabled={closing}
      >
        <Text style={styles.btnText}>
          {closing ? "Encerrando..." : "Encerrar RDA"}
        </Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#0F172A",
  },
  container: { padding: 16, backgroundColor: "#0F172A" },
  title: { fontSize: 20, fontWeight: "700", color: "#E2E8F0" },
  sub: { color: "#94A3B8", marginTop: 6 },
  label: { marginTop: 12, marginBottom: 6, fontWeight: "600", color: "#E2E8F0" },
  input: {
    height: 50,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: "#E2E8F0",
    color: "#0F172A",
  },
  additionalSection: {
    marginTop: 20,
    padding: 16,
    backgroundColor: "#E2E8F0",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  additionalSectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0F172A",
  },
  additionalSectionSubtitle: {
    marginTop: 6,
    fontSize: 13,
    color: "#94A3B8",
    lineHeight: 18,
  },
  additionalField: {
    marginTop: 12,
  },
  additionalLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
    marginBottom: 6,
  },
  additionalError: {
    color: "#DC2626",
    fontSize: 12,
    marginTop: 4,
  },
  additionalChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  additionalChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#94A3B8",
    backgroundColor: "#E2E8F0",
  },
  additionalChipSelected: {
    backgroundColor: "#2563EB",
    borderColor: "#2563EB",
  },
  additionalChipText: {
    color: "#2563EB",
    fontWeight: "600",
  },
  additionalChipTextSelected: {
    color: "#FFF",
  },
  additionalBooleanRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  additionalMultilineInput: {
    height: 100,
    textAlignVertical: "top",
  },
  openingSummary: {
    marginTop: 20,
    padding: 16,
    backgroundColor: "#E2E8F0",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  openingSummaryTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0F172A",
  },
  openingSummarySubtitle: {
    marginTop: 6,
    fontSize: 13,
    color: "#94A3B8",
    lineHeight: 18,
  },
  openingGroup: {
    marginTop: 14,
  },
  openingGroupTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0F172A",
    marginBottom: 8,
  },
  openingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 16,
    marginTop: 6,
  },
  openingRowLabel: {
    flex: 1,
    color: "#94A3B8",
    fontSize: 13,
    fontWeight: "600",
  },
  openingRowValue: {
    flex: 1,
    color: "#0F172A",
    fontSize: 13,
    textAlign: "right",
  },
  btn: {
    backgroundColor: "#2563EB",
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnText: { color: "#fff", fontWeight: "700" },
  requireEntityText: {
    color: "#2563EB",
    fontSize: 16,
    textAlign: "center",
    paddingHorizontal: 24,
  },
  photo: {
    width: "100%",
    height: 180,
    borderRadius: 10,
    marginTop: 8,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
});
