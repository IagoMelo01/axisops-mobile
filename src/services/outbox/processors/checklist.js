import api from "../../../api/api";
import { stableUuidFromValue } from "../../../utils/syncIdentifiers";
import sessionStore from "../../offlineChecklists/sessionStore";
import {
  appendFormDataPayload,
  appendAttachment,
  expandNestedFormPayload,
} from "./helpers";

const OPERATION_CREATE = "create-checklist";
const OPERATION_ANSWERS = "answers";
const SYNC_PUSH_CHECKLIST_ENDPOINT = "/sync/push/checklists";
const CHECKLIST_ONLY_MODE = "CHECKLIST_ONLY";

const log = (...args) => console.log("[ChecklistOutbox]", ...args);

const logFlowStep = (step, details = {}) => {
  log(`Flow: ${step}`, details);
};

const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const normalizeMileage = (value) => {
  if (value == null) return null;
  const numeric = parseInt(String(value).replace(/\D/g, ""), 10);
  return Number.isFinite(numeric) ? numeric : null;
};

const findAnswerAttachment = (attachments = [], questionId) => {
  return attachments.find((attachment) => {
    if (!attachment) return false;
    if (attachment.questionId == null) return false;
    return String(attachment.questionId) === String(questionId);
  });
};

const parseMaybeJson = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  if (typeof value !== "string") return null;

  try {
    return JSON.parse(value);
  } catch {
    return { raw: value };
  }
};

const asParsedArray = (value) => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map(parseMaybeJson).filter(Boolean);
};

const extractSyncResults = (data, key) => {
  if (!data || typeof data !== "object") return [];
  if (Array.isArray(data?.results?.[key])) {
    return asParsedArray(data.results[key]);
  }
  if (Array.isArray(data?.[key])) {
    return asParsedArray(data[key]);
  }
  if (Array.isArray(data?.data?.results?.[key])) {
    return asParsedArray(data.data.results[key]);
  }
  if (Array.isArray(data?.data?.[key])) {
    return asParsedArray(data.data[key]);
  }
  if (Array.isArray(data?.data)) {
    return asParsedArray(data.data);
  }

  const singularKey =
    key === "checklist_answers" ? "checklist_answer" : key.replace(/s$/, "");
  const candidates = [
    data?.[singularKey],
    data?.data?.[singularKey],
    data?.answer,
    data?.data?.answer,
    data?.record,
    data?.data?.record,
    data?.item,
    data?.data?.item,
    data?.data,
    data,
  ];

  return candidates.filter((item) => isPlainObject(item));
};

const responseShape = (data) => {
  if (!data || typeof data !== "object") {
    return { type: typeof data };
  }

  return {
    keys: Object.keys(data),
    dataKeys: isPlainObject(data.data) ? Object.keys(data.data) : [],
    resultKeys: isPlainObject(data.results) ? Object.keys(data.results) : [],
    hasErrors: Boolean(data.errors),
  };
};

const extractSyncErrors = (data) => {
  if (!data || typeof data !== "object") return [];
  if (Array.isArray(data.errors)) {
    return asParsedArray(data.errors);
  }
  if (Array.isArray(data?.data?.errors)) {
    return asParsedArray(data.data.errors);
  }
  if (isPlainObject(data.errors)) {
    return Object.entries(data.errors).map(([field, messages]) => ({
      field,
      message: Array.isArray(messages) ? messages.join(" ") : String(messages),
      details: messages,
    }));
  }
  if (isPlainObject(data?.data?.errors)) {
    return Object.entries(data.data.errors).map(([field, messages]) => ({
      field,
      message: Array.isArray(messages) ? messages.join(" ") : String(messages),
      details: messages,
    }));
  }
  return [];
};

const getClientUuidValue = (item) =>
  item?.client_uuid ?? item?.clientUuid ?? item?.uuid ?? null;

const findSyncItemByClientUuid = (items = [], clientUuid) => {
  if (!clientUuid) return null;
  const normalized = String(clientUuid);
  return (
    items.find((item) => {
      const candidate = getClientUuidValue(item);
      return candidate != null && String(candidate) === normalized;
    }) || null
  );
};

const extractSyncMessage = (item, fallback = "Falha ao sincronizar item.") =>
  item?.message ||
  item?.error ||
  item?.detail ||
  item?.details ||
  item?.raw ||
  fallback;

const isValidationSyncError = (item) => {
  const status = Number(item?.status ?? item?.status_code ?? item?.code);
  if (status === 422) {
    return true;
  }

  const type = String(item?.type || item?.error_type || "")
    .trim()
    .toLowerCase();
  if (
    type.includes("validation") ||
    type.includes("rule") ||
    type.includes("invalid")
  ) {
    return true;
  }

  const message = extractSyncMessage(item, "").toLowerCase();
  return message.includes("valida") || message.includes("invalid");
};

