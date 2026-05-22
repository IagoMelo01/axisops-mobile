export function appendEntityParam(params = {}, isSuperAdmin, entityId) {
  if (!isSuperAdmin) {
    return params;
  }

  if (entityId === undefined || entityId === null || entityId === '') {
    return params;
  }

  return { ...params, entity_id: entityId };
}

export function normalizeEntityId(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  if (typeof value === "object") {
    return normalizeEntityId(value.id ?? value.entity_id ?? value.entityId);
  }

  const numeric = Number(value);
  return Number.isNaN(numeric) ? null : numeric;
}

export function idsEqual(left, right) {
  const normalizedLeft = normalizeEntityId(left);
  const normalizedRight = normalizeEntityId(right);

  if (normalizedLeft === null || normalizedRight === null) {
    return false;
  }

  return normalizedLeft === normalizedRight;
}

const entityKeys = [
  'entity_id',
  'entityId',
  'entityID',
  'entity',
];

export function resolveEntityId(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }

  for (const key of entityKeys) {
    if (Object.prototype.hasOwnProperty.call(item, key)) {
      const value = item[key];
      if (value === undefined || value === null || value === '') {
        continue;
      }
      if (typeof value === 'object') {
        if (value.id !== undefined && value.id !== null && value.id !== '') {
          return normalizeEntityId(value.id);
        }
        continue;
      }
      return normalizeEntityId(value);
    }
  }

  if (item.contract && typeof item.contract === 'object') {
    const nested = resolveEntityId(item.contract);
    if (nested !== null) {
      return nested;
    }
  }

  if (item.route && typeof item.route === 'object') {
    const nested = resolveEntityId(item.route);
    if (nested !== null) {
      return nested;
    }
  }

  return null;
}

export function matchesCurrentEntity(item, entityId, { allowMissing = false } = {}) {
  if (!entityId) {
    return true;
  }

  const resolved = resolveEntityId(item);

  if (resolved === null) {
    return allowMissing;
  }

  return idsEqual(resolved, entityId);
}

export function requireEntitySelection(isSuperAdmin, entityId) {
  return Boolean(isSuperAdmin) && (entityId === undefined || entityId === null);
}
