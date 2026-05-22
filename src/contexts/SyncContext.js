import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import outboxService from '../services/outbox/outboxService';
import { OUTBOX_TYPES } from '../services/outbox/schema';
import '../services/outbox/registerProcessors';
import { fetchNetworkState, subscribeToNetworkState } from '../services/network/netInfoAdapter';
import { getNextOnlineState } from '../utils/network';
import { EntityContext } from './EntityContext';
import { syncReferenceData } from '../services/offlineData/syncReferenceData';
import syncOfflineChecklistsRoutine from '../services/offlineChecklists/syncRoutine';
import sessionStore from '../services/offlineChecklists/sessionStore';
import syncQueueService from '../services/syncQueue/syncQueueService';
import { summarizeChecklistSessionsForSyncStats } from '../utils/checklistSyncStats';

const logSync = (event, details = {}) => {
  console.log(`[SyncContext:${event}]`, details);
};

const sameSyncCounts = (a = {}, b = {}) =>
  (a.pending || 0) === (b.pending || 0) &&
  (a.sending || 0) === (b.sending || 0) &&
  (a.sent || 0) === (b.sent || 0) &&
  (a.error || 0) === (b.error || 0);

const defaultValue = {
  online: false,
  syncing: false,
  lastSyncAt: null,
  stats: { totals: { pending: 0, sending: 0, sent: 0, error: 0 }, byType: {} },
  queues: {},
  enqueueSubmission: async () => null,
  retryEntry: async () => {},
  removeEntry: async () => {},
  triggerSync: async () => {},
};

const SyncContext = createContext(defaultValue);