const extractServerId = (item) =>
  item?.id ??
  item?.server_id ??
  item?.serverId ??
  item?.checklist_id ??
  item?.checklistId ??
  item?.answer_id ??
  item?.answerId ??
  null;

const resolveChecklistClientUuid = (entry, localSessionId = null) =>
  entry?.meta?.clientChecklistUuid ||
  entry?.meta?.clientChecklistId ||
  entry?.payload?.uuid ||
  entry?.payload?.client_uuid ||
  entry?.payload?.clientChecklistId ||
  localSessionId ||
  null;

const resolveChecklistSyncUuid = (entry, localSessionId = null) =>
  stableUuidFromValue(
    resolveChecklistClientUuid(entry, localSessionId) ||
      entry?.id ||
      localSessionId
  );

const buildAnswerClientUuid = (checklistClientUuid, answer = {}, index = 0) => {
  const prefix = checklistClientUuid || "checklist";
  const questionId =
    answer?.questionId ?? answer?.question_id ?? answer?.id ?? `idx-${index}`;
  return stableUuidFromValue(`${prefix}:answer:${questionId}`);
};

const deriveNonOkChecklistStatus = (answers = []) => {
  if (!Array.isArray(answers) || !answers.length) {
    return null;
  }

  const values = answers.map((answer) =>
    String(answer?.answer ?? answer?.value ?? "").trim().toUpperCase()
  );

  if (values.includes("NOT_OK")) {
    return "NOT_OK";
  }

  if (values.includes("DAMAGED")) {
    return "DAMAGED";
  }

  return null;
};

const isChecklistOnlyMode = (mode) =>
  String(mode || "").toUpperCase() === CHECKLIST_ONLY_MODE;

const shouldUseSyncPushForCreate = (entry) => {
  if (!isChecklistOnlyMode(entry?.meta?.mode)) {
    return false;
  }

  const attachments = Array.isArray(entry?.attachments) ? entry.attachments : [];
  return attachments.length === 0;
};

const shouldFallbackToLegacySyncPush = (error) => {
  const status = error?.response?.status;
  if (status === 404 || status === 405 || status === 501) {
    return true;
  }

  const message = String(error?.message || "").toLowerCase();
  return (
    message.includes("offline sync") ||
    message.includes("sync/push") ||
    message.includes("not found")
  );
};

const shouldFallbackToLegacyAnswers = shouldFallbackToLegacySyncPush;
const shouldFallbackToLegacyCreate = shouldFallbackToLegacySyncPush;

const getLocalSessionIdFromEntry = (entry) =>
  entry?.meta?.localSessionId ||
  entry?.meta?.clientChecklistId ||
  entry?.payload?.clientChecklistId ||
  null;

const getEntryOperationHint = (entry) =>
  entry?.meta?.force ||
  entry?.meta?.operation ||
  (Array.isArray(entry?.payload?.answers) ? OPERATION_ANSWERS : null);

const hasExplicitLocalSessionReference = (entry) =>
  Boolean(
    entry?.meta?.localSessionId ||
      entry?.meta?.clientChecklistId ||
      entry?.payload?.clientChecklistId ||
      entry?.meta?.queueEntryId
  );

const isSessionAlreadySynced = (session, checklistId = null) => {
  if (!session?.serverChecklistId) return false;
  if (session.status !== "synced") return false;
  if (checklistId == null) return true;
  return String(session.serverChecklistId) === String(checklistId);
};

const getAnswerQuestionId = (answer) => answer?.questionId ?? answer?.question_id;

const getAnswerSyncStatus = (answer) =>
  String(answer?.syncStatus ?? answer?.sync_status ?? "").trim().toLowerCase();

