import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  OUTBOX_SCHEMA_VERSION,
  OUTBOX_TYPES,
  cloneOutboxState,
  createEmptyOutboxState,
} from './schema';

const STORAGE_KEY = '@axisops/outbox';

const normalizeEntry = (entry) => {
  if (!entry || typeof entry !== 'object') {
    return null;
  }

  const baseStatus = entry.status;
  const status = ['pending', 'sending', 'sent', 'error'].includes(baseStatus)
    ? baseStatus
    : 'pending';

  return {
    id: entry.id,
    type: entry.type,
    status: status === 'sending' ? 'pending' : status,
    payload: entry.payload ?? {},
    attachments: Array.isArray(entry.attachments) ? entry.attachments : [],
    meta: entry.meta ?? {},
    attempts: Number.isFinite(entry.attempts) ? entry.attempts : 0,
    createdAt: entry.createdAt || new Date().toISOString(),
    updatedAt: entry.updatedAt || entry.createdAt || new Date().toISOString(),
    lastAttemptAt: entry.lastAttemptAt || null,
    completedAt: entry.completedAt || null,
    lastError: entry.lastError || null,
  };
};

const normalizeState = (state) => {
  if (!state || state.version !== OUTBOX_SCHEMA_VERSION) {
    return createEmptyOutboxState();
  }

  const next = createEmptyOutboxState();

  Object.keys(OUTBOX_TYPES).forEach((key) => {
    const queue = Array.isArray(state.queues?.[key]) ? state.queues[key] : [];
    next.queues[key] = queue
      .map((entry) => ({ ...normalizeEntry(entry), type: key }))
      .filter((entry) => entry && entry.id);
  });

  return next;
};

export async function readOutboxState() {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createEmptyOutboxState();
    }
    const parsed = JSON.parse(raw);
    return normalizeState(parsed);
  } catch (error) {
    console.warn('Failed to read outbox state, resetting queue', error);
    return createEmptyOutboxState();
  }
}

export async function writeOutboxState(state) {
  try {
    const normalized = normalizeState(state);
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  } catch (error) {
    console.warn('Failed to persist outbox state', error);
    throw error;
  }
}

export function cloneQueueState(state) {
  return cloneOutboxState(state);
}
