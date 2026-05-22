import axios from 'axios';

export const SYNC_QUEUE_STATUS = Object.freeze({
  PENDING: 'pending',
  FAILED: 'failed',
});

const MUTATION_METHODS = new Set(['post', 'put', 'patch', 'delete']);
const EXCLUDED_ENDPOINT_PATTERNS = [/\/login(\/|$)/i, /\/health(\/|$)/i];
const QUEUE_ORDER_STATUSES = [SYNC_QUEUE_STATUS.PENDING, SYNC_QUEUE_STATUS.FAILED];
const MONITOR_POLL_MS = 15000;
const logSyncQueue = (event, details = {}) => {
  console.log(`[sync-queue:${event}]`, details);
};

let processingPromise = null;
let monitorStarted = false;
let networkSubscription = null;
let networkPollInterval = null;
let offlineQueueBypassDepth = 0;
let apiBaseUrl = null;
let NetworkModule = null;
let secureStorageModule = undefined;
let databaseModule = undefined;

try {
  // eslint-disable-next-line global-require
  NetworkModule = require('expo-network');
  if (NetworkModule && NetworkModule.default) {
    NetworkModule = NetworkModule.default;
  }
} catch (error) {
  NetworkModule = null;
}

const getSecureStorage = () => {
  if (secureStorageModule !== undefined) {
    return secureStorageModule;
  }

  try {
    // eslint-disable-next-line global-require
    const imported = require('../../utils/secureStorage');
    secureStorageModule = imported?.default || imported || null;
  } catch (error) {
    secureStorageModule = null;
  }

  return secureStorageModule;
};

const getAuthToken = async () => {
  const secureStorage = getSecureStorage();
  if (!secureStorage?.getItemAsync) {
    return null;
  }

  try {
    return await secureStorage.getItemAsync('token');
  } catch (error) {
    return null;
  }
};

const getDatabaseModule = () => {
  if (databaseModule !== undefined) {
    return databaseModule;
  }

  try {
    // eslint-disable-next-line global-require
    const imported = require('../storage/database');
    const normalized = imported?.default || imported || {};
    databaseModule = {
      getDatabase: imported?.getDatabase || normalized.getDatabase,
      nowIso: imported?.nowIso || normalized.nowIso,
    };
  } catch (error) {
    databaseModule = null;
  }

  return databaseModule;
};

const ensureDatabaseAvailable = () => {
  const moduleRef = getDatabaseModule();
  if (!moduleRef?.getDatabase) {
    throw new Error('SQLite database module is unavailable.');
  }
  return moduleRef;
};

const getDatabaseInstance = async () => {
  const moduleRef = ensureDatabaseAvailable();
  return moduleRef.getDatabase();
};

const getNowIso = () => {
  const moduleRef = getDatabaseModule();
  if (typeof moduleRef?.nowIso === 'function') {
    return moduleRef.nowIso();
  }
  return new Date().toISOString();
};

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const normalizeMethod = (value) => String(value || 'get').trim().toLowerCase();

const withLeadingSlash = (value) => {
  if (!value) return '/';
  return value.startsWith('/') ? value : `/${value}`;
};

