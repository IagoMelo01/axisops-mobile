import APIRepository from './APIRepository';
import LocalRepository from './LocalRepository';

const isNavigatorOnline = () => {
  if (typeof navigator === 'undefined') return true;
  if (typeof navigator.onLine === 'boolean') return navigator.onLine;
  return true;
};

const normalizeListResponse = (list) => ({
  data: Array.isArray(list) ? list : [],
  current_page: 1,
  last_page: 1,
});

const normalizeRemoteRecord = (record) => record?.data || record || null;

const replaceLocalPendingCreate = async (local, remote) => {
  if (!remote?.id) {
    return remote || local;
  }

  if (local?.id && String(local.id) !== String(remote.id)) {
    await LocalRepository.deleteById(local.id);
    return LocalRepository.upsert({
      ...remote,
      id: String(remote.id),
      server_id: remote.id,
      pending_sync: false,
      pending_payload: null,
      _deleted: false,
    });
  }

  return LocalRepository.clearPending(local?.id || remote.id, remote);
};

const syncPending = async (params = {}) => {
  if (!isNavigatorOnline()) return;
  const pendingItems = await LocalRepository.getPending();
  if (!pendingItems.length) return;

  for (const item of pendingItems) {
    try {
      if (item?._deleted) {
        if (item?._pending_create || item?.pending_payload?._pending_create) {
          await LocalRepository.deleteById(item.id);
          continue;
        }
        await APIRepository.remove(item.id, params);
        await LocalRepository.deleteById(item.id);
        continue;
      }

      if (item?.pending_payload && item?.id) {
        if (item.pending_payload?._pending_create || item?._pending_create) {
          const createPayload = {
            ...(item.pending_payload || item),
          };
          delete createPayload._pending_create;
          delete createPayload.id;
          delete createPayload.pending_sync;
          delete createPayload.pending_payload;

          const created = normalizeRemoteRecord(await APIRepository.save(createPayload, params));
          await replaceLocalPendingCreate(item, created);
          continue;
        }

        const updated = normalizeRemoteRecord(
          await APIRepository.update(item.id, item.pending_payload, params)
        );
        await LocalRepository.clearPending(item.id, updated || item);
      }
    } catch (error) {
      console.warn('[RDAService] Failed to sync pending RDA', error?.message || error);
    }
  }
};

const getAllRDAs = async (params = {}, { paginated = false } = {}) => {
  const localList = await LocalRepository.getAll();
  if (!isNavigatorOnline()) {
    return paginated
      ? { ...normalizeListResponse(localList) }
      : normalizeListResponse(localList).data;
  }

  try {
    const remote = await APIRepository.getAll(params, { paginated });
    const normalizedRemote = paginated
      ? {
          ...normalizeListResponse(remote?.data || []),
          current_page: remote?.current_page || 1,
          last_page: remote?.last_page || 1,
        }
      : normalizeListResponse(remote?.data || remote);
    const merged = await LocalRepository.replaceAll(normalizedRemote.data);
    await syncPending(params);
    return paginated
      ? { ...normalizedRemote, data: merged }
      : merged;
  } catch (error) {
    console.warn('[RDAService] Falling back to cached RDAs', error?.message || error);
    await syncPending(params);
    return paginated
      ? { ...normalizeListResponse(localList) }
      : normalizeListResponse(localList).data;
  }
};

const getRDAById = async (id, params = {}) => {
  const cached = await LocalRepository.getById(id);
  if (!isNavigatorOnline()) return cached;
  try {
    const remote = await APIRepository.getById(id, params);
    const normalizedRemote = normalizeRemoteRecord(remote);
    await LocalRepository.upsert(normalizedRemote || { id });
    await syncPending(params);
    return normalizedRemote || cached;
  } catch (error) {
    console.warn('[RDAService] Falling back to cached RDA', error?.message || error);
    await syncPending(params);
    return cached;
  }
};

const saveRDA = async (payload, params = {}) => {
  const isCreate = !payload?.id;
  const pendingPayload = isCreate
    ? { ...(payload || {}), _pending_create: true }
    : payload;
  const local = await LocalRepository.upsert(
    {
      ...(payload || {}),
      _pending_create: isCreate,
    },
    {
      pending: true,
      pendingPayload,
    }
  );

  if (!isNavigatorOnline()) return local;

  try {
    const remote = await APIRepository.save(payload, params);
    const normalizedRemote = normalizeRemoteRecord(remote);
    if (normalizedRemote?.id) {
      return replaceLocalPendingCreate(local, normalizedRemote);
    }
    return normalizedRemote;
  } catch (error) {
    console.warn('[RDAService] Failed to save RDA remotely', error?.message || error);
    return local;
  }
};

const updateRDA = async (id, payload, params = {}) => {
  const local = await LocalRepository.upsert({ ...(payload || {}), id }, {
    pending: true,
    pendingPayload: payload,
  });

  if (!isNavigatorOnline()) return local;

  try {
    const remote = await APIRepository.update(id, payload, params);
    const normalizedRemote = normalizeRemoteRecord(remote);
    if (normalizedRemote?.id || id) {
      return LocalRepository.clearPending(normalizedRemote?.id || id, normalizedRemote);
    }
    return normalizedRemote;
  } catch (error) {
    console.warn('[RDAService] Failed to update RDA remotely', error?.message || error);
    return local;
  }
};

const deleteRDA = async (id, params = {}) => {
  if (!isNavigatorOnline()) {
    return LocalRepository.deleteById(id, { markPending: true });
  }

  try {
    await APIRepository.remove(id, params);
    await LocalRepository.deleteById(id);
    return true;
  } catch (error) {
    console.warn('[RDAService] Failed to delete RDA remotely', error?.message || error);
    await LocalRepository.deleteById(id, { markPending: true });
    return false;
  }
};

export default {
  getAllRDAs,
  getRDAById,
  saveRDA,
  updateRDA,
  deleteRDA,
};
