import { cloneQueueState, readOutboxState, writeOutboxState } from './storage';
import { OUTBOX_TYPES, createEmptyOutboxState } from './schema';
import syncQueueService from '../syncQueue/syncQueueService';

const listeners = new Set();
const processors = new Map();

let state = null;
let loadPromise = null;
let lock = Promise.resolve();

const nowIso = () => new Date().toISOString();
const logOutbox = (...args) => console.log('[Outbox]', ...args);

const summarizeEntry = (entry) => ({
  id: entry?.id || null,
  type: entry?.type || null,
  status: entry?.status || null,
  operation: entry?.meta?.operation || entry?.meta?.force || null,
  traceId: entry?.meta?.traceId || null,
  attempts: entry?.attempts || 0,
  payloadKeys: Object.keys(entry?.payload || {}),
  metaKeys: Object.keys(entry?.meta || {}),
  attachments: Array.isArray(entry?.attachments) ? entry.attachments.length : 0,
  answers: Array.isArray(entry?.payload?.answers) ? entry.payload.answers.length : 0,
  checklistId: entry?.payload?.checklistId || entry?.meta?.checklistId || null,
  localSessionId: entry?.meta?.localSessionId || entry?.meta?.clientChecklistId || null,
});

const isFatalError = (error) => {
  if (!error) return false;
  if (error.response && error.response.status) {
    const { status } = error.response;
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
      return true;
    }
  }
  return false;
};

const shouldPersistAfterFailure = (error) => !isFatalError(error);

const ensureLoaded = async () => {
  if (state) {
    return state;
  }
  if (!loadPromise) {
    loadPromise = readOutboxState().then((loaded) => {
      state = loaded;
      loadPromise = null;
      return state;
    });
  }
  return loadPromise;
};

const emit = () => {
  const snapshot = cloneQueueState(state);
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (error) {
      console.warn('Outbox listener failed', error);
    }
  });
};

const runExclusive = (fn) => {
  const execution = lock.then(async () => {
    await ensureLoaded();
    const result = await fn();
    return result;
  });

  lock = execution
    .then(() => undefined)
    .catch(() => undefined);

  return execution;
};

const getQueue = (type) => {
  if (!state?.queues?.[type]) {
    state.queues[type] = [];
  }
  return state.queues[type];
};

const findEntry = (type, entryId) => {
  const queue = getQueue(type);
  return queue.find((item) => item.id === entryId);
};

const createEntry = (type, data = {}) => {
  const id = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
  const timestamp = nowIso();
  return {
    id,
    type,
    status: 'pending',
    payload: data.payload ?? {},
    attachments: Array.isArray(data.attachments) ? data.attachments : [],
    meta: data.meta ?? {},
    attempts: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    lastAttemptAt: null,
    completedAt: null,
    lastError: null,
  };
};

const persistAndEmit = async () => {
  state = await writeOutboxState(state || createEmptyOutboxState());
  emit();
};

const markSending = (type, entryId) => {
  const entry = findEntry(type, entryId);
  if (!entry) return null;
  entry.status = 'sending';
  entry.attempts = (entry.attempts || 0) + 1;
  entry.lastAttemptAt = nowIso();
  entry.updatedAt = entry.lastAttemptAt;
  entry.lastError = null;
  return entry;
};

const markSent = (type, entryId) => {
  const entry = findEntry(type, entryId);
  if (!entry) return null;
  entry.status = 'sent';
  entry.completedAt = nowIso();
  entry.updatedAt = entry.completedAt;
  entry.lastError = null;
  return entry;
};

const markError = (type, entryId, message) => {
  const entry = findEntry(type, entryId);
  if (!entry) return null;
  entry.status = 'error';
  entry.lastError = message || 'Falha ao enviar.';
  entry.updatedAt = nowIso();
  return entry;
};

const cloneEntry = (entry) => JSON.parse(JSON.stringify(entry));

const cloneEntryList = (entries = []) => entries.map((entry) => cloneEntry(entry));

const extractErrorMessage = (error) => {
  if (!error) return 'Erro desconhecido.';
  if (error.response?.data?.message) return error.response.data.message;
  if (error.response?.data?.error) return error.response.data.error;
  if (typeof error.message === 'string') return error.message;
  return 'Falha ao enviar dados.';
};

const isPlainObject = (value) => value && typeof value === 'object' && !Array.isArray(value);

const applyEntryPatch = (entry, { payloadPatch, metaPatch, attachmentsPatch } = {}) => {
  if (!entry) return;
  if (isPlainObject(payloadPatch)) {
    entry.payload = { ...(entry.payload || {}), ...payloadPatch };
  }
  if (isPlainObject(metaPatch)) {
    entry.meta = { ...(entry.meta || {}), ...metaPatch };
  }
  if (Array.isArray(attachmentsPatch)) {
    entry.attachments = attachmentsPatch.map((attachment) => ({ ...attachment }));
  }
};

