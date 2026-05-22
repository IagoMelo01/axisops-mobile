import api from "../../../api/api";
import sessionStore from "../../offlineChecklists/sessionStore";
import { buildMultipartFormData, expandNestedFormPayload } from "./helpers";
import { extractRecordData } from "../../../utils/apiResponse";
import { stableUuidFromValue } from "../../../utils/syncIdentifiers";

const OPERATION_OPEN = "open";
const OPERATION_CLOSE = "close";

const getArray = (value) => (Array.isArray(value) ? value : []);

const normalizeMileage = (value) => {
  if (value == null) {
    return null;
  }

  const numeric = parseInt(String(value).replace(/\D/g, ""), 10);
  return Number.isFinite(numeric) ? numeric : null;
};

const getSessionIdFromMeta = (meta = {}) => {
  if (meta.checklistSessionId) return meta.checklistSessionId;
  if (meta.localSessionId) return meta.localSessionId;
  if (meta.sessionId) return meta.sessionId;
  return null;
};

const shouldRequireChecklist = (meta = {}) => {
  if (Object.prototype.hasOwnProperty.call(meta, "requireChecklistId")) {
    return Boolean(meta.requireChecklistId);
  }
  if (Object.prototype.hasOwnProperty.call(meta, "requiresChecklist")) {
    return Boolean(meta.requiresChecklist);
  }
  if (meta.checklistSessionId) {
    return true;
  }
  if (meta.localSessionId) {
    return true;
  }
  return false;
};

const resolveChecklistDependency = async (meta = {}) => {
  if (!shouldRequireChecklist(meta)) {
    return { ready: true, checklistId: meta.checklistId ?? null, session: null };
  }

  const sessionId = getSessionIdFromMeta(meta);
  if (!sessionId) {
    return {
      ready: false,
      reason: "Checklist ainda não disponível para sincronização do RDA.",
    };
  }

  const session = await sessionStore.getSession(sessionId);
  const checklistId = meta.checklistId ?? session?.serverChecklistId ?? null;

  if (!checklistId) {
    return {
      ready: false,
      reason: "Checklist ainda não sincronizado.",
    };
  }

  return { ready: true, checklistId, session, sessionId };
};

const resolveRouteId = async (entry) => {
  const meta = entry?.meta || {};
  if (meta.routeId) {
    return { ready: true, routeId: meta.routeId };
  }
  if (entry?.payload?.route_id) {
    return { ready: true, routeId: entry.payload.route_id };
  }

  const sessionId = meta.routeSessionId || meta.localSessionId || null;
  if (!sessionId) {
    return {
      ready: false,
      reason: "RDA ainda não disponível para atualização.",
    };
  }

  const session = await sessionStore.getSession(sessionId);
  const routeId = session?.serverRouteId ?? null;

  if (!routeId) {
    return {
      ready: false,
      reason: "RDA ainda não sincronizado no servidor.",
    };
  }

  return { ready: true, routeId, session, sessionId };
};

const normalizePayload = (payload = {}) => ({ ...payload });

const resolveEntityIdForEntry = (meta = {}, payload = {}, session = null) =>
  meta.entityId ??
  payload.entity_id ??
  payload.entityId ??
  session?.entityId ??
  session?.routeSnapshot?.entity_id ??
  session?.routeSnapshot?.entityId ??
  null;

const prepareRoutePayloadForMultipart = (payload = {}) => {
  const next = expandNestedFormPayload(payload, [
    "opening_additional_data",
    "closing_additional_data",
  ]);
  delete next.contract_id;
  return next;
};

const extractResponseId = (response) => {
  const record = extractRecordData(response, null, ["route"]);
  return record?.id ?? response?.data?.id ?? null;
};