const filterAnswersPendingInSession = async (localSessionId, answers = []) => {
  if (!localSessionId || !Array.isArray(answers) || !answers.length) {
    return answers;
  }

  if (typeof sessionStore.listPendingResponses !== "function") {
    return answers;
  }

  const session =
    typeof sessionStore.getSession === "function"
      ? await sessionStore.getSession(localSessionId)
      : null;
  if (typeof sessionStore.getSession === "function" && !session?.id) {
    return answers;
  }

  const pendingResponses = await sessionStore.listPendingResponses(localSessionId);
  if (!Array.isArray(pendingResponses)) {
    return answers;
  }

  const persistedResponses = Object.values(session?.responses || {});

  const pendingQuestionIds = new Set(
    pendingResponses
      .map(getAnswerQuestionId)
      .filter((questionId) => questionId !== undefined && questionId !== null)
      .map((questionId) => String(questionId))
  );

  const persistedByQuestionId = new Map();
  persistedResponses.forEach((response) => {
    const questionId = getAnswerQuestionId(response);
    if (questionId === undefined || questionId === null) return;
    persistedByQuestionId.set(String(questionId), response);
  });

  const payloadOnlyAnswers = [];
  const filteredAnswers = answers.filter((answer) => {
    const questionId = getAnswerQuestionId(answer);
    if (questionId === undefined || questionId === null) {
      return false;
    }

    const normalizedQuestionId = String(questionId);
    const persisted = persistedByQuestionId.get(normalizedQuestionId);
    if (!persisted) {
      payloadOnlyAnswers.push(answer);
      return true;
    }

    if (getAnswerSyncStatus(persisted) === "synced") {
      return false;
    }

    return true;
  });

  if (
    payloadOnlyAnswers.length &&
    typeof sessionStore.saveResponse === "function"
  ) {
    logFlowStep("answers-payload-only-persist", {
      localSessionId,
      payloadAnswers: answers.length,
      persistedResponses: persistedResponses.length,
      payloadOnlyQuestionIds: payloadOnlyAnswers
        .map(getAnswerQuestionId)
        .filter((questionId) => questionId !== undefined && questionId !== null),
    });

    for (const answer of payloadOnlyAnswers) {
      // eslint-disable-next-line no-await-in-loop
      await sessionStore.saveResponse(localSessionId, {
        questionId: getAnswerQuestionId(answer),
        answer: answer.answer,
        note: answer.note || "",
        text: answer.text || "",
        photo: answer.photo || null,
      });
    }
  }

  logFlowStep("answers-filtered-by-session", {
    localSessionId,
    payloadAnswers: answers.length,
    persistedResponses: persistedResponses.length,
    pendingResponses: pendingResponses.length,
    selectedAnswers: filteredAnswers.length,
    skippedSyncedAnswers: answers.length - filteredAnswers.length,
  });

  return filteredAnswers;
};

const resolveSessionForEntry = async (entry) => {
  const sessionId =
    entry?.meta?.localSessionId ||
    entry?.meta?.clientChecklistId ||
    entry?.payload?.clientChecklistId ||
    entry?.meta?.queueEntryId ||
    null;

  if (sessionId) {
    const session = await sessionStore.getSession(sessionId);
    if (session?.id) {
      log("Hydrated checklist entry from local session", {
        entryId: entry?.id,
        sessionId,
        vehicleId: session.vehicleId,
        entityId: session.entityId,
        templateId: session.templateId,
      });
      return session;
    }
  }

  const fallbackSession = entry?.id
    ? await sessionStore.findSessionByQueueEntryId(entry.id)
    : null;

  if (fallbackSession?.id) {
    log("Hydrated checklist entry using queue entry mapping", {
      entryId: entry?.id,
      sessionId: fallbackSession.id,
      vehicleId: fallbackSession.vehicleId,
      entityId: fallbackSession.entityId,
      templateId: fallbackSession.templateId,
    });
  }

  if (fallbackSession) {
    return fallbackSession;
  }

  // Tentativa extra: localizar sessÇðo pelo checklist do servidor
  const checklistId =
    entry?.payload?.checklistId || entry?.meta?.checklistId || null;
  if (checklistId) {
    if (
      getEntryOperationHint(entry) === OPERATION_ANSWERS &&
      !hasExplicitLocalSessionReference(entry)
    ) {
      log("Skipping local session hydration for direct checklist answers", {
        entryId: entry?.id,
        checklistId,
      });
      return null;
    }

    const sessions = await sessionStore.listSessions();
    const byChecklist = sessions.find(
      (s) => s?.serverChecklistId && String(s.serverChecklistId) === String(checklistId)
    );
    if (byChecklist?.id) {
      log("Hydrated checklist entry using server checklist id", {
        entryId: entry?.id,
        sessionId: byChecklist.id,
        checklistId,
        vehicleId: byChecklist.vehicleId,
        entityId: byChecklist.entityId,
        templateId: byChecklist.templateId,
      });
      return byChecklist;
    }
  }

  return null;
};