const normalizeProcessorResult = (result) => {
  if (!isPlainObject(result)) {
    return { status: 'sent', message: null, payloadPatch: null, metaPatch: null, attachmentsPatch: null };
  }

  const statusValue = typeof result.status === 'string' ? result.status.toLowerCase() : null;
  const deferred = result.deferred === true || result.status === 'pending';
  const message = typeof result.message === 'string' ? result.message : null;
  const payloadPatch = isPlainObject(result.payloadPatch)
    ? result.payloadPatch
    : isPlainObject(result.payload)
    ? result.payload
    : null;
  const metaPatch = isPlainObject(result.metaPatch)
    ? result.metaPatch
    : isPlainObject(result.meta)
    ? result.meta
    : null;
  const attachmentsPatch = Array.isArray(result.attachmentsPatch)
    ? result.attachmentsPatch
    : Array.isArray(result.attachments)
    ? result.attachments
    : null;

  if (statusValue === 'error') {
    return { status: 'error', message: message || 'Falha ao processar entrada.', payloadPatch, metaPatch, attachmentsPatch };
  }

  if (deferred || statusValue === 'pending') {
    return { status: 'pending', message: message || null, payloadPatch, metaPatch, attachmentsPatch };
  }

  return { status: 'sent', message: message || null, payloadPatch, metaPatch, attachmentsPatch };
};

async function processEntry(type, entryId) {
  const processor = processors.get(type);
  logOutbox('processEntry requested', { type, entryId, hasProcessor: Boolean(processor) });
  if (!processor) {
    await runExclusive(async () => {
      const entry = findEntry(type, entryId);
      if (entry) {
        entry.status = 'error';
        entry.lastError = 'Nenhum processador registrado para este formulário.';
        entry.updatedAt = nowIso();
        await persistAndEmit();
        logOutbox('processEntry failed before processor', summarizeEntry(entry));
      }
    });
    throw new Error(`Nenhum processador registrado para o tipo ${type}`);
  }

  let snapshot;

  await runExclusive(async () => {
    const entry = markSending(type, entryId);
    if (!entry) {
      snapshot = null;
      return;
    }
    snapshot = cloneEntry(entry);
    await persistAndEmit();
    logOutbox('entry marked sending', summarizeEntry(snapshot));
  });

  if (!snapshot) {
    logOutbox('processEntry skipped missing entry', { type, entryId });
    return null;
  }

  try {
    logOutbox('calling processor', summarizeEntry(snapshot));
    const processorResult = await syncQueueService.runWithOfflineQueueBypass(() =>
      processor(snapshot)
    );
    const normalizedResult = normalizeProcessorResult(processorResult);
    logOutbox('processor result', {
      entryId,
      type,
      status: normalizedResult.status,
      message: normalizedResult.message || null,
      payloadPatchKeys: normalizedResult.payloadPatch
        ? Object.keys(normalizedResult.payloadPatch)
        : [],
      metaPatchKeys: normalizedResult.metaPatch
        ? Object.keys(normalizedResult.metaPatch)
        : [],
    });

    if (normalizedResult.status === 'error') {
      const error = new Error(normalizedResult.message || 'Falha ao processar entrada.');
      error.isProcessorError = true;
      error.processorResult = normalizedResult;
      throw error;
    }

    if (normalizedResult.status === 'pending') {
      await runExclusive(async () => {
        const entry = findEntry(type, entryId);
        if (!entry) return;
        applyEntryPatch(entry, normalizedResult);
        entry.status = 'pending';
        entry.updatedAt = nowIso();
        if (normalizedResult.message) {
          entry.lastError = normalizedResult.message;
        }
        await persistAndEmit();
        logOutbox('entry deferred pending', summarizeEntry(entry));
      });
      return getEntry(type, entryId);
    }

    await runExclusive(async () => {
      const entry = markSent(type, entryId);
      if (!entry) return;
      applyEntryPatch(entry, normalizedResult);
      if (normalizedResult.message) {
        entry.lastError = normalizedResult.message;
      }
      await persistAndEmit();
      logOutbox('entry marked sent', summarizeEntry(entry));
    });
    return getEntry(type, entryId);
  } catch (error) {
    const message = extractErrorMessage(error);
    await runExclusive(async () => {
      const entry = markError(type, entryId, message);
      await persistAndEmit();
      logOutbox('entry marked error', {
        ...summarizeEntry(entry),
        message,
        responseStatus: error?.response?.status || null,
      });
    });
    throw error;
  }
}

async function getEntry(type, entryId) {
  await ensureLoaded();
  const entry = findEntry(type, entryId);
  return entry ? cloneEntry(entry) : null;
}