const processOpenRoute = async (entry) => {
  const meta = entry?.meta || {};
  const payload = normalizePayload(entry?.payload);
  const attachments = getArray(entry?.attachments);

  const checklistDependency = await resolveChecklistDependency(meta);
  if (!checklistDependency.ready) {
    return {
      status: "pending",
      message: checklistDependency.reason,
    };
  }

  const { checklistId, sessionId } = checklistDependency;
  if (checklistId && payload.checklist_id == null && meta.injectChecklistId !== false) {
    payload.checklist_id = checklistId;
  }

  const routeUuid =
    payload.uuid ||
    payload.client_uuid ||
    stableUuidFromValue(
      meta.clientRouteUuid ||
        entry?.id ||
        sessionId ||
        payload.client_uuid ||
        payload.vehicle_id
    );
  payload.uuid = routeUuid;
  payload.client_uuid = payload.client_uuid || routeUuid;

  const form = await buildMultipartFormData({
    payload: prepareRoutePayloadForMultipart(payload),
    attachments,
    meta,
  });

  const response = await api.post("/routes", form, {
    headers: { "Content-Type": "multipart/form-data" },
  });

  const createdId = extractResponseId(response);

  if (sessionId && createdId) {
    await sessionStore.updateSession(sessionId, {
      serverRouteId: createdId,
    });
  }

  return {
    status: "sent",
    metaPatch: createdId ? { routeId: createdId } : undefined,
  };
};

const processCloseRoute = async (entry) => {
  const meta = entry?.meta || {};
  const payload = normalizePayload(entry?.payload);
  const attachments = getArray(entry?.attachments);

  const checklistDependency = await resolveChecklistDependency(meta);
  if (!checklistDependency.ready) {
    return {
      status: "pending",
      message: checklistDependency.reason,
    };
  }

  if (
    checklistDependency.checklistId &&
    payload.checklist_id == null &&
    meta.injectChecklistId === true
  ) {
    payload.checklist_id = checklistDependency.checklistId;
  }

  const routeDependency = await resolveRouteId(entry);
  if (!routeDependency.ready) {
    return {
      status: "pending",
      message: routeDependency.reason,
    };
  }

  const { routeId, sessionId, session } = routeDependency;
  const entityId = resolveEntityIdForEntry(meta, payload, session);
  const includeEntity = entityId != null;
  if (includeEntity && payload.entity_id == null) {
    payload.entity_id = entityId;
  }

  const form = await buildMultipartFormData({
    payload: prepareRoutePayloadForMultipart({ _method: "PUT", ...payload }),
    attachments,
    meta: {
      ...meta,
      includeEntity,
      entityId,
    },
  });

  await api.post(`/routes/${routeId}`, form, {
    headers: { "Content-Type": "multipart/form-data" },
  });

  const vehicleId =
    payload.vehicle_id ??
    meta.vehicleId ??
    session?.vehicleId ??
    session?.routeSnapshot?.vehicle_id ??
    null;
  const mileageValue = normalizeMileage(
    payload.mileage_end ?? meta.mileageEnd ?? session?.closingMileage ?? null
  );

  if (vehicleId && mileageValue != null) {
    const vehiclePayload = { mileage: mileageValue };
    if (includeEntity) {
      vehiclePayload.entity_id = entityId;
    }
    try {
      await api.put(`/vehicles/${vehicleId}`, vehiclePayload);
    } catch (vehicleError) {
      console.warn(
        "Falha ao atualizar hodômetro do veículo após fechamento do RDA",
        vehicleError
      );
    }
  }

  if (sessionId) {
    try {
      await sessionStore.updateSession(sessionId, {
        serverRouteId: routeId,
        closingAdditionalData: {},
        closingMileage: "",
        closingDestination: "",
        closingOdometerPhoto: null,
        closingChecklistQueueEntryId: null,
        closingRouteQueueEntryId: null,
      });
      await sessionStore.resolveSession(sessionId, {
        routeId,
        status: "synced",
      });
    } catch (sessionError) {
      console.warn(
        "Falha ao atualizar sessão local após fechamento do RDA",
        sessionError
      );
    }
  }

  return {
    status: "sent",
    metaPatch: { routeId },
  };
};

export default async function processRdaSubmission(entry) {
  const operation = entry?.meta?.operation || OPERATION_OPEN;

  if (operation === OPERATION_CLOSE) {
    return processCloseRoute(entry);
  }

  return processOpenRoute(entry);
}