const hydrateEntryFromSession = (entry, session) => {
  if (!session) return entry;

  const hydratedMeta = { ...(entry?.meta || {}) };
  const hydratedPayload = { ...(entry?.payload || {}) };
  const hydratedAttachments = Array.isArray(entry?.attachments)
    ? [...entry.attachments]
    : [];

  const sessionMileage =
    session.mileage ?? session.closingMileage ?? session?.routeSnapshot?.mileage_end ?? null;

  hydratedMeta.localSessionId = hydratedMeta.localSessionId || session.id;
  hydratedMeta.clientChecklistId =
    hydratedMeta.clientChecklistId || session.id || hydratedPayload.clientChecklistId;
  hydratedMeta.clientChecklistUuid =
    hydratedMeta.clientChecklistUuid ||
    hydratedPayload.client_uuid ||
    hydratedMeta.clientChecklistId ||
    session.id;
  hydratedMeta.vehicleId =
    hydratedMeta.vehicleId || hydratedPayload.vehicle_id || session.vehicleId || null;
  hydratedMeta.entityId = hydratedMeta.entityId || session.entityId || null;
  hydratedMeta.includeEntity = Boolean(
    hydratedMeta.includeEntity || hydratedMeta.entityId != null
  );
  if (session?.serverChecklistId && !hydratedMeta.checklistId) {
    hydratedMeta.checklistId = session.serverChecklistId;
  }
  hydratedMeta.vehicleMileage =
    hydratedMeta.vehicleMileage ||
    hydratedPayload.vehicle_mileage ||
    sessionMileage ||
    null;
  hydratedMeta.mode = hydratedMeta.mode || session.mode || null;
  hydratedMeta.templateId =
    hydratedMeta.templateId || hydratedPayload.checklist_template_id || session.templateId || null;

  hydratedPayload.vehicle_id = hydratedPayload.vehicle_id || session.vehicleId || null;
  hydratedPayload.vehicle_mileage =
    hydratedPayload.vehicle_mileage ||
    hydratedMeta.vehicleMileage ||
    sessionMileage ||
    null;
  if (session?.serverChecklistId && !hydratedPayload.checklistId) {
    hydratedPayload.checklistId = session.serverChecklistId;
  }
  hydratedPayload.checklist_template_id =
    hydratedPayload.checklist_template_id || session.templateId || null;
  hydratedPayload.client_uuid =
    hydratedPayload.client_uuid || hydratedMeta.clientChecklistUuid || null;
  hydratedPayload.status = hydratedPayload.status || session.status || null;
  if (!hydratedPayload.date) {
    const sessionDate = session.createdAt ? new Date(session.createdAt) : new Date();
    hydratedPayload.date = sessionDate.toISOString().slice(0, 10);
  }

  if (!hydratedAttachments.length && session.odometerPhoto) {
    hydratedAttachments.push({
      field: "photo_odometer",
      uri: session.odometerPhoto,
      name: "odometer.jpg",
      mimeType: "image/jpeg",
    });
  }

  return {
    ...entry,
    payload: hydratedPayload,
    meta: hydratedMeta,
    attachments: hydratedAttachments,
  };
};

const resolveChecklistId = async (entry) => {
  const directId = entry?.payload?.checklistId || entry?.meta?.checklistId;
  if (directId) {
    log("Using direct checklist id from payload/meta", {
      checklistId: directId,
      entryId: entry?.id,
    });
    return directId;
  }

  const localSessionId =
    entry?.meta?.localSessionId ||
    entry?.meta?.clientChecklistId ||
    entry?.payload?.clientChecklistId ||
    null;
  if (!localSessionId) {
    log("No direct id or local session found for checklist", {
      entryId: entry?.id,
      meta: entry?.meta,
    });
    return null;
  }

  const session = await sessionStore.getSession(localSessionId);
  log("Resolved checklist id from local session", {
    entryId: entry?.id,
    localSessionId,
    serverChecklistId: session?.serverChecklistId,
  });
  return session?.serverChecklistId ?? null;
};

const updateChecklistStatusFromAnswers = async ({
  entry,
  checklistId,
  answers,
  entityId,
  includeEntity,
}) => {
  const status = deriveNonOkChecklistStatus(answers);
  if (!status) {
    logFlowStep("skip-checklist-status-update-ok", {
      entryId: entry?.id,
      checklistId,
      answers: Array.isArray(answers) ? answers.length : 0,
    });
    return null;
  }

  const payload = { status };
  if (includeEntity && entityId != null) {
    payload.entity_id = entityId;
  }

  logFlowStep("checklist-status-update-request", {
    entryId: entry?.id,
    endpoint: `/checklists/${checklistId}`,
    checklistId,
    status,
    includeEntity,
  });

  const response = await api.put(`/checklists/${checklistId}`, payload, {
    debugTraceId: entry?.meta?.traceId || null,
  });

  logFlowStep("checklist-status-update-response", {
    entryId: entry?.id,
    endpoint: `/checklists/${checklistId}`,
    checklistId,
    status,
    responseStatus: response?.status || null,
    responseShape: responseShape(response?.data || {}),
  });

  return status;
};

