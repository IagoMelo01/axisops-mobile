import { getDatabase, nowIso } from "../storage/database";

const normalizePayload = (payload = {}, id) => ({
  ...(payload || {}),
  id,
});

const mapRowToEntity = (row) => {
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.payload || "{}") || {};
    return normalizePayload(parsed, row.id);
  } catch (error) {
    console.warn("[RDA LocalRepository] Failed to parse payload", error);
    return { id: row.id };
  }
};

const listRows = async ({ includeDeleted = false } = {}) => {
  const db = await getDatabase();
  const rows = await db.getAllAsync("SELECT * FROM rdas ORDER BY created_at DESC;");
  const mapped = rows.map(mapRowToEntity);
  if (includeDeleted) return mapped;
  return mapped.filter((item) => !item?._deleted);
};

const getRowById = async (id) => {
  if (!id) return null;
  const db = await getDatabase();
  const row = await db.getFirstAsync("SELECT * FROM rdas WHERE id = ?;", [id]);
  return mapRowToEntity(row);
};

const upsertRow = async (payload, { pending = false, pendingPayload = null } = {}) => {
  if (!payload || typeof payload !== "object") return null;
  const db = await getDatabase();
  const id = payload.id || `local-rda-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const existing = await db.getFirstAsync("SELECT * FROM rdas WHERE id = ?;", [id]);

  const createdAt = existing?.created_at || payload.created_at || nowIso();
  const updatedAt = nowIso();
  const normalizedPayload = normalizePayload(
    {
      ...payload,
      pending_sync: pending || payload.pending_sync || false,
      pending_payload: pendingPayload || payload.pending_payload || null,
    },
    id
  );

  const pendingSync = normalizedPayload.pending_sync ? 1 : 0;

  await db.runAsync(
    `INSERT INTO rdas (id, server_id, payload, pending_sync, synced_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       server_id=excluded.server_id,
       payload=excluded.payload,
       pending_sync=excluded.pending_sync,
       synced_at=excluded.synced_at,
       updated_at=excluded.updated_at;`,
    [
      id,
      payload.server_id ?? payload.id ?? null,
      JSON.stringify(normalizedPayload),
      pendingSync,
      existing?.synced_at || null,
      createdAt,
      updatedAt,
    ]
  );

  return normalizePayload(normalizedPayload, id);
};

const markPending = async (id, pendingPayload) => {
  if (!id) return null;
  const existing = (await getRowById(id)) || { id };
  return upsertRow(
    {
      ...existing,
      pending_sync: true,
      pending_payload: pendingPayload || existing.pending_payload || {},
    },
    { pending: true, pendingPayload }
  );
};

const replaceAll = async (list) => {
  const db = await getDatabase();
  const incoming = Array.isArray(list) ? list : [];
  const current = await listRows({ includeDeleted: true });
  const pendingMap = new Map();
  current.forEach((item) => {
    if (item?.pending_sync) {
      pendingMap.set(item.id, item);
    }
  });

  const merged = incoming.map((item) => ({
    ...item,
    id: String(item.id),
    server_id: item.id,
    pending_sync: false,
    pending_payload: null,
    _deleted: false,
  }));

  pendingMap.forEach((pendingItem, pendingId) => {
    const idx = merged.findIndex((item) => item?.id === pendingId);
    if (idx >= 0) {
      merged[idx] = { ...merged[idx], ...pendingItem };
    } else {
      merged.push(pendingItem);
    }
  });

  await db.runAsync("DELETE FROM rdas;");
  for (const item of merged) {
    // eslint-disable-next-line no-await-in-loop
    await upsertRow(item);
  }

  return merged;
};

const deleteById = async (id, { markPending = false } = {}) => {
  if (!id) return null;
  const existing = await getRowById(id);
  if (!existing) return null;

  if (markPending) {
    return upsertRow({
      ...existing,
      pending_sync: true,
      pending_payload: { _deleted: true },
      _deleted: true,
    });
  }

  const db = await getDatabase();
  await db.runAsync("DELETE FROM rdas WHERE id = ?;", [id]);
  return true;
};

const clearPending = async (id, data = null) => {
  if (!id) return null;
  const existing = await getRowById(id);
  if (!existing) return null;
  const merged = {
    ...existing,
    ...(data || {}),
    pending_sync: false,
    pending_payload: null,
    _deleted: false,
  };
  await upsertRow(merged);
  return merged;
};

const getPending = async () => {
  const db = await getDatabase();
  const rows = await db.getAllAsync("SELECT * FROM rdas WHERE pending_sync = 1 ORDER BY created_at ASC;");
  return rows.map(mapRowToEntity);
};

export default {
  getAll: listRows,
  getById: getRowById,
  upsert: upsertRow,
  replaceAll,
  deleteById,
  markPending,
  clearPending,
  getPending,
};