export function SyncProvider({ children }) {
  const [online, setOnline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [queues, setQueues] = useState({});
  const [lastSyncAt, setLastSyncAt] = useState(null);
  const [checklistStats, setChecklistStats] = useState({
    pending: 0,
    sending: 0,
    sent: 0,
    error: 0,
  });
  const processingRef = useRef(false);
  const mountedRef = useRef(true);
  const lastAutoSyncKeyRef = useRef(null);
  const { currentEntityId } = useContext(EntityContext);
  const entityIdRef = useRef(currentEntityId ?? null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    entityIdRef.current = currentEntityId ?? null;
  }, [currentEntityId]);

  const refreshChecklistStats = useCallback(async () => {
    try {
      const sessions = await sessionStore.listSessions();
      const counts = summarizeChecklistSessionsForSyncStats(sessions);
      setChecklistStats((current) => (sameSyncCounts(current, counts) ? current : counts));
    } catch (error) {
      console.warn('Falha ao obter sessões de checklist offline', error);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    refreshChecklistStats();
    const unsubscribe = sessionStore.subscribe(() => {
      if (cancelled) return;
      refreshChecklistStats();
    });

    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
	  }, [refreshChecklistStats]);

  useEffect(() => {
    let unsubscribe;
    let cancelled = false;
    let lastOnline = null;

	    const handleStateChange = (state) => {
	      const { online: nextOnline } = getNextOnlineState(lastOnline, state);
	      if (lastOnline !== nextOnline) {
	        logSync('network-change', {
	          online: nextOnline,
	          raw: state,
	        });
	      }
	      lastOnline = nextOnline;
	      if (!cancelled) {
	        setOnline(nextOnline);
      }
    };

    fetchNetworkState()
      .then((state) => {
        if (!cancelled) {
          handleStateChange(state);
        }
      })
      .catch((error) => {
        console.warn('Falha ao obter estado de rede', error);
        if (!cancelled) {
          setOnline(false);
        }
      });

    try {
      unsubscribe = subscribeToNetworkState(handleStateChange);
    } catch (error) {
      console.warn('Falha ao inscrever estado de rede', error);
    }

    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    outboxService.getState().then((snapshot) => {
      if (!cancelled && mountedRef.current) {
        setQueues(snapshot.queues || {});
      }
    });

    const unsubscribe = outboxService.subscribe((snapshot) => {
      if (!mountedRef.current) return;
      setQueues(snapshot.queues || {});
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const stopMonitor = syncQueueService.startSyncQueueMonitor();
    return () => {
      if (typeof stopMonitor === 'function') {
        stopMonitor();
      }
    };
  }, []);

  const stats = useMemo(() => {
    const totals = { pending: 0, sending: 0, sent: 0, error: 0 };
    const byType = {};
    const typesToCount = ['fuel', 'expense', 'checklist', 'rda', 'authRevalidation'];

    typesToCount.forEach((type) => {
      if (type === 'checklist') {
        const counts = checklistStats || { pending: 0, sending: 0, sent: 0, error: 0 };
        totals.pending += counts.pending || 0;
        totals.sending += counts.sending || 0;
        totals.sent += counts.sent || 0;
        totals.error += counts.error || 0;
        byType[type] = {
          ...counts,
          label: OUTBOX_TYPES[type]?.label || type,
          description: OUTBOX_TYPES[type]?.description,
        };
        return;
      }

      const queue = queues?.[type] || [];
      const counts = { pending: 0, sending: 0, sent: 0, error: 0 };
      queue.forEach((entry) => {
        if (!entry?.status) return;
        if (counts[entry.status] === undefined) return;
        counts[entry.status] += 1;
      });
      totals.pending += counts.pending;
      totals.sending += counts.sending;
      totals.sent += counts.sent;
      totals.error += counts.error;
      byType[type] = {
        ...counts,
        label: OUTBOX_TYPES[type]?.label || type,
        description: OUTBOX_TYPES[type]?.description,
      };
    });

    return { totals, byType };
  }, [queues, checklistStats]);

  const processQueues = useCallback(async () => {
    if (processingRef.current) {
      logSync('process-skip-already-running');
      return;
    }

    processingRef.current = true;
    setSyncing(true);
    try {
      const queueSnapshot = await outboxService.getState();
      logSync('process-start', {
        online,
        queueCounts: Object.fromEntries(
          Object.entries(queueSnapshot?.queues || {}).map(([type, queue]) => [
            type,
            Array.isArray(queue)
              ? {
                  total: queue.length,
                  pending: queue.filter((entry) => entry.status === 'pending').length,
                  error: queue.filter((entry) => entry.status === 'error').length,
                  sending: queue.filter((entry) => entry.status === 'sending').length,
                  sent: queue.filter((entry) => entry.status === 'sent').length,
                }
              : { total: 0, pending: 0, error: 0, sending: 0, sent: 0 },
          ])
        ),
        checklistStats,
      });

      const outboxResult = await outboxService.processAll({
        types: ['fuel', 'expense', 'checklist', 'rda', 'authRevalidation'],
      });
      logSync('outbox-result', {
        results: outboxResult.map((result) => ({
          type: result.type,
          id: result.id,
          status: result.status,
          message: result.error?.message || null,
          responseStatus: result.error?.response?.status || null,
        })),
      });

      const checklistResult = await syncOfflineChecklistsRoutine();
      logSync('offline-checklists-result', checklistResult);

      const syncQueueResult = await syncQueueService.processQueue();
      logSync('sync-queue-result', syncQueueResult || null);

      await refreshChecklistStats();
      const entityIdForSync = entityIdRef.current ?? null;
      try {
        await syncReferenceData({ entityId: entityIdForSync, force: true });
      } catch (error) {
        console.warn(
          'Falha ao sincronizar dados de referência durante a sincronização manual',
          error
        );
      }

      const timestamp = new Date().toISOString();
      setLastSyncAt(timestamp);
      logSync('process-finished', { timestamp });
    } catch (error) {
      console.warn('Falha ao processar fila offline', error);
    } finally {
      processingRef.current = false;
      setSyncing(false);
    }
  }, [checklistStats, online, refreshChecklistStats]);

  useEffect(() => {
    if (!online) {
      lastAutoSyncKeyRef.current = null;
      return;
    }
    const hasOutboxPending = Object.values(queues || {}).some((queue) =>
      queue.some((entry) => entry.status === 'pending' || entry.status === 'error')
    );
    const hasChecklistPending =
      (checklistStats?.pending || 0) > 0 || (checklistStats?.error || 0) > 0;
    if (!hasOutboxPending && !hasChecklistPending) {
      lastAutoSyncKeyRef.current = null;
      return;
    }

    const queueKey = Object.entries(queues || {})
      .map(([type, queue]) => {
        const pendingCount = Array.isArray(queue)
          ? queue.filter((entry) => entry.status === 'pending').length
          : 0;
        const errorCount = Array.isArray(queue)
          ? queue.filter((entry) => entry.status === 'error').length
          : 0;
        return `${type}:${pendingCount}:${errorCount}`;
      })
      .join('|');
    const autoSyncKey = `${queueKey}|checklist:${checklistStats?.pending || 0}:${
      checklistStats?.error || 0
    }`;

    if (lastAutoSyncKeyRef.current === autoSyncKey) return;
    lastAutoSyncKeyRef.current = autoSyncKey;

	    const timeout = setTimeout(() => {
	      logSync('auto-sync-trigger', {
	        autoSyncKey,
	        hasOutboxPending,
	        hasChecklistPending,
	      });
	      processQueues();
	    }, 400);

    return () => clearTimeout(timeout);
  }, [online, queues, checklistStats, processQueues]);

	  useEffect(() => {
	    if (!online) return undefined;
	    const interval = setInterval(() => {
	      if (processingRef.current) return;
	      logSync('interval-sync-trigger');
	      processQueues();
	    }, 30 * 1000);

    return () => clearInterval(interval);
  }, [online, processQueues]);

  const enqueueSubmission = useCallback(
    (type, data = {}, options = {}) => {
      const processImmediately = options.processImmediately ?? online;
      return outboxService.enqueue(type, data, { processImmediately });
    },
    [online]
  );

  const retryEntry = useCallback((type, entryId) => {
    return outboxService.markPending(type, entryId);
  }, []);

  const removeEntry = useCallback((type, entryId) => {
    return outboxService.removeEntry(type, entryId);
  }, []);

  const value = useMemo(
    () => ({
      online,
      syncing,
      lastSyncAt,
      stats,
      queues,
      enqueueSubmission,
      retryEntry,
      removeEntry,
      triggerSync: processQueues,
    }),
    [online, syncing, lastSyncAt, stats, queues, enqueueSubmission, retryEntry, removeEntry, processQueues]
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export const useSync = () => useContext(SyncContext);