const processCreateChecklistWithSyncPush = async ({
  entry,
  payload,
  meta,
  localSessionId,
  entityId,
  includeEntity,
}) => {
  const checklistClientUuid = resolveChecklistSyncUuid(entry, localSessionId);
  const checklistItem = {
    client_uuid: checklistClientUuid,
    vehicle_id: Number(payload.vehicle_id),
    checklist_template_id: Number(payload.checklist_template_id),
    date: payload.date,
    status: payload.status || "OK",
    vehicle_mileage: Number(payload.vehicle_mileage),
    observations: payload.observations || null,
    ...(includeEntity && entityId != null ? { entity_id: Number(entityId) } : {}),
  };

  logFlowStep("sync-push-create-checklist", {
    entryId: entry?.id,
    clientUuid: checklistItem.client_uuid,
    vehicleId: checklistItem.vehicle_id,
    templateId: checklistItem.checklist_template_id,
  });

  const syncResponse = await api.post(
    SYNC_PUSH_CHECKLIST_ENDPOINT,
    checklistItem,
    { debugTraceId: meta?.traceId || null }
  );

  const responseData = syncResponse?.data || {};
  const resultItems = extractSyncResults(responseData, "checklists");
  const errorItems = extractSyncErrors(responseData);
  const genericError =
    errorItems.find((item) => !getClientUuidValue(item)) || null;
  const matchedError = findSyncItemByClientUuid(
    errorItems,
    checklistItem.client_uuid
  );
  if (genericError) {
    const message = extractSyncMessage(
      genericError,
      "Falha ao criar checklist via /sync/push."
    );
    const syncError = new Error(message);
    syncError.isValidationError = isValidationSyncError(genericError);
    throw syncError;
  }
  if (matchedError) {
    const message = extractSyncMessage(
      matchedError,
      "Falha ao criar checklist via /sync/push."
    );
    const syncError = new Error(message);
    syncError.isValidationError = isValidationSyncError(matchedError);
    throw syncError;
  }

  const matchedResult =
    findSyncItemByClientUuid(resultItems, checklistItem.client_uuid) ||
    resultItems[0] ||
    null;
  const checklistId = extractServerId(matchedResult);
  if (checklistId == null) {
    throw new Error("API nao retornou o ID do checklist no /sync/push.");
  }

  return { checklistId };
};

