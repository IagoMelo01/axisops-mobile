import api from "../../api/api";
import { stableUuidFromValue } from "../../utils/syncIdentifiers";
import { isRouteOnlyChecklistSession } from "../../utils/checklistSyncStats";
import outboxService from "../outbox/outboxService";
import { appendAttachment } from "../outbox/processors/helpers";
import sessionStore from "./sessionStore";

const buildLogger = (logger) => {
  if (typeof logger === "function") {
    return logger;
  }
  return (...args) => console.log("[ChecklistSync]", ...args);
};

const normalizeMileage = (value) => {
  if (value == null) return null;
  const numeric = parseInt(String(value).replace(/\D/g, ""), 10);
  return Number.isFinite(numeric) ? numeric : null;
};

const deriveStatusFromResponses = (session) => {
  const responses = session?.responses || {};
  const answers = Object.values(responses).map((entry) => entry?.answer);
  const hasNotOk = answers.some((value) => String(value).toUpperCase() === "NOT_OK");
  if (hasNotOk) {
    return "NOT_OK";
  }

  const hasDamaged = answers.some((value) => String(value).toUpperCase() === "DAMAGED");
  if (hasDamaged) {
    return "DAMAGED";
  }

  return "OK";
};

const deriveNonOkStatusFromResponses = (session) => {
  const status = deriveStatusFromResponses(session);
  return status === "OK" ? null : status;
};

const buildChecklistPayload = (session) => {
  const mileage = normalizeMileage(
    session?.mileage ?? session?.closingMileage ?? session?.routeSnapshot?.mileage_end
  );
  const derivedStatus = deriveStatusFromResponses(session);
  const checklistUuid = stableUuidFromValue(session?.id);

  return {
    uuid: checklistUuid,
    client_uuid: checklistUuid,
    vehicle_id: session?.vehicleId ?? session?.vehicle?.id ?? null,
    checklist_template_id: session?.templateId ?? null,
    status: derivedStatus,
    date: (session?.createdAt || new Date().toISOString()).slice(0, 10),
    vehicle_mileage: mileage != null ? String(mileage) : null,
  };
};

const buildChecklistAttachments = (session) => {
  const attachments = [];
  if (session?.odometerPhoto) {
    attachments.push({
      field: "photo_odometer",
      uri: session.odometerPhoto,
      name: "odometer.jpg",
      mimeType: "image/jpeg",
    });
  }
  return attachments;
};

const buildOrderedAnswers = async (session) => {
  const pendingAnswers = await sessionStore.listPendingResponses(session.id);
  const orderMap = new Map();

  if (Array.isArray(session?.templateQuestionIds)) {
    session.templateQuestionIds.forEach((questionId, index) => {
      orderMap.set(String(questionId), index);
    });
  }

  const fallbackOrder = orderMap.size + 1000;
  pendingAnswers.sort((a, b) => {
    const aIndex = orderMap.has(String(a.questionId))
      ? orderMap.get(String(a.questionId))
      : fallbackOrder;
    const bIndex = orderMap.has(String(b.questionId))
      ? orderMap.get(String(b.questionId))
      : fallbackOrder;

    if (aIndex !== bIndex) {
      return aIndex - bIndex;
    }

    const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return aTime - bTime;
  });

  return pendingAnswers;
};

const createChecklistOnApi = async (session, log) => {
  const payload = buildChecklistPayload(session);
  const attachments = buildChecklistAttachments(session);
  const form = new FormData();

  Object.entries(payload).forEach(([key, value]) => {
    if (value === undefined || value === null) return;
    form.append(key, String(value));
  });

  if (session?.entityId) {
    form.append("entity_id", String(session.entityId));
  }

  for (const attachment of attachments) {
    // eslint-disable-next-line no-await-in-loop
    await appendAttachment(form, attachment);
  }

  log("Flow: create-checklist", {
    sessionId: session.id,
    vehicleId: payload.vehicle_id,
    templateId: payload.checklist_template_id,
    attachments: attachments.length,
    endpoint: "/checklists",
  });

  const response = await api.post("/checklists", form, {
    headers: { "Content-Type": "multipart/form-data" },
    debugTraceId: session.id,
  });

  const checklistId = response?.data?.id ?? null;
  if (checklistId == null) {
    throw new Error("API não retornou o ID da instância de checklist.");
  }

  return checklistId;
};