async function enqueue(type, data = {}, options = {}) {
  const { processImmediately = false } = options;
  if (!OUTBOX_TYPES[type]) {
    throw new Error(`Tipo de formulário desconhecido: ${type}`);
  }

  let entry;
  logOutbox('enqueue requested', {
    type,
    processImmediately,
    operation: data?.meta?.operation || data?.meta?.force || null,
    traceId: data?.meta?.traceId || null,
    payloadKeys: Object.keys(data?.payload || {}),
    metaKeys: Object.keys(data?.meta || {}),
    attachments: Array.isArray(data?.attachments) ? data.attachments.length : 0,
    answers: Array.isArray(data?.payload?.answers) ? data.payload.answers.length : 0,
  });
  await runExclusive(async () => {
    const queue = getQueue(type);
    const newEntry = createEntry(type, data);
    queue.push(newEntry);
    entry = cloneEntry(newEntry);
    await persistAndEmit();
    logOutbox('entry created', summarizeEntry(entry));
  });

  if (!processImmediately) {
    logOutbox('entry left pending', summarizeEntry(entry));
    return entry;
  }

  try {
    const processed = await processEntry(type, entry.id);
    logOutbox('enqueue immediate finished', summarizeEntry(processed || entry));
    return processed ?? (await getEntry(type, entry.id));
  } catch (error) {
    if (shouldPersistAfterFailure(error)) {
      logOutbox('enqueue immediate failed but entry persisted', {
        ...summarizeEntry(entry),
        message: extractErrorMessage(error),
        responseStatus: error?.response?.status || null,
      });
      return getEntry(type, entry.id);
    }
    await runExclusive(async () => {
      const queue = getQueue(type);
      const index = queue.findIndex((item) => item.id === entry.id);
      if (index >= 0) {
        queue.splice(index, 1);
        await persistAndEmit();
        logOutbox('entry removed after fatal failure', {
          ...summarizeEntry(entry),
          message: extractErrorMessage(error),
          responseStatus: error?.response?.status || null,
        });
      }
    });
    throw error;
  }
}

async function removeEntry(type, entryId) {
  await runExclusive(async () => {
    const queue = getQueue(type);
    const index = queue.findIndex((item) => item.id === entryId);
    if (index >= 0) {
      queue.splice(index, 1);
      await persistAndEmit();
    }
  });
}

async function flushType(type) {
  if (!OUTBOX_TYPES[type]) {
    return;
  }

  await runExclusive(async () => {
    const queue = getQueue(type);
    if (!queue.length) {
      return;
    }
    queue.splice(0, queue.length);
    await persistAndEmit();
  });
}

async function markPending(type, entryId) {
  await runExclusive(async () => {
    const entry = findEntry(type, entryId);
    if (!entry) return;
    entry.status = 'pending';
    entry.updatedAt = nowIso();
    entry.lastError = null;
    await persistAndEmit();
  });
}

async function processAll(options = {}) {
  const { types } = options;
  await ensureLoaded();
  const defaultTypes = ['fuel', 'expense', 'checklist', 'rda', 'authRevalidation'];
  const formTypes =
    Array.isArray(types) && types.length ? types : defaultTypes.filter((type) => OUTBOX_TYPES[type]);
  const results = [];
  logOutbox('processAll started', { types: formTypes });
  for (const type of formTypes) {
    const queue = cloneEntryList(getQueue(type));
    logOutbox('processAll type snapshot', {
      type,
      entries: queue.length,
      pending: queue.filter((entry) => entry?.status === 'pending').length,
      error: queue.filter((entry) => entry?.status === 'error').length,
      sending: queue.filter((entry) => entry?.status === 'sending').length,
      sent: queue.filter((entry) => entry?.status === 'sent').length,
    });
    for (const entry of queue) {
      if (!entry) continue;
      if (entry.status === 'sent' || entry.status === 'sending') {
        logOutbox('processAll skipped entry', summarizeEntry(entry));
        continue;
      }
      try {
        logOutbox('processAll processing entry', summarizeEntry(entry));
        const processed = await processEntry(type, entry.id);
        results.push({ type, id: entry.id, status: processed?.status || 'sent' });
      } catch (error) {
        if (!shouldPersistAfterFailure(error)) {
          await removeEntry(type, entry.id);
        }
        results.push({ type, id: entry.id, status: 'error', error });
      }
    }
  }
  logOutbox('processAll finished', {
    results: results.map((result) => ({
      type: result.type,
      id: result.id,
      status: result.status,
      message: result.error?.message || null,
      responseStatus: result.error?.response?.status || null,
    })),
  });
  return results;
}

async function getState() {
  await ensureLoaded();
  return cloneQueueState(state);
}

function subscribe(listener) {
  listeners.add(listener);
  if (state) {
    try {
      listener(cloneQueueState(state));
    } catch (error) {
      console.warn('Outbox subscriber error on init', error);
    }
  }
  return () => {
    listeners.delete(listener);
  };
}

function registerProcessor(type, handler) {
  if (!OUTBOX_TYPES[type]) {
    console.warn(`Tentativa de registrar processador para tipo desconhecido: ${type}`);
    return () => {};
  }
  processors.set(type, handler);
  logOutbox('processor registered', { type });
  return () => {
    processors.delete(type);
  };
}

const outboxService = {
  enqueue,
  removeEntry,
  markPending,
  processAll,
  registerProcessor,
  getState,
  subscribe,
  flushType,
};

export default outboxService;
