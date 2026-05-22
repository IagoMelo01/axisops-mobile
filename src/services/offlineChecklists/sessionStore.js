import AsyncStorage from "@react-native-async-storage/async-storage";
import { getDatabase, nowIso } from "../storage/database";

const LEGACY_STORAGE_KEY = "@axisops/offline-checklists/sessions";
const SCHEMA_VERSION = 1;

const hasOwn = Object.prototype.hasOwnProperty;

export const CHECKLIST_SYNC_STATUS = Object.freeze({
  PENDING: "pending",
  SYNCING: "syncing",
  SYNCED: "synced",
  ERROR: "error",
});

const VALID_SYNC_STATUSES = new Set(Object.values(CHECKLIST_SYNC_STATUS));

const normalizeRowSyncStatus = (
  value,
  fallback = CHECKLIST_SYNC_STATUS.PENDING
) => {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (!VALID_SYNC_STATUSES.has(normalized)) {
    return fallback;
  }

  return normalized;
};

const inferSyncStatusFromPendingFlag = (pendingSync) =>
  pendingSync ? CHECKLIST_SYNC_STATUS.PENDING : CHECKLIST_SYNC_STATUS.SYNCED;

const parseJson = (value, fallback = {}) => {
  if (typeof value !== "string") {
    return fallback;
  }

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
};

const extractErrorMessage = (error) => {
  if (!error) return "Falha ao sincronizar checklist.";
  if (error?.response?.data?.message) return error.response.data.message;
  if (error?.response?.data?.error) return error.response.data.error;
  if (typeof error?.message === "string") return error.message;
  return "Falha ao sincronizar checklist.";
};

const listeners = new Set();
const logSessionStore = (event, details = {}) => {
  console.log(`[ChecklistSessionStore:${event}]`, details);
};

const notifySubscribers = () => {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.warn("[ChecklistSessionStore] Subscriber failed", error);
    }
  });
};