const sendAnswerToApi = async (session, checklistId, answer, log) => {
  const answerUuid = stableUuidFromValue(
    `${session?.id || checklistId}:answer:${answer.questionId}`
  );
  const form = new FormData();
  form.append("uuid", answerUuid);
  form.append("client_uuid", answerUuid);
  form.append("checklist_id", String(checklistId));
  form.append("question_id", String(answer.questionId));
  const value = answer.answer === "N/A" ? "NA" : answer.answer;
  form.append("answer", value ?? "");
  form.append("comment", answer.note ?? "");

  if (session?.entityId) {
    form.append("entity_id", String(session.entityId));
  }

  if (answer.photo) {
    await appendAttachment(form, {
      field: "photo",
      uri: answer.photo,
      name: `checklist-answer-${answer.questionId}.jpg`,
      mimeType: "image/jpeg",
    });
  }

  log("Flow: answer-request", {
    sessionId: session.id,
    endpoint: "/answers",
    checklistId,
    questionId: answer.questionId,
    hasAttachment: Boolean(answer.photo),
    clientUuid: answerUuid,
  });
  await api.post("/answers", form, {
    headers: { "Content-Type": "multipart/form-data" },
    debugTraceId: session.id,
  });

  log("Flow: sent-answer", {
    sessionId: session.id,
    checklistId,
    questionId: answer.questionId,
    hasAttachment: Boolean(answer.photo),
  });
};

const updateChecklistStatusOnApi = async (session, checklistId, log) => {
  const status = deriveNonOkStatusFromResponses(session);
  if (!status) {
    log("Flow: skip-status-update-ok", {
      sessionId: session.id,
      checklistId,
    });
    return null;
  }

  const payload = { status };
  if (session?.entityId) {
    payload.entity_id = session.entityId;
  }

  log("Flow: status-update-request", {
    sessionId: session.id,
    endpoint: `/checklists/${checklistId}`,
    checklistId,
    status,
    includeEntity: Boolean(session?.entityId),
  });

  await api.put(`/checklists/${checklistId}`, payload, {
    debugTraceId: session.id,
  });

  log("Flow: status-updated", {
    sessionId: session.id,
    checklistId,
    status,
  });

  return status;
};

const normalizeId = (value) =>
  value === undefined || value === null ? null : String(value);

const isActiveOutboxStatus = (status) => status !== "sent";

const entryReferencesSession = (entry, session) => {
  const sessionId = normalizeId(session?.id);
  if (!sessionId || !entry) {
    return false;
  }

  const meta = entry.meta || {};
  const payload = entry.payload || {};
  const candidates = [
    meta.localSessionId,
    meta.clientChecklistId,
    meta.sessionId,
    meta.checklistSessionId,
    meta.routeSessionId,
    payload.clientChecklistId,
  ]
    .map(normalizeId)
    .filter(Boolean);

  return candidates.includes(sessionId);
};

const isRouteOnlySession = isRouteOnlyChecklistSession;

const hasActiveOutboxEntryForSession = async (session, log = buildLogger()) => {
  const ids = [
    session?.queueEntryId,
    session?.closingChecklistQueueEntryId,
    session?.closingRouteQueueEntryId,
  ].filter(Boolean).map(String);

  try {
    const snapshot = await outboxService.getState();
    const queues = snapshot?.queues || {};
    const entries = [
      ...(Array.isArray(queues.checklist) ? queues.checklist : []),
      ...(Array.isArray(queues.rda) ? queues.rda : []),
    ];

    return entries.some((entry) => {
      if (!entry || !isActiveOutboxStatus(entry.status)) {
        return false;
      }
      if (entry?.id && ids.includes(String(entry.id))) {
        return true;
      }
      return entryReferencesSession(entry, session);
    });
  } catch (error) {
    log("Flow: outbox-state-error", {
      sessionId: session?.id,
      message: error?.message,
    });
    return true;
  }
};