const resolveEndpointPath = (url) => {
  if (!url) return '/';

  if (typeof url !== 'string') {
    return '/';
  }

  const trimmed = url.trim();
  if (!trimmed) return '/';

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.pathname || '/'}${parsed.search || ''}`;
    } catch {
      return withLeadingSlash(trimmed);
    }
  }

  return withLeadingSlash(trimmed);
};

const getEndpointPathOnly = (endpoint) => {
  const normalized = resolveEndpointPath(endpoint);
  const queryIndex = normalized.indexOf('?');
  if (queryIndex < 0) return normalized;
  return normalized.slice(0, queryIndex);
};

const isQueueCandidateMethod = (method) => MUTATION_METHODS.has(normalizeMethod(method));

const isQueueCandidateEndpoint = (endpoint) => {
  const pathOnly = getEndpointPathOnly(endpoint);
  return !EXCLUDED_ENDPOINT_PATTERNS.some((pattern) => pattern.test(pathOnly));
};

const createQueueId = () =>
  `syncq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const createUuidLike = () => {
  if (globalThis?.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  const randomHex = (size) =>
    Array.from({ length: size }, () => Math.floor(Math.random() * 16).toString(16)).join('');

  return `${randomHex(8)}-${randomHex(4)}-4${randomHex(3)}-a${randomHex(3)}-${randomHex(12)}`;
};

const truncateError = (value, maxLength = 800) => {
  const message = String(value || 'Falha de sincronizacao.').trim();
  if (message.length <= maxLength) return message;
  return `${message.slice(0, maxLength - 3)}...`;
};

const cloneSerializable = (value, fallback = null) => {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
};

const isFormDataLike = (value) => {
  if (!value || typeof value !== 'object') return false;
  if (typeof FormData !== 'undefined' && value instanceof FormData) {
    return true;
  }
  return Array.isArray(value._parts);
};

const normalizeHeaderName = (name) => String(name || '').trim().toLowerCase();

const serializeHeaders = (headers = {}) => {
  if (!headers || typeof headers !== 'object') return {};

  const result = {};
  Object.entries(headers).forEach(([name, value]) => {
    const normalizedName = normalizeHeaderName(name);
    if (!normalizedName) return;
    if (normalizedName === 'authorization') return;
    if (normalizedName === 'content-length') return;
    if (value === undefined || value === null || value === '') return;
    result[name] = value;
  });

  return result;
};

const serializeFormValue = (value) => {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (isPlainObject(value)) {
    if (typeof value.uri === 'string' && value.uri.trim()) {
      return {
        __file: true,
        uri: value.uri,
        name: value.name || 'upload.bin',
        type: value.type || value.mimeType || 'application/octet-stream',
      };
    }

    return cloneSerializable(value, null);
  }

  return cloneSerializable(value, String(value));
};

const serializeBody = (data) => {
  if (isFormDataLike(data)) {
    const parts = Array.isArray(data._parts) ? data._parts : [];
    return {
      kind: 'form-data',
      value: parts.map((item) => {
        if (!Array.isArray(item) || item.length < 2) {
          return null;
        }

        return [String(item[0]), serializeFormValue(item[1])];
      }).filter(Boolean),
    };
  }

  if (typeof data === 'string') {
    const text = data;
    try {
      return {
        kind: 'json',
        value: JSON.parse(text),
      };
    } catch {
      return {
        kind: 'text',
        value: text,
      };
    }
  }

  if (data === undefined || data === null) {
    return {
      kind: 'empty',
      value: null,
    };
  }

  return {
    kind: 'json',
    value: cloneSerializable(data, null),
  };
};

const deserializeFormValue = (value) => {
  if (value === undefined || value === null) {
    return '';
  }

  if (isPlainObject(value) && value.__file && typeof value.uri === 'string') {
    return {
      uri: value.uri,
      name: value.name || 'upload.bin',
      type: value.type || 'application/octet-stream',
    };
  }

  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);

  if (isPlainObject(value)) {
    return JSON.stringify(value);
  }

  return String(value);
};

const deserializeBody = (serialized) => {
  if (!serialized || typeof serialized !== 'object') {
    return undefined;
  }

  const kind = String(serialized.kind || '').toLowerCase();
  if (kind === 'form-data') {
    const form = new FormData();
    const parts = Array.isArray(serialized.value) ? serialized.value : [];
    parts.forEach((item) => {
      if (!Array.isArray(item) || item.length < 2) return;
      const [key, value] = item;
      form.append(String(key), deserializeFormValue(value));
    });
    return form;
  }

  if (kind === 'empty') {
    return undefined;
  }

  return serialized.value;
};

const parseSyncPushItem = (item) => {
  if (!item) return null;
  if (typeof item === 'string') {
    try {
      return JSON.parse(item);
    } catch {
      return null;
    }
  }
  if (typeof item === 'object') return item;
  return null;
};

const findClientUuidInArray = (list) => {
  if (!Array.isArray(list)) return null;
  for (const rawItem of list) {
    const item = parseSyncPushItem(rawItem);
    if (!item || typeof item !== 'object') continue;
    const uuid = item.client_uuid || item.clientUuid || item.uuid || null;
    if (uuid) {
      return String(uuid);
    }
  }
  return null;
};