const createLocalId = () =>
  `offline-checklist-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;

const normalizeQuestionIds = (value) => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => {
      if (item === undefined || item === null) {
        return null;
      }
      return String(item);
    })
    .filter((item) => item !== null);
};

const normalizeResponse = (questionId, response = {}) => {
  if (!questionId && questionId !== 0) {
    return null;
  }

  const now = nowIso();
  const normalizedQuestionId =
    response.questionId !== undefined && response.questionId !== null
      ? response.questionId
      : questionId;

  const rowSyncStatus = normalizeRowSyncStatus(
    response.syncStatus ?? response.sync_status,
    CHECKLIST_SYNC_STATUS.PENDING
  );

  const normalized = {
    questionId: normalizedQuestionId,
    answer: hasOwn.call(response, "answer") ? response.answer : null,
    note: hasOwn.call(response, "note") ? response.note : "",
    photo: hasOwn.call(response, "photo") ? response.photo : null,
    text: hasOwn.call(response, "text") ? response.text : "",
    updatedAt: response.updatedAt || now,
    syncStatus: rowSyncStatus,
    syncError: response.syncError ?? response.sync_error ?? null,
    serverAnswerId: response.serverAnswerId ?? response.server_id ?? null,
  };

  return normalized;
};

const normalizeResponses = (responses) => {
  if (!responses || typeof responses !== "object") {
    return {};
  }

  const normalized = {};
  Object.entries(responses).forEach(([questionId, response]) => {
    if (!questionId && questionId !== 0) return;
    const normalizedResponse = normalizeResponse(questionId, response || {});
    if (normalizedResponse) {
      normalized[String(questionId)] = normalizedResponse;
    }
  });
  return normalized;
};

const normalizeSession = (session) => {
  if (!session || typeof session !== "object") {
    return null;
  }

  const status =
    typeof session.status === "string" && session.status.trim().length > 0
      ? session.status
      : "pending";

  const createdAt = session.createdAt || nowIso();
  const updatedAt = session.updatedAt || session.createdAt || nowIso();
  const syncStatus = normalizeRowSyncStatus(
    session.syncStatus ?? session.sync_status,
    status === "synced"
      ? CHECKLIST_SYNC_STATUS.SYNCED
      : CHECKLIST_SYNC_STATUS.PENDING
  );

  return {
    id: session.id || createLocalId(),
    createdAt,
    updatedAt,
    resolvedAt: session.resolvedAt || null,
    status,
    syncStatus,
    syncError: session.syncError ?? session.sync_error ?? null,
    vehicleId: session.vehicleId ?? null,
    vehicle: session.vehicle ?? null,
    vehicleLabel: session.vehicleLabel ?? null,
    mileage: session.mileage ?? null,
    odometerPhoto: session.odometerPhoto ?? null,
    contractId: session.contractId ?? null,
    contract: session.contract ?? null,
    mode: session.mode || "CHECKLIST_ONLY",
    entityId: session.entityId ?? null,
    templateId: session.templateId ?? null,
    origin: session.origin ?? "",
    openingAdditionalData: session.openingAdditionalData || {},
    queueEntryId: session.queueEntryId ?? null,
    serverChecklistId:
      session.serverChecklistId ?? session.checklistId ?? session.server_id ?? null,
    serverRouteId: session.serverRouteId ?? session.routeId ?? null,
    meta: session.meta || {},
    responses: normalizeResponses(session.responses),
    templateQuestionIds: normalizeQuestionIds(session.templateQuestionIds),
    routeSnapshot: session.routeSnapshot || null,
    closingAdditionalData:
      session.closingAdditionalData && typeof session.closingAdditionalData === "object"
        ? session.closingAdditionalData
        : {},
    closingMileage:
      session.closingMileage !== undefined && session.closingMileage !== null
        ? String(session.closingMileage)
        : "",
    closingDestination:
      session.closingDestination !== undefined && session.closingDestination !== null
        ? String(session.closingDestination)
        : "",
    closingOdometerPhoto: session.closingOdometerPhoto ?? null,
    closingChecklistQueueEntryId: session.closingChecklistQueueEntryId ?? null,
    closingRouteQueueEntryId: session.closingRouteQueueEntryId ?? null,
  };
};

const buildAnswerRow = (
  sessionId,
  response,
  {
    defaultSyncStatus = CHECKLIST_SYNC_STATUS.PENDING,
    defaultSyncError = null,
  } = {}
) => {
  const normalized = normalizeResponse(response?.questionId, response || {});
  if (!normalized?.questionId && normalized?.questionId !== 0) {
    return null;
  }

  const syncStatus = normalizeRowSyncStatus(
    normalized.syncStatus,
    defaultSyncStatus
  );
  const syncError = normalized.syncError ?? defaultSyncError;
  const timestamp = normalized.updatedAt || nowIso();

  return {
    checklist_id: sessionId,
    question_id: String(normalized.questionId),
    server_id: normalized.serverAnswerId ?? null,
    payload: JSON.stringify({
      ...normalized,
      questionId: String(normalized.questionId),
      syncStatus,
      syncError,
    }),
    pending_sync: syncStatus === CHECKLIST_SYNC_STATUS.SYNCED ? 0 : 1,
    synced_at: syncStatus === CHECKLIST_SYNC_STATUS.SYNCED ? timestamp : null,
    created_at: normalized.createdAt || timestamp,
    updated_at: timestamp,
    sync_status: syncStatus,
    sync_error: syncError,
  };
};

const parseAnswerRow = (row) => {
  if (!row) return null;
  const payload = parseJson(row.payload, {});

  const syncStatus = normalizeRowSyncStatus(
    row.sync_status,
    inferSyncStatusFromPendingFlag(row.pending_sync)
  );

  const parsed = {
    ...payload,
    questionId: payload.questionId ?? row.question_id,
    syncStatus,
    syncError: row.sync_error ?? payload.syncError ?? null,
    serverAnswerId: row.server_id ?? payload.serverAnswerId ?? null,
    createdAt: payload.createdAt || row.created_at,
    updatedAt: payload.updatedAt || row.updated_at,
  };

  return parsed;
};

const buildAnswersStats = (answers = []) => {
  const totals = {
    total: 0,
    pending: 0,
    syncing: 0,
    synced: 0,
    error: 0,
  };

  answers.forEach((answer) => {
    if (!answer) return;
    totals.total += 1;
    const status = normalizeRowSyncStatus(answer.syncStatus);
    if (status === CHECKLIST_SYNC_STATUS.SYNCED) {
      totals.synced += 1;
      return;
    }
    if (status === CHECKLIST_SYNC_STATUS.SYNCING) {
      totals.syncing += 1;
      return;
    }
    if (status === CHECKLIST_SYNC_STATUS.ERROR) {
      totals.error += 1;
      return;
    }
    totals.pending += 1;
  });

  return totals;
};

const parseSessionRow = (row, answers = []) => {
  if (!row) return null;

  const base = parseJson(row.payload, {});
  const normalized = normalizeSession({ ...base, id: row.id });
  if (!normalized) return null;

  const responses = {};
  answers.forEach((answer) => {
    if (answer?.questionId == null) return;
    responses[String(answer.questionId)] = answer;
  });

  const syncStatus = normalizeRowSyncStatus(
    row.sync_status,
    inferSyncStatusFromPendingFlag(row.pending_sync)
  );
  const answerStats = buildAnswersStats(Object.values(responses));

  let status = normalized.status;
  if (
    syncStatus === CHECKLIST_SYNC_STATUS.SYNCED &&
    answerStats.pending === 0 &&
    answerStats.error === 0
  ) {
    status = "synced";
  } else if (status === "synced" && (answerStats.pending > 0 || answerStats.error > 0)) {
    status = "pending";
  }

  return {
    ...normalized,
    status,
    responses,
    syncStatus,
    syncError: row.sync_error ?? normalized.syncError ?? null,
    serverChecklistId: normalized.serverChecklistId ?? row.server_id ?? null,
    syncedAt: row.synced_at || null,
    pending_sync: row.pending_sync ? 1 : 0,
    answersSync: answerStats,
  };
};

const runInTransaction = async (handler) => {
  const db = await getDatabase();

  if (typeof db?.withTransactionAsync === "function") {
    return db.withTransactionAsync(() => handler(db));
  }

  if (typeof db?.execAsync === "function") {
    await db.execAsync("BEGIN IMMEDIATE TRANSACTION;");
    try {
      const result = await handler(db);
      await db.execAsync("COMMIT;");
      return result;
    } catch (error) {
      try {
        await db.execAsync("ROLLBACK;");
      } catch {
        // noop
      }
      throw error;
    }
  }

  return handler(db);
};

const replaceResponsesWithDb = async (
  db,
  sessionId,
  responses,
  {
    defaultSyncStatus = CHECKLIST_SYNC_STATUS.PENDING,
    defaultSyncError = null,
  } = {}
) => {
  await db.runAsync("DELETE FROM checklist_answers WHERE checklist_id = ?;", [
    sessionId,
  ]);

  const rows = Object.values(responses || {})
    .map((response) =>
      buildAnswerRow(sessionId, response, {
        defaultSyncStatus,
        defaultSyncError,
      })
    )
    .filter(Boolean);

  for (const row of rows) {
    // eslint-disable-next-line no-await-in-loop
    await db.runAsync(
      `INSERT INTO checklist_answers (
         checklist_id,
         question_id,
         server_id,
         payload,
         pending_sync,
         synced_at,
         created_at,
         updated_at,
         sync_status,
         sync_error
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        row.checklist_id,
        row.question_id,
        row.server_id,
        row.payload,
        row.pending_sync,
        row.synced_at,
        row.created_at,
        row.updated_at,
        row.sync_status,
        row.sync_error,
      ]
    );
  }
};

