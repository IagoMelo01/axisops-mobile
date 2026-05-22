import api from '../../api/api';
import cacheService from './cacheService';
import { CacheKeys } from './cacheKeys';

const QUESTIONS_ENDPOINT = '/questions';
const TEMPLATE_SCOPE_PREFIX = 'template';
const ENTITY_SCOPE_PREFIX = 'entity';

const normalizeList = (value) => {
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

const normalizeId = (value) => {
  if (value === undefined || value === null) {
    return null;
  }
  return String(value);
};

export const buildChecklistQuestionsScope = (templateId, entityId = null) => {
  const normalizedTemplateId = normalizeId(templateId);
  if (normalizedTemplateId === null) {
    return null;
  }

  const templatePart = `${TEMPLATE_SCOPE_PREFIX}:${normalizedTemplateId}`;

  if (entityId === undefined || entityId === null) {
    return [templatePart];
  }

  const normalizedEntityId = normalizeId(entityId);
  return [`${ENTITY_SCOPE_PREFIX}:${normalizedEntityId}`, templatePart];
};

export const fetchChecklistQuestions = async (templateId, options = {}) => {
  const normalizedTemplateId = normalizeId(templateId);
  if (normalizedTemplateId === null) {
    return [];
  }

  const params = { template_id: normalizedTemplateId };
  if (options.entityId !== undefined && options.entityId !== null) {
    params.entity_id = options.entityId;
  }

  const response = await api.get(QUESTIONS_ENDPOINT, { params });
  return normalizeList(response?.data);
};

export const getCachedChecklistQuestions = (templateId, options = {}, defaultValue = []) => {
  const scope = buildChecklistQuestionsScope(templateId, options.entityId);
  if (!scope) {
    return Promise.resolve(defaultValue);
  }
  return cacheService.getScoped(CacheKeys.CHECKLIST_QUESTIONS, scope, defaultValue);
};

export const setCachedChecklistQuestions = (templateId, questions, options = {}) => {
  const scope = buildChecklistQuestionsScope(templateId, options.entityId);
  if (!scope) {
    return Promise.resolve();
  }
  const list = normalizeList(questions);
  return cacheService.setScoped(CacheKeys.CHECKLIST_QUESTIONS, scope, list);
};

export const syncChecklistQuestions = (
  templateId,
  options = {}
) => {
  const scope = buildChecklistQuestionsScope(templateId, options.entityId);
  if (!scope) {
    return Promise.resolve([]);
  }

  return cacheService.syncScoped(
    CacheKeys.CHECKLIST_QUESTIONS,
    scope,
    () => fetchChecklistQuestions(templateId, { entityId: options.entityId }),
    { fallbackToCache: true, force: Boolean(options.force) }
  );
};

export const syncChecklistQuestionsForTemplates = async (
  templates,
  options = {}
) => {
  if (!Array.isArray(templates) || templates.length === 0) {
    return [];
  }

  const promises = templates
    .map((item) => normalizeId(item?.id ?? item))
    .filter((templateId) => templateId !== null)
    .map((templateId) =>
      syncChecklistQuestions(templateId, options).catch((error) => {
        console.warn(
          `[cache] Failed to sync checklist questions for template ${templateId}`,
          error
        );
        return null;
      })
    );

  return Promise.all(promises);
};

export default {
  buildChecklistQuestionsScope,
  fetchChecklistQuestions,
  getCachedChecklistQuestions,
  setCachedChecklistQuestions,
  syncChecklistQuestions,
  syncChecklistQuestionsForTemplates,
};
