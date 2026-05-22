import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';

const STORAGE_PREFIX = '@axisops/cache:';
const GLOBAL_SCOPE_KEY = '__global__';

const listeners = new Map();
const intervals = new Map();

const getStorageKey = (key) => `${STORAGE_PREFIX}${key}`;

const normalizeScopeValue = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeScopeValue(item)).join('::');
  }

  if (value === undefined || value === null || value === '') {
    return GLOBAL_SCOPE_KEY;
  }

  return String(value);
};

const buildScopedKey = (key, scope) => {
  if (scope === undefined) {
    return `${key}::${GLOBAL_SCOPE_KEY}`;
  }
  return `${key}::${normalizeScopeValue(scope)}`;
};

const notify = (key, value) => {
  const keyListeners = listeners.get(key);
  if (!keyListeners) return;
  keyListeners.forEach((listener) => {
    try {
      listener(value);
    } catch (error) {
      console.warn(`Cache listener for ${key} failed`, error);
    }
  });
};

async function get(key, defaultValue = null) {
  try {
    const raw = await AsyncStorage.getItem(getStorageKey(key));
    if (raw === null || raw === undefined) {
      return defaultValue;
    }
    return JSON.parse(raw);
  } catch (error) {
    console.warn(`Failed to read cache key ${key}`, error);
    return defaultValue;
  }
}

async function set(key, value) {
  try {
    if (value === undefined) {
      await AsyncStorage.removeItem(getStorageKey(key));
      notify(key, undefined);
      return;
    }

    const serialized = JSON.stringify(value);
    await AsyncStorage.setItem(getStorageKey(key), serialized);
    notify(key, value);
  } catch (error) {
    console.warn(`Failed to write cache key ${key}`, error);
  }
}

async function remove(key) {
  try {
    await AsyncStorage.removeItem(getStorageKey(key));
    notify(key, undefined);
  } catch (error) {
    console.warn(`Failed to remove cache key ${key}`, error);
  }
}

function subscribe(key, listener) {
  if (!listeners.has(key)) {
    listeners.set(key, new Set());
  }
  const set = listeners.get(key);
  set.add(listener);
  return () => {
    const current = listeners.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listeners.delete(key);
    }
  };
}

async function isOnline() {
  try {
    const state = await Network.getNetworkStateAsync();
    if (!state) return false;
    if (!state.isConnected) return false;
    if (state.isInternetReachable === false) return false;
    return true;
  } catch (error) {
    console.warn('Failed to determine network status', error);
    return false;
  }
}

async function sync(key, fetcher, options = {}) {
  const { fallbackToCache = true, force = false } = options;
  let shouldFetch = typeof fetcher === 'function';

  if (shouldFetch && !force) {
    const online = await isOnline();
    if (!online) {
      shouldFetch = false;
    }
  }

  if (!shouldFetch) {
    return fallbackToCache ? get(key) : null;
  }

  const result = await fetcher();
  await set(key, result);
  return result;
}

function stopPeriodicSync(key) {
  const current = intervals.get(key);
  if (current) {
    clearInterval(current.id);
    intervals.delete(key);
  }
}

function startPeriodicSync(key, fetcher, options = {}) {
  const { interval = 5 * 60 * 1000, runOnStart = false } = options;
  if (typeof fetcher !== 'function') {
    return () => {};
  }

  stopPeriodicSync(key);

  let cancelled = false;

  const execute = async () => {
    if (cancelled) return;
    const online = await isOnline();
    if (!online) return;

    try {
      await sync(key, fetcher, { fallbackToCache: true, force: true });
    } catch (error) {
      console.warn(`Failed to refresh cache key ${key}`, error);
    }
  };

  if (runOnStart) {
    execute();
  }

  const id = setInterval(execute, interval);
  intervals.set(key, { id });

  return () => {
    cancelled = true;
    stopPeriodicSync(key);
  };
}

const cacheService = {
  get,
  set,
  remove,
  subscribe,
  sync,
  isOnline,
  startPeriodicSync,
  stopPeriodicSync,
  buildScopedKey,
  getScoped(key, scope, defaultValue = null) {
    return get(buildScopedKey(key, scope), defaultValue);
  },
  setScoped(key, scope, value) {
    return set(buildScopedKey(key, scope), value);
  },
  removeScoped(key, scope) {
    return remove(buildScopedKey(key, scope));
  },
  subscribeScoped(key, scope, listener) {
    return subscribe(buildScopedKey(key, scope), listener);
  },
  syncScoped(key, scope, fetcher, options) {
    return sync(buildScopedKey(key, scope), fetcher, options);
  },
  startScopedPeriodicSync(key, scope, fetcher, options) {
    return startPeriodicSync(buildScopedKey(key, scope), fetcher, options);
  },
};

export default cacheService;