export async function syncChecklistSession(sessionIdOrSession, options = {}) {
  const log = buildLogger(options.logger);
  const sessionId =
    typeof sessionIdOrSession === "string"
      ? sessionIdOrSession
      : sessionIdOrSession?.id;

  if (!sessionId) {
    return { status: "skipped", reason: "missing-session-id" };
  }

  let session = await sessionStore.getSession(sessionId);
  if (!session) {
    return { status: "skipped", reason: "missing-session" };
  }

  const pendingBefore = await sessionStore.countPendingResponses(sessionId);
  if (session.status === "synced" && pendingBefore === 0) {
    return {
      status: "skipped",
      reason: "already-synced",
      checklistId: session.serverChecklistId ?? null,
    };
  }

  let checklistId = session.serverChecklistId ?? null;

  if (!checklistId && pendingBefore === 0) {
    log("Flow: skip-empty-session", {
      sessionId,
      mode: session.mode || null,
      serverRouteId: session.serverRouteId ?? null,
      reason: "no-pending-responses-without-checklist-id",
    });

    if (
      isRouteOnlySession(session) &&
      typeof sessionStore.resolveSession === "function"
    ) {
      await sessionStore.resolveSession(sessionId, {
        routeId: session.serverRouteId ?? session.routeSnapshot?.id ?? null,
        status: "synced",
      });
    }

    return {
      status: "skipped",
      reason: "no-pending-responses-without-checklist-id",
      checklistId: null,
    };
  }

  try {
    if (!checklistId) {
      await sessionStore.markChecklistCreationSyncing(sessionId);
      checklistId = await createChecklistOnApi(session, log);
      await sessionStore.markChecklistCreationSynced(sessionId, { checklistId });
      session = (await sessionStore.getSession(sessionId)) || session;
      log("Flow: created-checklist", { sessionId, checklistId });
    }
  } catch (error) {
    await sessionStore.markChecklistCreationError(sessionId, error);
    throw error;
  }

  const pendingAnswers = await buildOrderedAnswers(session);
  log("Flow: send-answers", {
    sessionId,
    checklistId,
    answers: pendingAnswers.length,
  });

  for (const answer of pendingAnswers) {
    await sessionStore.markAnswerSyncing(sessionId, answer.questionId);
    try {
      // eslint-disable-next-line no-await-in-loop
      await sendAnswerToApi(session, checklistId, answer, log);
      // eslint-disable-next-line no-await-in-loop
      await sessionStore.markAnswerSynced(sessionId, answer.questionId);
    } catch (error) {
      // eslint-disable-next-line no-await-in-loop
      await sessionStore.markAnswerError(sessionId, answer.questionId, error);
      await sessionStore.markSessionSyncError(sessionId, error);
      throw error;
    }
  }

  try {
    await updateChecklistStatusOnApi(session, checklistId, log);
  } catch (error) {
    if (typeof sessionStore.markChecklistCreationError === "function") {
      await sessionStore.markChecklistCreationError(sessionId, error);
    } else {
      await sessionStore.markSessionSyncError(sessionId, error);
    }
    throw error;
  }

  const remaining = await sessionStore.countPendingResponses(sessionId);
  if (remaining === 0) {
    await sessionStore.markSessionSynced(sessionId, { checklistId });
    log("Flow: session-complete", { sessionId, checklistId });
    return { status: "synced", checklistId };
  }

  return { status: "pending", checklistId, pendingAnswers: remaining };
}

export async function syncPendingChecklistSessions(options = {}) {
  const log = buildLogger(options.logger);
  const sessions = await sessionStore.listPendingSyncSessions();
  const pendingSessions = [];

  for (const session of sessions) {
    if (!session?.id) continue;
    // eslint-disable-next-line no-await-in-loop
    const outboxManaged = await hasActiveOutboxEntryForSession(session, log);
    if (!outboxManaged) {
      pendingSessions.push(session);
    }
  }

  log("Flow: pending-forms", { pending: pendingSessions.length });

  let synced = 0;
  let failed = 0;

  for (const session of pendingSessions) {
    try {
      const result = await syncChecklistSession(session, { logger: log });
      if (result?.status === "synced") {
        synced += 1;
      }
    } catch (error) {
      log("Flow: session-error", {
        sessionId: session.id,
        message: error?.message,
        status: error?.response?.status,
        response: error?.response?.data,
      });
      failed += 1;
    }
  }

  return { synced, failed };
}

export default {
  syncChecklistSession,
  syncPendingChecklistSessions,
};