const extractClientUuidFromBody = (body) => {
  if (!body || typeof body !== 'object') return null;

  if (body.kind === 'form-data') {
    const parts = Array.isArray(body.value) ? body.value : [];
    const clientUuidPart = parts.find(
      (item) => Array.isArray(item) && String(item[0]).toLowerCase() === 'client_uuid'
    );
    return clientUuidPart ? String(clientUuidPart[1]) : null;
  }

  if (body.kind !== 'json' || !isPlainObject(body.value)) {
    return null;
  }

  const payload = body.value;

  if (payload.client_uuid || payload.clientUuid || payload.uuid) {
    return String(payload.client_uuid || payload.clientUuid || payload.uuid);
  }

  const fromChecklist = findClientUuidInArray(payload.checklists);
  if (fromChecklist) return fromChecklist;

  const fromAnswers = findClientUuidInArray(payload.checklist_answers);
  if (fromAnswers) return fromAnswers;

  const fromRoutes = findClientUuidInArray(payload.routes);
  if (fromRoutes) return fromRoutes;

  const fromExpenses = findClientUuidInArray(payload.expenses);
  if (fromExpenses) return fromExpenses;

  const fromRefuels = findClientUuidInArray(payload.refuels);
  if (fromRefuels) return fromRefuels;

  return null;
};

const ensureClientUuidInBody = (endpoint, body, idempotencyKey) => {
  if (!body || !idempotencyKey) return;

  const path = getEndpointPathOnly(endpoint).toLowerCase();
  const idempotentSyncEndpoints = new Set([
    '/sync/push/checklists',
    '/sync/push/routes',
  ]);

  if (!idempotentSyncEndpoints.has(path)) {
    return;
  }

  if (body.kind === 'json' && isPlainObject(body.value)) {
    if (!body.value.client_uuid) {
      body.value.client_uuid = idempotencyKey;
    }
    return;
  }

  if (body.kind === 'form-data') {
    const parts = Array.isArray(body.value) ? body.value : [];
    const hasClientUuid = parts.some(
      (item) => Array.isArray(item) && String(item[0]).toLowerCase() === 'client_uuid'
    );

    if (!hasClientUuid) {
      parts.push(['client_uuid', idempotencyKey]);
    }
    body.value = parts;
  }
};

const isNetworkError = (error) => {
  if (!error) return false;
  if (error.response) return false;

  const code = String(error.code || '').toLowerCase();
  if (
    code === 'err_network' ||
    code === 'network_error' ||
    code === 'enetwork' ||
    code === 'ehostunreach' ||
    code === 'enotfound' ||
    code === 'econnaborted' ||
    code === 'etimedout'
  ) {
    return true;
  }

  const message = String(error.message || '').toLowerCase();
  return (
    message.includes('network error') ||
    message.includes('network request failed') ||
    message.includes('internet') ||
    message.includes('timeout') ||
    message.includes('failed to fetch')
  );
};

const isOfflineState = (state) => {
  if (!state || typeof state !== 'object') return false;

  if (state.isConnected === false) return true;
  if (state.isInternetReachable === false) return true;

  return false;
};

const extractErrorMessage = (error) => {
  if (!error) return 'Falha de sincronizacao.';
  if (error.response?.data?.message) return String(error.response.data.message);
  if (error.response?.data?.error) return String(error.response.data.error);
  if (typeof error.message === 'string') return error.message;
  return 'Falha de sincronizacao.';
};

const mapQueueRow = (row) => {
  if (!row) return null;

  let payload = {};
  try {
    payload = JSON.parse(row.payload || '{}') || {};
  } catch {
    payload = {};
  }

  return {
    id: row.id,
    endpoint: row.endpoint,
    method: normalizeMethod(row.method),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    idempotencyKey: row.idempotency_key || null,
    attempts: Number(row.attempts || 0),
    lastError: row.last_error || null,
    payload,
  };
};