const processCreateChecklist = async (entry) => {
  const payload = { ...(entry?.payload || {}) };
  const meta = entry?.meta || {};
  const attachments = Array.isArray(entry?.attachments)
    ? entry.attachments
    : [];
  const localSessionId = getLocalSessionIdFromEntry(entry);

  if (localSessionId) {
    const existingSession = await sessionStore.getSession(localSessionId);
    if (existingSession?.serverChecklistId != null) {
      logFlowStep("skip-create-already-synced", {
        entryId: entry?.id,
        localSessionId,
        checklistId: existingSession.serverChecklistId,
      });
      return { checklistId: existingSession.serverChecklistId };
    }
  }

  const rdaPayload = meta.openRda?.payload || {};

  let vehicleId =
    payload.vehicle_id ??
    meta.vehicleId ??
    rdaPayload.vehicle_id ??
    null;

  const entityId = meta.entityId ?? payload.entity_id ?? null;
  const includeEntity = meta.includeEntity || Boolean(entityId);
  const checklistClientUuid = resolveChecklistSyncUuid(entry, localSessionId);

  let templateId =
    payload.checklist_template_id ??
    meta.templateId ??
    meta.checklistTemplateId ??
    rdaPayload.checklist_template_id ??
    null;

  const status = payload.status || null;

  const date = payload.date || null;

  let vehicleMileage =
    payload.vehicle_mileage ??
    meta.vehicleMileage ??
    rdaPayload.mileage_start ??
    rdaPayload.mileage_end ??
    null;

  // if (!status) {
  //   status = "OK";
  // }
  // if (!date) {
  //   date = new Date().toISOString().slice(0, 10);
  // }

  if (
    !vehicleId &&
    !templateId &&
    !meta.localSessionId &&
    !meta.clientChecklistId &&
    !payload.clientChecklistId
  ) {
    logFlowStep("discard-invalid-entry", {
      entryId: entry?.id,
      reason: "No vehicle, template or session info",
      meta,
      payload,
    });

    // Não lança erro: só ignora esse item da fila
    return null;
  }

  logFlowStep("validate-create", {
    entryId: entry?.id,
    hasSession: Boolean(meta.localSessionId),
    vehicleId,
    templateId,
    status,
    date,
    vehicleMileage,
    attachments: attachments.length,
  });
  
  if (!vehicleId || !templateId /*|| !status || !date*/) {
    throw new Error(
      "Dados obrigatórios ausentes para criar o checklist (veículo, template, status ou data)."
    );
  }
  
  payload.vehicle_id = vehicleId;
  payload.checklist_template_id = templateId;
  payload.uuid = checklistClientUuid || payload.uuid || undefined;
  payload.client_uuid = checklistClientUuid || payload.client_uuid || undefined;
  // payload.status = status;
  payload.date = date;
  payload.vehicle_mileage = vehicleMileage;
  let checklistId = null;
  if (shouldUseSyncPushForCreate(entry)) {
    try {
      const syncResult = await processCreateChecklistWithSyncPush({
        entry,
        payload,
        meta,
        localSessionId,
        entityId,
        includeEntity,
      });
      checklistId = syncResult?.checklistId ?? null;
      log("Checklist created on API using /sync/push", {
        entryId: entry?.id,
        checklistId,
        routeMode: meta.mode,
      });
    } catch (error) {
      if (!shouldFallbackToLegacyCreate(error)) {
        if (localSessionId) {
          if (
            error?.isValidationError &&
            typeof sessionStore.markSessionNeedsReview === "function"
          ) {
            await sessionStore.markSessionNeedsReview(localSessionId, error);
          } else if (typeof sessionStore.markChecklistCreationError === "function") {
            await sessionStore.markChecklistCreationError(localSessionId, error);
          }
        }
        throw error;
      }

      logFlowStep("sync-push-fallback-legacy-create", {
        entryId: entry?.id,
        message: error?.message,
        status: error?.response?.status,
      });
    }
  }

  if (checklistId == null) {
    const form = new FormData();
    appendFormDataPayload(form, payload);

    log("Creating checklist on API", {
      entryId: entry?.id,
      attachments: attachments.length,
      includeEntity,
      hasLocalSession: Boolean(meta.localSessionId),
      vehicleId,
      routeMode: meta.mode,
      payloadKeys: Object.keys(payload || {}),
    });

    if (includeEntity && entityId != null) {
      form.append("entity_id", String(entityId));
    }

    for (const attachment of attachments) {
      // eslint-disable-next-line no-await-in-loop
      await appendAttachment(form, attachment);
    }

    const checklistResponse = await api.post("/checklists", form, {
      headers: { "Content-Type": "multipart/form-data" },
      debugTraceId: meta?.traceId || null,
    });

    checklistId = checklistResponse?.data?.id ?? null;
  }

  logFlowStep("created-checklist", {
    entryId: entry?.id,
    checklistId,
    vehicleId,
    templateId,
  });
  log("Checklist created on API", {
    entryId: entry?.id,
    checklistId,
    routeMode: meta.mode,
  });
  const mileage = normalizeMileage(
    payload.vehicle_mileage ?? meta.vehicleMileage ?? null
  );

  if (meta.vehicleId && mileage != null) {
    log("Updating vehicle mileage after checklist creation", {
      entryId: entry?.id,
      vehicleId: meta.vehicleId,
      mileage,
    });
    const vehiclePayload = { mileage };
    if (includeEntity && entityId != null) {
      vehiclePayload.entity_id = entityId;
    }
    await api.put(`/vehicles/${meta.vehicleId}`, vehiclePayload, {
      debugTraceId: meta?.traceId || null,
    });
  }

  let routeId = null;

  if (meta.mode === "RDA_OPEN" && meta.openRda) {
    const routePayload = { ...(meta.openRda.payload || {}) };
    const routeUuid =
      routePayload.uuid ||
      routePayload.client_uuid ||
      stableUuidFromValue(`${localSessionId || entry?.id || checklistClientUuid}:rda-open`);
    routePayload.uuid = routeUuid;
    routePayload.client_uuid = routePayload.client_uuid || routeUuid;
    delete routePayload.contract_id;

    if (includeEntity && entityId != null) {
      routePayload.entity_id = entityId;
    }

    if (!routePayload.vehicle_id && meta.vehicleId) {
      routePayload.vehicle_id = meta.vehicleId;
    }

    if (mileage != null && routePayload.mileage_start == null) {
      routePayload.mileage_start = mileage;
    }

    const routeForm = new FormData();
    appendFormDataPayload(
      routeForm,
      expandNestedFormPayload(routePayload, ["opening_additional_data"])
    );
    const routeResponse = await api.post("/routes", routeForm, {
      headers: { "Content-Type": "multipart/form-data" },
      debugTraceId: meta?.traceId || null,
    });
    routeId = routeResponse?.data?.id ?? null;
    log("Route opened after checklist", {
      entryId: entry?.id,
      routeId,
    });
  }

  if (localSessionId) {
    if (typeof sessionStore.markChecklistCreationSynced === "function") {
      await sessionStore.markChecklistCreationSynced(localSessionId, {
        checklistId,
        routeId,
      });
    } else {
      await sessionStore.resolveSession(localSessionId, {
        checklistId,
        routeId,
        status: "created",
      });
    }
    log("Resolved local session after checklist creation", {
      entryId: entry?.id,
      localSessionId,
      checklistId,
      routeId,
    });
  }

  return { checklistId };
};

