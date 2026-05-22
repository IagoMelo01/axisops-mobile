import axios from 'axios';
import secureStorage from '../utils/secureStorage';
import syncQueueService from '../services/syncQueue/syncQueueService';

const env = typeof process !== 'undefined' ? process.env || {} : {};

export const API_BASE_URL =
  env.EXPO_PUBLIC_API_BASE_URL || 'http://10.0.2.2:8000/api';

export const STORAGE_BASE_URL =
  env.EXPO_PUBLIC_STORAGE_BASE_URL ||
  API_BASE_URL.replace(/\/api\/?$/i, '').replace(/\/$/, '') + '/storage';

const api = axios.create({
  baseURL: API_BASE_URL,
});

syncQueueService.setQueueBaseUrl(api.defaults.baseURL);

const CHECKLIST_DEBUG_ENDPOINTS = [
  /\/checklists(\/|$)/i,
  /\/answers(\/|$)/i,
  /\/sync\/push\/checklists(\/|$)/i,
  /\/routes(\/|$)/i,
  /\/vehicles(\/|$)/i,
];

const getDebugUrl = (config = {}) => {
  const rawUrl = config.url || '';
  if (!rawUrl) return '/';
  if (/^https?:\/\//i.test(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      return `${parsed.pathname || '/'}${parsed.search || ''}`;
    } catch {
      return rawUrl;
    }
  }
  return rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
};

const shouldLogChecklistRequest = (config = {}) => {
  const url = getDebugUrl(config);
  return CHECKLIST_DEBUG_ENDPOINTS.some((pattern) => pattern.test(url));
};

const summarizeFormData = (data) => {
  const parts = Array.isArray(data?._parts) ? data._parts : null;
  if (!parts) {
    return { kind: 'form-data', fields: 'unavailable' };
  }

  const fields = [];
  const files = [];
  const identifiers = {};
  const identifierKeys = new Set([
    'uuid',
    'client_uuid',
    'checklist_id',
    'question_id',
    'entity_id',
    'vehicle_id',
    'checklist_template_id',
  ]);

  parts.forEach((part) => {
    if (!Array.isArray(part) || part.length < 2) return;
    const [key, value] = part;
    const field = String(key);
    const isFile =
      value &&
      typeof value === 'object' &&
      (typeof value.uri === 'string' ||
        typeof value.name === 'string' ||
        typeof value.type === 'string');

    if (isFile) {
      files.push({
        field,
        name: value.name || null,
        type: value.type || value.mimeType || null,
        hasUri: Boolean(value.uri),
      });
      return;
    }

    fields.push(field);
    if (identifierKeys.has(field)) {
      identifiers[field] = value == null ? null : String(value);
    }
  });

  return { kind: 'form-data', fields, files, identifiers };
};

const summarizeRequestData = (data) => {
  if (!data) return { kind: 'empty' };
  if (typeof FormData !== 'undefined' && data instanceof FormData) {
    return summarizeFormData(data);
  }
  if (Array.isArray(data?._parts)) {
    return summarizeFormData(data);
  }
  if (typeof data === 'object') {
    return {
      kind: 'object',
      keys: Object.keys(data),
      identifiers: {
        uuid: data.uuid ?? null,
        client_uuid: data.client_uuid ?? null,
        checklist_id: data.checklist_id ?? data.checklistId ?? null,
        question_id: data.question_id ?? data.questionId ?? null,
        entity_id: data.entity_id ?? data.entityId ?? null,
      },
    };
  }
  return { kind: typeof data };
};

const summarizeResponseData = (data) => {
  if (!data || typeof data !== 'object') {
    return { type: typeof data };
  }
  return {
    keys: Object.keys(data),
    dataKeys: data.data && typeof data.data === 'object' ? Object.keys(data.data) : [],
    id: data.id ?? data.data?.id ?? null,
    message: data.message ?? data.error ?? null,
  };
};

const logChecklistApi = (event, config = {}, details = {}) => {
  if (!shouldLogChecklistRequest(config)) return;
  const method = String(config.method || 'get').toUpperCase();
  console.log(`[api:${event}]`, {
    method,
    url: getDebugUrl(config),
    baseURL: config.baseURL || api.defaults.baseURL,
    debugTraceId: config.debugTraceId || null,
    ...details,
  });
};

api.interceptors.request.use(async (config) => {
  const token = await secureStorage.getItemAsync('token');
  if (token && !config.headers?.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    const publicPaths = ['/login'];
    const isPublicRequest = publicPaths.some((path) => config?.url?.includes(path));

    if (!isPublicRequest && !config?.headers?.Authorization) {
      // Ajuda a diagnosticar 401 em ambiente de dev
      // Não loga o token por segurança
      // eslint-disable-next-line no-console
      console.warn('[auth] Sem Authorization na requisição:', config?.url);
    }
  }
  logChecklistApi('request', config, {
    hasAuthorization: Boolean(config.headers?.Authorization),
    payload: summarizeRequestData(config.data),
    params: config.params || null,
  });
  return config;
});

api.interceptors.response.use(
  (response) => {
    logChecklistApi('response', response.config, {
      status: response.status,
      response: summarizeResponseData(response.data),
    });
    return response;
  },
  async (error) => {
    logChecklistApi('error', error?.config, {
      status: error?.response?.status || null,
      message: error?.message || null,
      response: summarizeResponseData(error?.response?.data),
    });
    try {
      const shouldQueue = await syncQueueService.shouldQueueAxiosError(error);
      if (!shouldQueue) {
        return Promise.reject(error);
      }

      const queuedEntry = await syncQueueService.enqueueFailedRequest(error.config);
      if (!queuedEntry?.id) {
        return Promise.reject(error);
      }

      const offlineError = new Error(
        'Requisicao salva na fila de sincronizacao offline.'
      );
      offlineError.name = 'OfflineQueueError';
      offlineError.queuedOffline = true;
      offlineError.queueEntry = queuedEntry;
      offlineError.originalError = error;
      return Promise.reject(offlineError);
    } catch (queueError) {
      console.warn('[sync-queue] Falha ao enfileirar requisicao offline', queueError);
      return Promise.reject(error);
    }
  }
);

export default api;
