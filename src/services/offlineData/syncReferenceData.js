import api from '../../api/api';
import {
  cacheService,
  CacheKeys,
  syncChecklistQuestionsForTemplates,
} from '../cache';
import { subscribeToNetworkState } from '../network/netInfoAdapter';
import { getNextOnlineState } from '../../utils/network';
import { matchesCurrentEntity } from '../../utils/entity';

const RESOURCES = [
  { cacheKey: CacheKeys.CITIES, endpoint: '/cities' },
  { cacheKey: CacheKeys.CONTRACTS, endpoint: '/contracts' },
  { cacheKey: CacheKeys.VEHICLES, endpoint: '/vehicles' },
  { cacheKey: CacheKeys.CHECKLIST_TEMPLATES, endpoint: '/checklist-templates' },
];

let currentEntityIdRef = null;
let skipSyncRef = false;
let lastOnlineState = null;
let networkUnsubscribe = null;
let syncQueue = Promise.resolve(null);
let initialized = false;

const toArray = (value) => {
  if (Array.isArray(value)) {
    return value;
  }
  if (Array.isArray(value?.data)) {
    return value.data;
  }
  if (Array.isArray(value?.items)) {
    return value.items;
  }
  return [];
};

const filterByEntity = (list, entityId) => {
  if (entityId === undefined || entityId === null) {
    return list;
  }

  return list.filter((item) =>
    matchesCurrentEntity(item, entityId, { allowMissing: true })
  );
};

const fetchResource = async (endpoint, entityId) => {
  const params = {};
  if (entityId !== undefined && entityId !== null) {
    params.entity_id = entityId;
  }

  const response = await api.get(endpoint, {
    params: Object.keys(params).length ? params : undefined,
  });

  const list = toArray(response.data);
  return filterByEntity(list, entityId);
};

const performSync = async (entityId, { force = false } = {}) => {
  const scope = entityId ?? null;
  const results = {};

  await Promise.all(
    RESOURCES.map(async ({ cacheKey, endpoint }) => {
      try {
        const data = await cacheService.syncScoped(
          cacheKey,
          scope,
          () => fetchResource(endpoint, entityId),
          { fallbackToCache: true, force }
        );

        if (Array.isArray(data)) {
          results[cacheKey] = data;
          return;
        }

        const cached = await cacheService.getScoped(cacheKey, scope, []);
        results[cacheKey] = Array.isArray(cached) ? cached : [];
      } catch (error) {
        console.warn(
          `[offlineData] Failed to sync reference resource ${endpoint}`,
          error
        );
        const cached = await cacheService.getScoped(cacheKey, scope, []);
        results[cacheKey] = Array.isArray(cached) ? cached : [];
      }
    })
  );

  const templates = Array.isArray(results[CacheKeys.CHECKLIST_TEMPLATES])
    ? results[CacheKeys.CHECKLIST_TEMPLATES]
    : await cacheService.getScoped(
        CacheKeys.CHECKLIST_TEMPLATES,
        scope,
        []
      );

  if (Array.isArray(templates) && templates.length > 0) {
    try {
      await syncChecklistQuestionsForTemplates(templates, {
        entityId,
        force,
      });
    } catch (error) {
      console.warn(
        '[offlineData] Failed to sync checklist questions for templates',
        error
      );
    }
  }

  return results;
};

const shouldSkipSync = (options = {}) => {
  if (Object.prototype.hasOwnProperty.call(options, 'skip')) {
    return Boolean(options.skip);
  }
  return skipSyncRef;
};

const handleNetworkChange = (state) => {
  const { online, changed } = getNextOnlineState(lastOnlineState, state);
  lastOnlineState = online;

  if (!online || !changed) {
    return;
  }

  if (skipSyncRef) {
    return;
  }

  syncReferenceData({ force: true }).catch((error) => {
    console.warn('[offlineData] Failed to refresh reference data after reconnect', error);
  });
};

const ensureInitialized = () => {
  if (initialized) {
    return;
  }
  initialized = true;

  try {
    networkUnsubscribe = subscribeToNetworkState(handleNetworkChange);
  } catch (error) {
    console.warn('[offlineData] Failed to subscribe to network changes', error);
  }
};

export const setReferenceDataEntity = (entityId, options = {}) => {
  ensureInitialized();
  currentEntityIdRef = entityId ?? null;
  skipSyncRef = Boolean(options.skip);
};

export const getReferenceDataEntity = () => currentEntityIdRef;

export function syncReferenceData(options = {}) {
  ensureInitialized();

  if (shouldSkipSync(options)) {
    return Promise.resolve({});
  }

  const targetEntityId =
    options.entityId !== undefined ? options.entityId : currentEntityIdRef;
  const force = Boolean(options.force);

  syncQueue = syncQueue.catch(() => null).then(() =>
    performSync(targetEntityId ?? null, { force })
  );

  return syncQueue;
}

export default {
  syncReferenceData,
  setReferenceDataEntity,
  getReferenceDataEntity,
};
