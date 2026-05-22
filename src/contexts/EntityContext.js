import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import api from '../api/api';
import { cacheService, CacheKeys } from '../services/cache';
import {
  setReferenceDataEntity,
  syncReferenceData,
} from '../services/offlineData/syncReferenceData';
import { AuthContext } from './AuthContext';

export const EntityContext = createContext({
  currentEntity: null,
  currentEntityId: null,
  entities: [],
  loadingEntities: false,
  isAdmin: false,
  isSuperAdmin: false,
  setCurrentEntity: () => {},
  refreshEntities: () => Promise.resolve(),
});

const SUPER_ADMIN_ENTITY_SLUG = 'super-admin';

const getEntityId = (entity) => {
  if (!entity || typeof entity !== 'object') {
    return entity ?? null;
  }

  if (entity.id != null) {
    return entity.id;
  }

  if (entity.entity_id != null) {
    return entity.entity_id;
  }

  if (entity.entityId != null) {
    return entity.entityId;
  }

  return null;
};

export function EntityProvider({ children }) {
  const { user, role, entity, entityId, entities: authEntities } = useContext(AuthContext);
  const [currentEntity, setCurrentEntityState] = useState(null);
  const [entities, setEntities] = useState([]);
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  const normalizedRole = useMemo(
    () => (role ? String(role).toUpperCase() : null),
    [role]
  );

  const isAdmin = useMemo(() => normalizedRole === 'ADMIN', [normalizedRole]);

  const normalizedAuthEntities = useMemo(
    () => (Array.isArray(authEntities) ? authEntities : []),
    [authEntities]
  );

  const explicitEntity = entity && typeof entity === 'object' ? entity : null;
  const fallbackEntityId =
    (explicitEntity ? getEntityId(explicitEntity) : null) ?? entityId ?? null;

  const userEntityRecord = useMemo(() => {
    if (fallbackEntityId != null) {
      const fromList = normalizedAuthEntities.find((item) => {
        if (!item) return false;
        const itemId = getEntityId(item) ?? item;
        return itemId === fallbackEntityId;
      });
      if (fromList && typeof fromList === 'object') {
        if (explicitEntity && explicitEntity !== fromList) {
          return { ...fromList, ...explicitEntity };
        }
        return fromList;
      }
    }
    return explicitEntity;
  }, [explicitEntity, fallbackEntityId, normalizedAuthEntities]);

  const normalizedEntityId = fallbackEntityId;

  const ensureCurrentEntity = useCallback((list, fallbackId) => {
    if (!Array.isArray(list) || list.length === 0) {
      setCurrentEntityState(null);
      return;
    }

    setCurrentEntityState((prev) => {
      if (prev) {
        const prevId = getEntityId(prev) ?? prev;
        if (list.some((item) => (getEntityId(item) ?? item) === prevId)) {
          return prev;
        }
      }

      if (fallbackId !== undefined && fallbackId !== null) {
        const match = list.find(
          (item) => (getEntityId(item) ?? item) === fallbackId
        );
        if (match !== undefined) {
          return match;
        }
      }

      return list[0] || null;
    });
  }, []);

  const handleSetCurrentEntity = useCallback(
    (value) => {
      if (!value) {
        setCurrentEntityState(null);
        return;
      }

      if (typeof value === 'object') {
        setCurrentEntityState(value);
        return;
      }

      const match = entities.find((item) => getEntityId(item) === value);
      if (match) {
        setCurrentEntityState(match);
      } else {
        setCurrentEntityState({ id: value });
      }
    },
    [entities]
  );

  const getScopedEntitiesForUser = useCallback(() => {
    const scopedEntity = userEntityRecord
      ? userEntityRecord
      : normalizedEntityId != null
      ? { id: normalizedEntityId }
      : normalizedAuthEntities?.[0];

    return scopedEntity ? [scopedEntity] : [];
  }, [userEntityRecord, normalizedEntityId, normalizedAuthEntities]);

  const applyEntityList = useCallback(
    (list) => {
      const normalizedList = Array.isArray(list) ? list : [];
      setEntities(normalizedList);
      ensureCurrentEntity(normalizedList, normalizedEntityId);
    },
    [ensureCurrentEntity, normalizedEntityId]
  );

  const applyCachedEntities = useCallback(
    (payload) => {
      if (!payload) {
        setIsSuperAdmin(false);
        applyEntityList([]);
        return;
      }

      const list = Array.isArray(payload.entities) ? payload.entities : [];
      const cachedSuperAdmin = Boolean(payload.isSuperAdmin);

      setIsSuperAdmin(cachedSuperAdmin);
      applyEntityList(list);
    },
    [applyEntityList]
  );

  useEffect(() => {
    let active = true;

    (async () => {
      const cached = await cacheService.get(CacheKeys.ENTITIES);
      if (active && cached) {
        applyCachedEntities(cached);
      }
    })();

    const unsubscribe = cacheService.subscribe(CacheKeys.ENTITIES, (value) => {
      if (!active) return;
      applyCachedEntities(value);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [applyCachedEntities]);

  const fetchEntitiesFromApi = useCallback(async () => {
    const response = await api.get('/entities');
    const fetched = Array.isArray(response.data?.entities)
      ? response.data.entities
      : Array.isArray(response.data)
      ? response.data
      : [];

    const hasSuperAdminEntity = fetched.some((entityItem) => {
      if (!entityItem || typeof entityItem !== 'object') {
        return false;
      }

      if (!entityItem.slug) {
        return false;
      }

      return String(entityItem.slug).toLowerCase() === SUPER_ADMIN_ENTITY_SLUG;
    });

    const payload = {
      entities: fetched,
      isSuperAdmin: hasSuperAdminEntity,
    };

    await cacheService.set(CacheKeys.ENTITIES, payload);

    return payload;
  }, []);

  useEffect(() => {
    if (!user || !isAdmin) {
      cacheService.stopPeriodicSync(CacheKeys.ENTITIES);
      return undefined;
    }

    const stop = cacheService.startPeriodicSync(CacheKeys.ENTITIES, fetchEntitiesFromApi, {
      interval: 5 * 60 * 1000,
      runOnStart: false,
    });

    return stop;
  }, [fetchEntitiesFromApi, isAdmin, user]);

  const refreshEntities = useCallback(async () => {
    if (!user) {
      setIsSuperAdmin(false);
      applyEntityList([]);
      setLoadingEntities(false);
      await cacheService.remove(CacheKeys.ENTITIES);
      return;
    }

    if (!isAdmin) {
      const scoped = getScopedEntitiesForUser();
      setIsSuperAdmin(false);
      applyEntityList(scoped);
      setLoadingEntities(false);
      await cacheService.set(CacheKeys.ENTITIES, {
        entities: scoped,
        isSuperAdmin: false,
      });
      return;
    }

    setLoadingEntities(true);
    try {
      const payload = await cacheService.sync(CacheKeys.ENTITIES, fetchEntitiesFromApi, {
        fallbackToCache: true,
      });
      if (payload) {
        applyCachedEntities(payload);
      } else {
        applyCachedEntities({ entities: [], isSuperAdmin: false });
      }
    } catch (error) {
      if (error?.response?.status === 403) {
        const scoped = getScopedEntitiesForUser();
        setIsSuperAdmin(false);
        applyEntityList(scoped);
        await cacheService.set(CacheKeys.ENTITIES, {
          entities: scoped,
          isSuperAdmin: false,
        });
      } else {
        console.error('Falha ao carregar entidades', error);
        const cached = await cacheService.get(CacheKeys.ENTITIES);
        if (cached) {
          applyCachedEntities(cached);
        } else {
          const scoped = getScopedEntitiesForUser();
          setIsSuperAdmin(false);
          applyEntityList(scoped);
        }
      }
    } finally {
      setLoadingEntities(false);
    }
  }, [
    user,
    isAdmin,
    applyCachedEntities,
    applyEntityList,
    fetchEntitiesFromApi,
    getScopedEntitiesForUser,
  ]);

  useEffect(() => {
    refreshEntities();
  }, [refreshEntities]);

  const currentEntityId = useMemo(() => {
    if (!currentEntity) {
      return null;
    }

    if (typeof currentEntity === 'object') {
      const resolvedId = getEntityId(currentEntity);
      if (resolvedId != null) {
        return resolvedId;
      }
    }

    return currentEntity;
  }, [currentEntity]);

  useEffect(() => {
    if (!user) {
      setReferenceDataEntity(null, { skip: true });
      return;
    }

    const requiresSelection = Boolean(
      isSuperAdmin && (currentEntityId === null || currentEntityId === undefined)
    );

    setReferenceDataEntity(currentEntityId, { skip: requiresSelection });

    if (requiresSelection) {
      return;
    }

    syncReferenceData({ entityId: currentEntityId, skip: false }).catch(
      (error) => {
        console.warn(
          '[entity] Failed to sync reference data for current entity',
          error
        );
      }
    );
  }, [currentEntityId, isSuperAdmin, user]);

  const contextValue = useMemo(
    () => ({
      currentEntity,
      currentEntityId,
      entities,
      loadingEntities,
      isAdmin,
      isSuperAdmin,
      setCurrentEntity: handleSetCurrentEntity,
      refreshEntities,
    }),
    [
      currentEntity,
      currentEntityId,
      entities,
      loadingEntities,
      isAdmin,
      isSuperAdmin,
      handleSetCurrentEntity,
      refreshEntities,
    ]
  );

  return <EntityContext.Provider value={contextValue}>{children}</EntityContext.Provider>;
}