const fetchQueueRows = async ({ statuses = QUEUE_ORDER_STATUSES } = {}) => {
  const db = await getDatabaseInstance();
  const uniqueStatuses = Array.from(new Set(statuses.filter(Boolean)));
  if (!uniqueStatuses.length) {
    return [];
  }

  const placeholders = uniqueStatuses.map(() => '?').join(', ');
  const rows = await db.getAllAsync(
    `SELECT * FROM sync_queue
      WHERE status IN (${placeholders})
      ORDER BY created_at ASC, id ASC;`,
    uniqueStatuses
  );

  return rows.map(mapQueueRow).filter(Boolean);
};

const updateQueueFailure = async (id, error) => {
  if (!id) return;
  const db = await getDatabaseInstance();
  const updatedAt = getNowIso();
  const message = truncateError(extractErrorMessage(error));

  await db.runAsync(
    `UPDATE sync_queue
        SET status = ?,
            attempts = attempts + 1,
            last_error = ?,
            updated_at = ?
      WHERE id = ?;`,
    [SYNC_QUEUE_STATUS.FAILED, message, updatedAt, id]
  );
};

const removeQueueItem = async (id) => {
  if (!id) return;
  const db = await getDatabaseInstance();
  await db.runAsync('DELETE FROM sync_queue WHERE id = ?;', [id]);
};

const findExistingPendingByIdempotency = async ({ endpoint, method, idempotencyKey }) => {
  if (!endpoint || !method || !idempotencyKey) {
    return null;
  }

  const db = await getDatabaseInstance();
  const row = await db.getFirstAsync(
    `SELECT * FROM sync_queue
      WHERE endpoint = ?
        AND method = ?
        AND idempotency_key = ?
        AND status IN (?, ?)
      ORDER BY created_at ASC
      LIMIT 1;`,
    [endpoint, method, idempotencyKey, SYNC_QUEUE_STATUS.PENDING, SYNC_QUEUE_STATUS.FAILED]
  );

  return mapQueueRow(row);
};

const toQueuePayload = (config, idempotencyKey) => {
  const serializedBody = serializeBody(config?.data);
  ensureClientUuidInBody(config?.url, serializedBody, idempotencyKey);

  return {
    body: serializedBody,
    params: cloneSerializable(config?.params, null),
    headers: serializeHeaders(config?.headers || {}),
    timeout: Number.isFinite(config?.timeout) ? Number(config.timeout) : null,
    queued_from: 'axios-interceptor',
  };
};

const shouldStopProcessingAfterFailure = (error) => {
  if (!error) return true;
  if (isNetworkError(error)) return true;

  const status = Number(error?.response?.status || 0);
  if (!status) return true;

  if (status === 401 || status === 403) return true;
  if (status >= 500) return false;
  if (status === 408 || status === 429) return false;

  return false;
};

const resolveRequestBaseUrl = (baseURL) => {
  if (typeof baseURL === 'string' && baseURL.trim()) {
    return baseURL.trim();
  }

  if (typeof apiBaseUrl === 'string' && apiBaseUrl.trim()) {
    return apiBaseUrl.trim();
  }

  return undefined;
};

const replayQueueItem = async (entry, { baseURL } = {}) => {
  if (!entry?.id) return null;

  const payload = entry.payload || {};
  const replayBody = deserializeBody(payload.body);
  const headers = {
    ...(isPlainObject(payload.headers) ? payload.headers : {}),
    'X-Offline-Queue-Replay': '1',
  };

  if (entry.idempotencyKey) {
    headers['X-Idempotency-Key'] = entry.idempotencyKey;
    headers['X-Client-UUID'] = entry.idempotencyKey;
  }

  const token = await getAuthToken();
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  const requestBaseURL = resolveRequestBaseUrl(baseURL);

  return axios({
    method: entry.method,
    url: entry.endpoint,
    baseURL: requestBaseURL,
    data: replayBody,
    params: payload.params || undefined,
    headers,
    timeout: Number.isFinite(payload.timeout) ? Number(payload.timeout) : undefined,
    offlineQueue: {
      skip: true,
      replay: true,
    },
  });
};

export async function isDeviceOnline() {
  if (!NetworkModule?.getNetworkStateAsync) {
    return false;
  }

  try {
    const state = await NetworkModule.getNetworkStateAsync();
    return !isOfflineState(state);
  } catch {
    return false;
  }
}

