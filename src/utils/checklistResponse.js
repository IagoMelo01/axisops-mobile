import { extractRecordData } from "./apiResponse";

const getNestedId = (value) =>
  value && typeof value === "object" ? value.id ?? value.value ?? null : null;

export function normalizeChecklistRecord(responseOrData, fallback = {}) {
  const record = extractRecordData(responseOrData, null, ["checklist"]) || {};
  const fallbackRecord =
    fallback && typeof fallback === "object" && !Array.isArray(fallback)
      ? fallback
      : {};

  const id =
    record.id ??
    record.checklist_id ??
    record.checklistId ??
    fallbackRecord.id ??
    fallbackRecord.checklistId ??
    null;

  const templateId =
    record.checklist_template_id ??
    record.checklistTemplateId ??
    record.template_id ??
    record.templateId ??
    getNestedId(record.checklist_template) ??
    getNestedId(record.template) ??
    fallbackRecord.checklist_template_id ??
    fallbackRecord.checklistTemplateId ??
    fallbackRecord.template_id ??
    fallbackRecord.templateId ??
    null;

  const entityId =
    record.entity_id ??
    record.entityId ??
    getNestedId(record.entity) ??
    fallbackRecord.entity_id ??
    fallbackRecord.entityId ??
    null;

  return {
    ...record,
    id,
    checklist_id: record.checklist_id ?? id,
    checklistId: record.checklistId ?? id,
    checklist_template_id: record.checklist_template_id ?? templateId,
    checklistTemplateId: record.checklistTemplateId ?? templateId,
    entity_id: record.entity_id ?? entityId,
    entityId: record.entityId ?? entityId,
  };
}

export default {
  normalizeChecklistRecord,
};