const upsertResponseWithDb = async (
  db,
  sessionId,
  response,
  {
    defaultSyncStatus = CHECKLIST_SYNC_STATUS.PENDING,
    defaultSyncError = null,
  } = {}
) => {
  const row = buildAnswerRow(sessionId, response, {
    defaultSyncStatus,
    defaultSyncError,
  });

  if (!row) return;

  await db.runAsync(
    "DELETE FROM checklist_answers WHERE checklist_id = ? AND question_id = ?;",
    [sessionId, row.question_id]
  );

  await db.runAsync(
    `INSERT INTO checklist_answers (
       checklist_id,
       question_id,
       server_id,
       payload,
       pending_sync,
       synced_at,
       created_at,
       updated_at,
       sync_status,
       sync_error
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      row.checklist_id,
      row.question_id,
      row.server_id,
      row.payload,
      row.pending_sync,
      row.synced_at,
      row.created_at,
      row.updated_at,
      row.sync_status,
      row.sync_error,
    ]
  );
};

const fetchSessionsWithAnswers = async ({ onlyPending = false } = {}) => {
  const db = await getDatabase();
  const sessions = onlyPending
    ? await db.getAllAsync(
        `SELECT c.*
           FROM checklists c
          WHERE c.sync_status != ?
             OR EXISTS (
               SELECT 1
                 FROM checklist_answers a
                WHERE a.checklist_id = c.id
                  AND a.sync_status != ?
             )
          ORDER BY c.created_at ASC;`,
        [CHECKLIST_SYNC_STATUS.SYNCED, CHECKLIST_SYNC_STATUS.SYNCED]
      )
    : await db.getAllAsync("SELECT * FROM checklists ORDER BY created_at ASC;");

  if (!sessions.length) return [];

  const ids = sessions.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const answers = await db.getAllAsync(
    `SELECT * FROM checklist_answers WHERE checklist_id IN (${placeholders}) ORDER BY created_at ASC, id ASC;`,
    ids
  );

  const groupedAnswers = answers.reduce((acc, row) => {
    const parsed = parseAnswerRow(row);
    if (!parsed) return acc;
    if (!acc[row.checklist_id]) acc[row.checklist_id] = [];
    acc[row.checklist_id].push(parsed);
    return acc;
  }, {});

  return sessions
    .map((session) => parseSessionRow(session, groupedAnswers[session.id] || []))
    .filter(Boolean);
};

const fetchSession = async (sessionId) => {
  if (!sessionId) return null;

  const db = await getDatabase();
  const row = await db.getFirstAsync("SELECT * FROM checklists WHERE id = ?;", [
    sessionId,
  ]);
  if (!row) return null;

  const answers = await db.getAllAsync(
    "SELECT * FROM checklist_answers WHERE checklist_id = ? ORDER BY created_at ASC, id ASC;",
    [sessionId]
  );

  const parsedAnswers = answers
    .map(parseAnswerRow)
    .filter((value) => value && value.questionId !== undefined && value.questionId !== null);

  return parseSessionRow(row, parsedAnswers);
};

const persistSession = async (
  session,
  {
    pendingSync = true,
    syncStatus = null,
    syncError,
    replaceAnswers = true,
    answerSyncStatus = null,
    answerSyncError = null,
  } = {}
) => {
  const normalized = normalizeSession(session);
  if (!normalized) return null;

  await runInTransaction(async (db) => {
    const existing = await db.getFirstAsync(
      "SELECT * FROM checklists WHERE id = ?;",
      [normalized.id]
    );

    const createdAt = existing?.created_at || normalized.createdAt || nowIso();
    const updatedAt = nowIso();
    const resolvedSyncStatus = normalizeRowSyncStatus(
      syncStatus,
      pendingSync ? CHECKLIST_SYNC_STATUS.PENDING : CHECKLIST_SYNC_STATUS.SYNCED
    );
    const pendingValue = resolvedSyncStatus === CHECKLIST_SYNC_STATUS.SYNCED ? 0 : 1;
    const syncedAt =
      resolvedSyncStatus === CHECKLIST_SYNC_STATUS.SYNCED
        ? existing?.synced_at || nowIso()
        : null;
    const nextSyncError =
      syncError === undefined ? existing?.sync_error ?? null : syncError;

    const payload = JSON.stringify({
      ...normalized,
      createdAt,
      updatedAt,
      syncStatus: resolvedSyncStatus,
      syncError: nextSyncError,
    });

    await db.runAsync(
      `INSERT INTO checklists (
         id,
         server_id,
         payload,
         pending_sync,
         synced_at,
         created_at,
         updated_at,
         sync_status,
         sync_error
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         server_id=excluded.server_id,
         payload=excluded.payload,
         pending_sync=excluded.pending_sync,
         synced_at=excluded.synced_at,
         updated_at=excluded.updated_at,
         sync_status=excluded.sync_status,
         sync_error=excluded.sync_error;`,
      [
        normalized.id,
        normalized.serverChecklistId ?? null,
        payload,
        pendingValue,
        syncedAt,
        createdAt,
        updatedAt,
        resolvedSyncStatus,
        nextSyncError,
      ]
    );

    if (replaceAnswers) {
      const defaultAnswerSyncStatus = normalizeRowSyncStatus(
        answerSyncStatus,
        resolvedSyncStatus === CHECKLIST_SYNC_STATUS.SYNCED
          ? CHECKLIST_SYNC_STATUS.SYNCED
          : CHECKLIST_SYNC_STATUS.PENDING
      );

      await replaceResponsesWithDb(db, normalized.id, normalized.responses, {
        defaultSyncStatus: defaultAnswerSyncStatus,
        defaultSyncError: answerSyncError,
      });
    }
  });

  const stored = await fetchSession(normalized.id);
  notifySubscribers();
  return stored;
};

let initialized = false;

const migrateLegacySessions = async () => {
  const raw = await AsyncStorage.getItem(LEGACY_STORAGE_KEY);
  if (!raw) return;

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;

    const version = parsed.version || 0;
    const sessions = parsed.sessions || {};

    if (version !== SCHEMA_VERSION && version !== 0) {
      await AsyncStorage.removeItem(LEGACY_STORAGE_KEY);
      return;
    }

    const entries = Object.values(sessions || {});
    for (const entry of entries) {
      const normalized = normalizeSession(entry);
      if (!normalized) continue;
      normalized.pending_sync = true;
      // eslint-disable-next-line no-await-in-loop
      await persistSession(normalized, {
        pendingSync: true,
        syncStatus: CHECKLIST_SYNC_STATUS.PENDING,
        replaceAnswers: true,
        answerSyncStatus: CHECKLIST_SYNC_STATUS.PENDING,
      });
    }
  } catch (error) {
    console.warn("[ChecklistSessionStore] Failed to migrate legacy sessions", error);
  } finally {
    await AsyncStorage.removeItem(LEGACY_STORAGE_KEY);
  }
};

const ensureInitialized = async () => {
  if (initialized) return;
  await migrateLegacySessions();
  initialized = true;
};

const createSession = async (session) => {
  await ensureInitialized();
  const created = await persistSession(
    { ...(session || {}), id: session?.id || createLocalId(), status: session?.status || "pending" },
    {
      pendingSync: true,
      syncStatus: CHECKLIST_SYNC_STATUS.PENDING,
      syncError: null,
      replaceAnswers: true,
      answerSyncStatus: CHECKLIST_SYNC_STATUS.PENDING,
    }
  );
  logSessionStore("session-created", {
    sessionId: created?.id || null,
    vehicleId: created?.vehicleId || null,
    templateId: created?.templateId || null,
    mode: created?.mode || null,
    entityId: created?.entityId || null,
    status: created?.status || null,
    syncStatus: created?.syncStatus || null,
  });
  return created;
};

const updateSession = async (sessionId, patch = {}) => {
  await ensureInitialized();
  const existing = await fetchSession(sessionId);
  if (!existing) return null;

  const replaceAnswers = hasOwn.call(patch, "responses");
  const nextStatus =
    hasOwn.call(patch, "status") && patch.status
      ? patch.status
      : existing.status || "pending";

  const merged = {
    ...existing,
    ...patch,
    id: sessionId,
    status: nextStatus,
    updatedAt: nowIso(),
    serverChecklistId:
      patch.serverChecklistId ?? patch.checklistId ?? existing.serverChecklistId ?? null,
    serverRouteId:
      patch.serverRouteId ?? patch.routeId ?? existing.serverRouteId ?? null,
  };

  const checklistSyncStatus = merged.serverChecklistId
    ? CHECKLIST_SYNC_STATUS.SYNCED
    : CHECKLIST_SYNC_STATUS.PENDING;

  return persistSession(merged, {
    pendingSync: checklistSyncStatus !== CHECKLIST_SYNC_STATUS.SYNCED,
    syncStatus: checklistSyncStatus,
    syncError: null,
    replaceAnswers,
    answerSyncStatus: CHECKLIST_SYNC_STATUS.PENDING,
  });
};

const resolveSession = async (sessionId, patch = {}) => {
  await ensureInitialized();
  const existing = await fetchSession(sessionId);
  if (!existing) return null;

  const replaceAnswers = hasOwn.call(patch, "responses");
  const merged = {
    ...existing,
    ...patch,
    id: sessionId,
    updatedAt: nowIso(),
    status: patch.status || existing.status || "pending",
    serverChecklistId:
      patch.serverChecklistId ?? patch.checklistId ?? existing.serverChecklistId ?? null,
    serverRouteId:
      patch.serverRouteId ?? patch.routeId ?? existing.serverRouteId ?? null,
  };

  const checklistSyncStatus =
    merged.status === "error"
      ? CHECKLIST_SYNC_STATUS.ERROR
      : merged.status === "synced" || merged.serverChecklistId != null
      ? CHECKLIST_SYNC_STATUS.SYNCED
      : CHECKLIST_SYNC_STATUS.PENDING;

  if (merged.status === "synced") {
    merged.resolvedAt = nowIso();
  }

  return persistSession(merged, {
    pendingSync: checklistSyncStatus !== CHECKLIST_SYNC_STATUS.SYNCED,
    syncStatus: checklistSyncStatus,
    syncError: merged.status === "error" ? patch.syncError || null : null,
    replaceAnswers,
    answerSyncStatus:
      merged.status === "synced"
        ? CHECKLIST_SYNC_STATUS.SYNCED
        : CHECKLIST_SYNC_STATUS.PENDING,
  });
};

const removeSession = async (sessionId) => {
  await ensureInitialized();
  await runInTransaction(async (db) => {
    await db.runAsync("DELETE FROM checklist_answers WHERE checklist_id = ?;", [
      sessionId,
    ]);
    await db.runAsync("DELETE FROM checklists WHERE id = ?;", [sessionId]);
  });
  notifySubscribers();
  return true;
};

const getSession = async (sessionId) => {
  await ensureInitialized();
  return fetchSession(sessionId);
};

const listSessions = async () => {
  await ensureInitialized();
  return fetchSessionsWithAnswers();
};

const listPendingSyncSessions = async () => {
  await ensureInitialized();
  return fetchSessionsWithAnswers({ onlyPending: true });
};

const findSessionByRouteId = async (routeId) => {
  if (!routeId && routeId !== 0) return null;

  const sessions = await listSessions();
  const normalizedId = String(routeId);
  return (
    sessions.find((session) => {
      if (!session) return false;

      if (
        session.serverRouteId !== undefined &&
        session.serverRouteId !== null &&
        String(session.serverRouteId) === normalizedId
      ) {
        return true;
      }

      if (
        session.routeSnapshot?.id !== undefined &&
        session.routeSnapshot?.id !== null &&
        String(session.routeSnapshot.id) === normalizedId
      ) {
        return true;
      }

      return false;
    }) || null
  );
};

const findSessionByQueueEntryId = async (queueEntryId) => {
  if (!queueEntryId) return null;
  const sessions = await listSessions();
  const normalizedId = String(queueEntryId);
  return (
    sessions.find((session) => {
      if (!session) return false;
      return (
        session.queueEntryId !== undefined &&
        session.queueEntryId !== null &&
        String(session.queueEntryId) === normalizedId
      );
    }) || null
  );
};

const ensureRouteSession = async (
  routeOrSnapshot = null,
  maybeRouteSnapshot = null,
  maybeExtras = {}
) => {
  await ensureInitialized();

  let routeSnapshot = null;
  let extras = {};

  if (
    routeOrSnapshot &&
    typeof routeOrSnapshot === "object" &&
    !Array.isArray(routeOrSnapshot)
  ) {
    routeSnapshot = routeOrSnapshot;
    extras =
      maybeRouteSnapshot &&
      typeof maybeRouteSnapshot === "object" &&
      !Array.isArray(maybeRouteSnapshot)
        ? maybeRouteSnapshot
        : {};
  } else {
    const routeId = routeOrSnapshot ?? null;
    if (
      maybeRouteSnapshot &&
      typeof maybeRouteSnapshot === "object" &&
      !Array.isArray(maybeRouteSnapshot)
    ) {
      routeSnapshot = {
        ...maybeRouteSnapshot,
        id: maybeRouteSnapshot.id ?? routeId,
      };
      extras =
        maybeExtras && typeof maybeExtras === "object" ? maybeExtras : {};
    } else {
      routeSnapshot = { id: routeId };
      extras =
        maybeRouteSnapshot && typeof maybeRouteSnapshot === "object"
          ? maybeRouteSnapshot
          : {};
    }
  }

  const routeId = routeSnapshot?.id ?? routeOrSnapshot ?? null;

  const existing = await findSessionByRouteId(routeId);

  const patch = {
    ...extras,
    routeSnapshot,
    serverRouteId: routeId,
    vehicleId:
      extras.vehicleId ?? routeSnapshot?.vehicle_id ?? routeSnapshot?.vehicleId ?? null,
    contractId:
      extras.contractId ?? routeSnapshot?.contract_id ?? routeSnapshot?.contractId ?? null,
    entityId:
      extras.entityId ?? routeSnapshot?.entity_id ?? routeSnapshot?.entityId ?? null,
    mileage:
      extras.mileage ?? routeSnapshot?.mileage_start ?? routeSnapshot?.mileageStart ?? null,
    mode: extras.mode || "ROUTE_CHECKLIST",
  };

  if (existing?.id) {
    return updateSession(existing.id, patch);
  }

  return createSession(patch);
};

const linkQueueEntry = async (sessionId, queueEntryId, payload = {}) => {
  logSessionStore("link-outbox-entry", {
    sessionId,
    queueEntryId,
    payloadKeys: Object.keys(payload || {}),
  });
  return updateSession(sessionId, {
    queueEntryId,
    ...payload,
  });
};

const saveResponse = async (sessionId, response = {}) => {
  await ensureInitialized();
  const session = await fetchSession(sessionId);
  if (!session) return null;

  const normalized = normalizeResponse(
    response.questionId || response?.question_id,
    response
  );
  if (!normalized?.questionId && normalized?.questionId !== 0) return session;
  logSessionStore("save-response", {
    sessionId,
    questionId: normalized.questionId,
    answer: normalized.answer ?? null,
    hasPhoto: Boolean(normalized.photo),
    noteLength: normalized.note ? String(normalized.note).length : 0,
  });

  await runInTransaction(async (db) => {
    await upsertResponseWithDb(db, sessionId, normalized, {
      defaultSyncStatus: CHECKLIST_SYNC_STATUS.PENDING,
      defaultSyncError: null,
    });

    const row = await db.getFirstAsync("SELECT * FROM checklists WHERE id = ?;", [
      sessionId,
    ]);
    if (!row) return;

    const payload = parseJson(row.payload, {});
    const timestamp = nowIso();
    const checklistSyncStatus = session.serverChecklistId
      ? CHECKLIST_SYNC_STATUS.SYNCED
      : CHECKLIST_SYNC_STATUS.PENDING;

    const mergedPayload = {
      ...payload,
      id: sessionId,
      status: "pending",
      updatedAt: timestamp,
      syncStatus: checklistSyncStatus,
      syncError: null,
    };

    await db.runAsync(
      `UPDATE checklists
          SET payload = ?,
              pending_sync = ?,
              updated_at = ?,
              sync_status = ?,
              sync_error = NULL
        WHERE id = ?;`,
      [
        JSON.stringify(mergedPayload),
        checklistSyncStatus === CHECKLIST_SYNC_STATUS.SYNCED ? 0 : 1,
        timestamp,
        checklistSyncStatus,
        sessionId,
      ]
    );
  });

  const updated = await fetchSession(sessionId);
  logSessionStore("save-response-result", {
    sessionId,
    questionId: normalized.questionId,
    totalResponses: updated?.responses ? Object.keys(updated.responses).length : 0,
    status: updated?.status || null,
    syncStatus: updated?.syncStatus || null,
  });
  notifySubscribers();
  return updated;
};

const clearResponses = async (sessionId, questionIds = null) => {
  await ensureInitialized();
  const session = await fetchSession(sessionId);
  if (!session) return null;

  const db = await getDatabase();

  if (Array.isArray(questionIds) && questionIds.length > 0) {
    const placeholders = questionIds.map(() => "?").join(",");
    await db.runAsync(
      `DELETE FROM checklist_answers WHERE checklist_id = ? AND question_id IN (${placeholders});`,
      [sessionId, ...questionIds.map(String)]
    );
  } else {
    await db.runAsync("DELETE FROM checklist_answers WHERE checklist_id = ?;", [
      sessionId,
    ]);
  }

  const updated = await fetchSession(sessionId);
  notifySubscribers();
  return updated;
};

const listPendingResponses = async (sessionId) => {
  await ensureInitialized();
  if (!sessionId) return [];

  const session = await fetchSession(sessionId);
  if (!session) return [];

  const db = await getDatabase();
  const rows = await db.getAllAsync(
    `SELECT *
       FROM checklist_answers
      WHERE checklist_id = ?
        AND (sync_status IS NULL OR sync_status != ?)
      ORDER BY created_at ASC, id ASC;`,
    [sessionId, CHECKLIST_SYNC_STATUS.SYNCED]
  );

  const parsed = rows
    .map(parseAnswerRow)
    .filter((answer) => answer && answer.questionId !== undefined && answer.questionId !== null);

  const order = new Map();
  (session.templateQuestionIds || []).forEach((questionId, index) => {
    order.set(String(questionId), index);
  });

  const fallbackOrder = order.size + 1000;

  parsed.sort((a, b) => {
    const aIndex = order.has(String(a.questionId))
      ? order.get(String(a.questionId))
      : fallbackOrder;
    const bIndex = order.has(String(b.questionId))
      ? order.get(String(b.questionId))
      : fallbackOrder;

    if (aIndex !== bIndex) {
      return aIndex - bIndex;
    }

    const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return aTime - bTime;
  });

  logSessionStore("list-pending-responses", {
    sessionId,
    total: parsed.length,
    questionIds: parsed.map((answer) => answer.questionId),
  });
  return parsed;
};

const countPendingResponses = async (sessionId) => {
  await ensureInitialized();
  if (!sessionId) return 0;

  const db = await getDatabase();
  const row = await db.getFirstAsync(
    `SELECT COUNT(1) as total
       FROM checklist_answers
      WHERE checklist_id = ?
        AND (sync_status IS NULL OR sync_status != ?);`,
    [sessionId, CHECKLIST_SYNC_STATUS.SYNCED]
  );

  return Number(row?.total || 0);
};

const hasPendingResponses = async (sessionId) => {
  const total = await countPendingResponses(sessionId);
  return total > 0;
};

const updateAnswerSyncStatus = async (
  sessionId,
  questionId,
  {
    syncStatus,
    syncError = null,
    serverAnswerId,
  } = {}
) => {
  await ensureInitialized();
  if (!sessionId || (!questionId && questionId !== 0)) return null;

  const normalizedQuestionId = String(questionId);
  const normalizedStatus = normalizeRowSyncStatus(syncStatus);

  await runInTransaction(async (db) => {
    const row = await db.getFirstAsync(
      "SELECT * FROM checklist_answers WHERE checklist_id = ? AND question_id = ?;",
      [sessionId, normalizedQuestionId]
    );
    if (!row) return;

    const payload = parseJson(row.payload, {});
    const timestamp = nowIso();
    const nextServerAnswerId =
      serverAnswerId === undefined ? row.server_id ?? null : serverAnswerId;

    const mergedPayload = {
      ...payload,
      questionId: payload.questionId ?? normalizedQuestionId,
      syncStatus: normalizedStatus,
      syncError,
      serverAnswerId: nextServerAnswerId,
      updatedAt: timestamp,
    };

    await db.runAsync(
      `UPDATE checklist_answers
          SET payload = ?,
              server_id = ?,
              pending_sync = ?,
              synced_at = ?,
              updated_at = ?,
              sync_status = ?,
              sync_error = ?
        WHERE checklist_id = ? AND question_id = ?;`,
      [
        JSON.stringify(mergedPayload),
        nextServerAnswerId,
        normalizedStatus === CHECKLIST_SYNC_STATUS.SYNCED ? 0 : 1,
        normalizedStatus === CHECKLIST_SYNC_STATUS.SYNCED ? timestamp : null,
        timestamp,
        normalizedStatus,
        syncError,
        sessionId,
        normalizedQuestionId,
      ]
    );
  });

  const updated = await fetchSession(sessionId);
  logSessionStore("answer-sync-status", {
    sessionId,
    questionId: normalizedQuestionId,
    syncStatus: normalizedStatus,
    hasError: Boolean(syncError),
    serverAnswerId: serverAnswerId ?? null,
  });
  notifySubscribers();
  return updated;
};

const markAnswerSyncing = async (sessionId, questionId) => {
  return updateAnswerSyncStatus(sessionId, questionId, {
    syncStatus: CHECKLIST_SYNC_STATUS.SYNCING,
    syncError: null,
  });
};

const markAnswerSynced = async (sessionId, questionId, { serverAnswerId } = {}) => {
  return updateAnswerSyncStatus(sessionId, questionId, {
    syncStatus: CHECKLIST_SYNC_STATUS.SYNCED,
    syncError: null,
    serverAnswerId,
  });
};

const markAnswerError = async (sessionId, questionId, error) => {
  return updateAnswerSyncStatus(sessionId, questionId, {
    syncStatus: CHECKLIST_SYNC_STATUS.ERROR,
    syncError: extractErrorMessage(error),
  });
};

const updateChecklistSyncState = async (
  sessionId,
  {
    status,
    syncStatus,
    syncError = null,
    checklistId,
    routeId,
    pendingSync,
    resolvedAt,
    extraPayload = {},
  } = {}
) => {
  await ensureInitialized();
  if (!sessionId) return null;

  await runInTransaction(async (db) => {
    const row = await db.getFirstAsync("SELECT * FROM checklists WHERE id = ?;", [
      sessionId,
    ]);
    if (!row) return;

    const payload = parseJson(row.payload, {});
    const timestamp = nowIso();

    const nextChecklistId =
      checklistId ?? payload.serverChecklistId ?? payload.checklistId ?? row.server_id ?? null;
    const nextRouteId = routeId ?? payload.serverRouteId ?? payload.routeId ?? null;

    const mergedPayload = {
      ...payload,
      ...extraPayload,
      id: sessionId,
      status: status || payload.status || "pending",
      updatedAt: timestamp,
      serverChecklistId: nextChecklistId,
      checklistId: nextChecklistId,
      serverRouteId: nextRouteId,
      routeId: nextRouteId,
      syncStatus: normalizeRowSyncStatus(
        syncStatus,
        normalizeRowSyncStatus(
          row.sync_status,
          inferSyncStatusFromPendingFlag(row.pending_sync)
        )
      ),
      syncError,
    };

    if (resolvedAt !== undefined) {
      mergedPayload.resolvedAt = resolvedAt;
    }

    const normalizedSyncStatus = normalizeRowSyncStatus(
      syncStatus,
      mergedPayload.syncStatus
    );
    const nextPendingSync =
      pendingSync !== undefined
        ? pendingSync
          ? 1
          : 0
        : normalizedSyncStatus === CHECKLIST_SYNC_STATUS.SYNCED
        ? 0
        : 1;

    await db.runAsync(
      `UPDATE checklists
          SET server_id = ?,
              payload = ?,
              pending_sync = ?,
              synced_at = ?,
              updated_at = ?,
              sync_status = ?,
              sync_error = ?
        WHERE id = ?;`,
      [
        nextChecklistId,
        JSON.stringify(mergedPayload),
        nextPendingSync,
        normalizedSyncStatus === CHECKLIST_SYNC_STATUS.SYNCED
          ? row.synced_at || timestamp
          : null,
        timestamp,
        normalizedSyncStatus,
        syncError,
        sessionId,
      ]
    );
  });

  const updated = await fetchSession(sessionId);
  logSessionStore("checklist-sync-state", {
    sessionId,
    status: updated?.status || status || null,
    syncStatus: updated?.syncStatus || syncStatus || null,
    checklistId: updated?.serverChecklistId || checklistId || null,
    routeId: updated?.serverRouteId || routeId || null,
    pendingSync,
    hasError: Boolean(updated?.syncError || syncError),
  });
  notifySubscribers();
  return updated;
};

const markChecklistCreationSyncing = async (sessionId) => {
  const existing = await getSession(sessionId);
  if (!existing) return null;
  if (existing.serverChecklistId != null) {
    return existing;
  }

  return updateChecklistSyncState(sessionId, {
    status: "syncing",
    syncStatus: CHECKLIST_SYNC_STATUS.SYNCING,
    syncError: null,
    pendingSync: true,
  });
};

const markChecklistCreationSynced = async (
  sessionId,
  { checklistId, routeId } = {}
) => {
  return updateChecklistSyncState(sessionId, {
    status: "created",
    syncStatus: CHECKLIST_SYNC_STATUS.SYNCED,
    syncError: null,
    checklistId,
    routeId,
    pendingSync: false,
  });
};

const markChecklistCreationError = async (sessionId, error) => {
  return updateChecklistSyncState(sessionId, {
    status: "pending",
    syncStatus: CHECKLIST_SYNC_STATUS.ERROR,
    syncError: extractErrorMessage(error),
    pendingSync: true,
  });
};

const markSessionSynced = async (sessionId, { checklistId, routeId } = {}) => {
  return updateChecklistSyncState(sessionId, {
    status: "synced",
    syncStatus: CHECKLIST_SYNC_STATUS.SYNCED,
    syncError: null,
    checklistId,
    routeId,
    pendingSync: false,
    resolvedAt: nowIso(),
  });
};

const markSessionSyncError = async (sessionId, error) => {
  const session = await getSession(sessionId);
  if (!session) return null;

  const hasChecklistId = session.serverChecklistId != null;
  const nextSyncStatus = hasChecklistId
    ? CHECKLIST_SYNC_STATUS.SYNCED
    : CHECKLIST_SYNC_STATUS.ERROR;

  return updateChecklistSyncState(sessionId, {
    status: "pending",
    syncStatus: nextSyncStatus,
    syncError: extractErrorMessage(error),
    pendingSync: nextSyncStatus !== CHECKLIST_SYNC_STATUS.SYNCED,
  });
};

const markSessionNeedsReview = async (sessionId, error) => {
  return updateChecklistSyncState(sessionId, {
    status: "needs_review",
    syncStatus: CHECKLIST_SYNC_STATUS.ERROR,
    syncError: extractErrorMessage(error),
    pendingSync: true,
  });
};

const subscribe = (listener) => {
  if (typeof listener !== "function") {
    return () => {};
  }

  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const sessionStore = {
  createSession,
  updateSession,
  resolveSession,
  removeSession,
  getSession,
  listSessions,
  listPendingSyncSessions,
  findSessionByRouteId,
  findSessionByQueueEntryId,
  ensureRouteSession,
  linkQueueEntry,
  saveResponse,
  clearResponses,
  listPendingResponses,
  countPendingResponses,
  hasPendingResponses,
  markAnswerSyncing,
  markAnswerSynced,
  markAnswerError,
  markChecklistCreationSyncing,
  markChecklistCreationSynced,
  markChecklistCreationError,
  markSessionSynced,
  markSessionSyncError,
  markSessionNeedsReview,
  subscribe,
};

export default sessionStore;