export async function shouldQueueAxiosError(error) {
  const config = error?.config;
  if (!config) return false;
  if (config?.offlineQueue?.skip) return false;
  if (isOfflineQueueBypassed()) return false;

  if (!isQueueCandidateMethod(config.method)) return false;

  const endpoint = resolveEndpointPath(config.url);
  if (!isQueueCandidateEndpoint(endpoint)) return false;

  if (!isNetworkError(error)) return false;

  const online = await isDeviceOnline();
  logSyncQueue('should-queue-network-error', {
    endpoint,
    method: normalizeMethod(config.method),
    online,
    debugTraceId: config.debugTraceId || null,
    message: error?.message || null,
  });
  return !online;
}

export async function enqueueFailedRequest(config) {
  if (!config) return null;

  const method = normalizeMethod(config.method);
  const endpoint = resolveEndpointPath(config.url);

  if (!isQueueCandidateMethod(method)) return null;
  if (!isQueueCandidateEndpoint(endpoint)) return null;

  const provisionalId = createQueueId();
  const provisionalBody = serializeBody(config.data);
  const extractedClientUuid = extractClientUuidFromBody(provisionalBody);
  const idempotencyKey = extractedClientUuid || createUuidLike();

  const duplicate = await findExistingPendingByIdempotency({
    endpoint,
    method,
    idempotencyKey,
  });

  if (duplicate) {
    logSyncQueue('enqueue-deduplicated', {
      id: duplicate.id,
      endpoint,
      method,
      idempotencyKey,
      debugTraceId: config.debugTraceId || null,
    });
    return {
      ...duplicate,
      deduplicated: true,
    };
  }

  const id = provisionalId;
  const createdAt = getNowIso();
  const updatedAt = createdAt;
  const payload = toQueuePayload(
    {
      ...config,
      url: endpoint,
      data: provisionalBody.kind === 'json' ? provisionalBody.value : config.data,
    },
    idempotencyKey
  );

  const db = await getDatabaseInstance();
  await db.runAsync(
    `INSERT INTO sync_queue (
       id,
       payload,
       endpoint,
       method,
       status,
       created_at,
       updated_at,
       idempotency_key,
       attempts,
       last_error
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      id,
      JSON.stringify(payload),
      endpoint,
      method,
      SYNC_QUEUE_STATUS.PENDING,
      createdAt,
      updatedAt,
      idempotencyKey,
      0,
      null,
    ]
  );

  logSyncQueue('enqueued', {
    id,
    endpoint,
    method,
    idempotencyKey,
    debugTraceId: config.debugTraceId || null,
    bodyKind: payload.body?.kind || null,
  });
  return {
    id,
    endpoint,
    method,
    status: SYNC_QUEUE_STATUS.PENDING,
    createdAt,
    updatedAt,
    idempotencyKey,
    attempts: 0,
    lastError: null,
    payload,
  };
}

export async function processQueue(options = {}) {
  if (processingPromise) {
    logSyncQueue('process-reuse-running-promise');
    return processingPromise;
  }

  processingPromise = (async () => {
    const { baseURL } = options;
    const rows = await fetchQueueRows();
    const results = [];
    logSyncQueue('process-start', {
      rows: rows.length,
      baseURL: baseURL || apiBaseUrl || null,
    });

    for (const entry of rows) {
      if (!entry?.id) continue;

      const online = await isDeviceOnline();
      if (!online) {
        logSyncQueue('process-stop-offline', {
          entryId: entry.id,
          endpoint: entry.endpoint,
        });
        break;
      }

      try {
        logSyncQueue('replay-request', {
          entryId: entry.id,
          endpoint: entry.endpoint,
          method: entry.method,
          attempts: entry.attempts,
          idempotencyKey: entry.idempotencyKey || null,
        });
        // Keep replay isolated from axios interceptor queueing.
        // eslint-disable-next-line no-await-in-loop
        await runWithOfflineQueueBypass(() => replayQueueItem(entry, { baseURL }));
        // eslint-disable-next-line no-await-in-loop
        await removeQueueItem(entry.id);
        logSyncQueue('replay-sent', {
          entryId: entry.id,
          endpoint: entry.endpoint,
        });
        results.push({ id: entry.id, status: 'sent' });
      } catch (error) {
        // eslint-disable-next-line no-await-in-loop
        await updateQueueFailure(entry.id, error);
        logSyncQueue('replay-failed', {
          entryId: entry.id,
          endpoint: entry.endpoint,
          message: error?.message || null,
          status: error?.response?.status || null,
        });
        results.push({ id: entry.id, status: SYNC_QUEUE_STATUS.FAILED, error });

        if (shouldStopProcessingAfterFailure(error)) {
          logSyncQueue('process-stop-after-failure', {
            entryId: entry.id,
            endpoint: entry.endpoint,
          });
          break;
        }
      }
    }

    logSyncQueue('process-finished', {
      results: results.map((result) => ({
        id: result.id,
        status: result.status,
        message: result.error?.message || null,
        responseStatus: result.error?.response?.status || null,
      })),
    });
    return results;
  })().finally(() => {
    processingPromise = null;
  });

  return processingPromise;
}

const normalizeListener = (subscription) => {
  if (!subscription) return null;

  if (typeof subscription === 'function') {
    return subscription;
  }

  if (typeof subscription.remove === 'function') {
    return () => subscription.remove();
  }

  return null;
};

export function setQueueBaseUrl(baseURL) {
  apiBaseUrl = typeof baseURL === 'string' ? baseURL : null;
}

export function isOfflineQueueBypassed() {
  return offlineQueueBypassDepth > 0;
}

export async function runWithOfflineQueueBypass(handler) {
  offlineQueueBypassDepth += 1;
  try {
    return await handler();
  } finally {
    offlineQueueBypassDepth = Math.max(0, offlineQueueBypassDepth - 1);
  }
}

export function startSyncQueueMonitor(options = {}) {
  if (monitorStarted) {
    return stopSyncQueueMonitor;
  }

  monitorStarted = true;
  const { baseURL } = options;
  setQueueBaseUrl(baseURL);

  const handleOnlineState = async (state) => {
    if (isOfflineState(state)) {
      return;
    }

    try {
      await processQueue({ baseURL });
    } catch (error) {
      console.warn('Falha ao processar sync_queue ao reconectar', error);
    }
  };

  if (typeof NetworkModule?.addNetworkStateListener === 'function') {
    const subscription = NetworkModule.addNetworkStateListener(handleOnlineState);
    networkSubscription = normalizeListener(subscription);
  }

  networkPollInterval = setInterval(async () => {
    try {
      if (!NetworkModule?.getNetworkStateAsync) return;
      const state = await NetworkModule.getNetworkStateAsync();
      await handleOnlineState(state);
    } catch (error) {
      console.warn('Falha ao verificar conectividade para sync_queue', error);
    }
  }, MONITOR_POLL_MS);

  if (NetworkModule?.getNetworkStateAsync) {
    NetworkModule.getNetworkStateAsync()
      .then((state) => handleOnlineState(state))
      .catch((error) => {
        console.warn('Falha no bootstrap da sync_queue', error);
      });
  }

  return stopSyncQueueMonitor;
}

export function stopSyncQueueMonitor() {
  if (typeof networkSubscription === 'function') {
    try {
      networkSubscription();
    } catch (error) {
      console.warn('Falha ao encerrar listener do sync_queue', error);
    }
  }
  networkSubscription = null;

  if (networkPollInterval) {
    clearInterval(networkPollInterval);
  }
  networkPollInterval = null;

  monitorStarted = false;
}

export async function getQueueSnapshot() {
  return fetchQueueRows();
}

const syncQueueService = {
  SYNC_QUEUE_STATUS,
  enqueueFailedRequest,
  processQueue,
  shouldQueueAxiosError,
  isDeviceOnline,
  setQueueBaseUrl,
  startSyncQueueMonitor,
  stopSyncQueueMonitor,
  getQueueSnapshot,
  runWithOfflineQueueBypass,
  isOfflineQueueBypassed,
};

export default syncQueueService;