const processChecklistAnswers = async (entry) => {
  const attachments = Array.isArray(entry?.attachments)
    ? entry.attachments
    : [];
  const payload = entry?.payload || {};
  const meta = entry?.meta || {};
  const answers = Array.isArray(payload.answers) ? payload.answers : [];
  const localSessionId = getLocalSessionIdFromEntry(entry);

  if (!answers.length) {
    logFlowStep("skip-answers-empty-payload", {
      entryId: entry?.id,
      traceId: meta?.traceId || null,
      payloadKeys: Object.keys(payload || {}),
    });
    return null;
  }

  const resolvedChecklistId = await resolveChecklistId(entry);
  if (!resolvedChecklistId) {
    const awaitingSession = localSessionId;
    if (awaitingSession) {
      logFlowStep("await-checklist-id", {
        entryId: entry?.id,
        localSessionId: awaitingSession,
        answers: answers.length,
      });
      log("Checklist answers waiting for checklist creation", {
        entryId: entry?.id,
        localSessionId: awaitingSession,
      });
      return {
        status: "pending",
        message:
          "Aguardando criação do checklist para enviar as respostas.",
      };
    }

    log("Checklist answers failed: no checklist id available", {
      entryId: entry?.id,
      meta,
    });
    throw new Error(
      "Checklist ainda não disponível para envio das respostas."
    );
  }

  if (localSessionId) {
    const localSession = await sessionStore.getSession(localSessionId);
    if (isSessionAlreadySynced(localSession, resolvedChecklistId)) {
      logFlowStep("skip-answers-already-synced", {
        entryId: entry?.id,
        localSessionId,
        checklistId: resolvedChecklistId,
      });
      return { checklistId: resolvedChecklistId };
    }
  }

  const pendingAnswers = await filterAnswersPendingInSession(localSessionId, answers);

  const entityId = meta.entityId ?? payload.entity_id ?? null;
  const includeEntity = entityId != null;

  if (!pendingAnswers.length) {
    await updateChecklistStatusFromAnswers({
      entry,
      checklistId: resolvedChecklistId,
      answers,
      entityId,
      includeEntity,
    });

    if (localSessionId && typeof sessionStore.markSessionSynced === "function") {
      await sessionStore.markSessionSynced(localSessionId, {
        checklistId: resolvedChecklistId,
      });
    }
    logFlowStep("skip-answers-no-pending-responses", {
      entryId: entry?.id,
      localSessionId,
      checklistId: resolvedChecklistId,
    });
    return { checklistId: resolvedChecklistId };
  }

  log("Checklist answers resolved id", {
    entryId: entry?.id,
    checklistId: resolvedChecklistId,
    includeEntity,
    answers: pendingAnswers.length,
  });

  logFlowStep("send-answers", {
    entryId: entry?.id,
    checklistId: resolvedChecklistId,
    pendingAnswers: pendingAnswers.length,
  });

  logFlowStep("answers-transport", {
    entryId: entry?.id,
    checklistId: resolvedChecklistId,
    mode: meta.mode,
    attachments: attachments.length,
    endpoint: "/answers",
    questionIds: pendingAnswers.map((answer) => answer?.questionId),
  });

  for (const answer of pendingAnswers) {
    if (localSessionId && typeof sessionStore.markAnswerSyncing === "function") {
      // eslint-disable-next-line no-await-in-loop
      await sessionStore.markAnswerSyncing(localSessionId, answer.questionId);
    }

    const form = new FormData();
    const answerClientUuid = buildAnswerClientUuid(
      resolveChecklistClientUuid(entry, localSessionId),
      answer
    );
    form.append("uuid", answerClientUuid);
    form.append("client_uuid", answerClientUuid);
    form.append("checklist_id", String(resolvedChecklistId));
    form.append("question_id", String(answer.questionId));
    const value = answer.answer === "N/A" ? "NA" : answer.answer;
    form.append("answer", value ?? "");
    form.append("comment", answer.note ?? "");

    if (includeEntity) {
      form.append("entity_id", String(entityId));
    }

    const attachment = findAnswerAttachment(attachments, answer.questionId);
    if (attachment) {
      // eslint-disable-next-line no-await-in-loop
      await appendAttachment(form, {
        ...attachment,
        field: "photo",
      });
    }

    try {
      logFlowStep("answer-request", {
        entryId: entry?.id,
        endpoint: "/answers",
        checklistId: resolvedChecklistId,
        questionId: answer.questionId,
        answer: value ?? "",
        includeEntity,
        hasAttachment: Boolean(attachment),
        clientUuid: answerClientUuid,
      });
      // eslint-disable-next-line no-await-in-loop
      const answerResponse = await api.post("/answers", form, {
        headers: { "Content-Type": "multipart/form-data" },
        debugTraceId: meta?.traceId || null,
      });
      logFlowStep("answer-response", {
        entryId: entry?.id,
        endpoint: "/answers",
        checklistId: resolvedChecklistId,
        questionId: answer.questionId,
        status: answerResponse?.status,
        responseShape: responseShape(answerResponse?.data || {}),
        serverAnswerId: extractServerId(answerResponse?.data || {}),
      });
    } catch (error) {
      logFlowStep("answer-error", {
        entryId: entry?.id,
        endpoint: "/answers",
        checklistId: resolvedChecklistId,
        questionId: answer.questionId,
        status: error?.response?.status,
        response: error?.response?.data,
        message: error?.message,
      });
      if (localSessionId && typeof sessionStore.markAnswerError === "function") {
        // eslint-disable-next-line no-await-in-loop
        await sessionStore.markAnswerError(localSessionId, answer.questionId, error);
      }
      throw error;
    }

    if (localSessionId && typeof sessionStore.markAnswerSynced === "function") {
      // eslint-disable-next-line no-await-in-loop
      await sessionStore.markAnswerSynced(localSessionId, answer.questionId);
    }

    log("Sent checklist answer", {
      entryId: entry?.id,
      checklistId: resolvedChecklistId,
      questionId: answer.questionId,
      hasAttachment: Boolean(attachment),
    });
  }

  await updateChecklistStatusFromAnswers({
    entry,
    checklistId: resolvedChecklistId,
    answers,
    entityId,
    includeEntity,
  });

  if (localSessionId) {
    if (typeof sessionStore.markSessionSynced === "function") {
      await sessionStore.markSessionSynced(localSessionId, {
        checklistId: resolvedChecklistId,
      });
    } else {
      await sessionStore.resolveSession(localSessionId, {
        checklistId: resolvedChecklistId,
        status: "synced",
      });
    }
    log("Marked local session as synced after answer upload", {
      entryId: entry?.id,
      localSessionId,
      checklistId: resolvedChecklistId,
    });
  }

  return { checklistId: resolvedChecklistId };
};

export default async function processChecklistSubmission(entry) {
  const debugPayloadKeys = Object.keys(entry?.payload || {});
  const debugMetaKeys = Object.keys(entry?.meta || {});
  const debugAnswersLen = Array.isArray(entry?.payload?.answers)
    ? entry.payload.answers.length
    : 0;
  logFlowStep("incoming-entry", {
    entryId: entry?.id || "(missing-id)",
    payloadKeys: debugPayloadKeys,
    metaKeys: debugMetaKeys,
    answers: debugAnswersLen,
  });

  const session = await resolveSessionForEntry(entry);
  const hydratedEntry = hydrateEntryFromSession(entry, session);

  const entryId =
    hydratedEntry?.id ||
    hydratedEntry?.meta?.queueEntryId ||
    hydratedEntry?.meta?.localSessionId ||
    hydratedEntry?.meta?.clientChecklistId ||
    "(missing-id)";
  const hasAnswers = Array.isArray(hydratedEntry?.payload?.answers);
  const operation = getEntryOperationHint(hydratedEntry) || OPERATION_CREATE;

  logFlowStep("prepare", {
    entryId,
    hasSession: Boolean(session?.id),
    hydratedFromSession: Boolean(session?.id),
    payloadKeys: Object.keys(hydratedEntry?.payload || {}),
    metaKeys: Object.keys(hydratedEntry?.meta || {}),
  });

  log("Processing checklist entry", {
    entryId,
    operation,
    hasLocalSession:
      Boolean(hydratedEntry?.meta?.localSessionId) ||
      Boolean(hydratedEntry?.meta?.clientChecklistId),
    hasAttachments: Array.isArray(hydratedEntry?.attachments)
      ? hydratedEntry.attachments.length > 0
      : false,
    hasChecklistId:
      hydratedEntry?.payload?.checklistId != null ||
      hydratedEntry?.meta?.checklistId != null,
    answersCount: hasAnswers ? hydratedEntry.payload.answers.length : 0,
    payloadKeys: Object.keys(hydratedEntry?.payload || {}),
    metaKeys: Object.keys(hydratedEntry?.meta || {}),
  });

  try {
    if (operation === OPERATION_CREATE) {
      return await processCreateChecklist(hydratedEntry);
    }

    return await processChecklistAnswers(hydratedEntry);
  } catch (error) {
    log("Failed to process checklist entry", {
      entryId,
      operation,
      message: error?.message,
      status: error?.response?.status,
      response: error?.response?.data,
      meta: hydratedEntry?.meta,
    });
    throw error;
  }
}
