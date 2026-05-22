import { Platform } from "react-native";

export const appendFormDataPayload = (form, payload = {}) => {
  if (!form || typeof form.append !== "function") {
    return;
  }

  Object.entries(payload).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") {
      return;
    }

    if (value instanceof Date) {
      form.append(key, value.toISOString());
      return;
    }

    if (typeof value === "object") {
      form.append(key, JSON.stringify(value));
      return;
    }

    form.append(key, String(value));
  });
};

export const appendAttachment = async (form, attachment) => {
  if (!form || typeof form.append !== "function") {
    return;
  }
  if (!attachment?.uri || !attachment.field) {
    return;
  }

  const name = attachment.name || `${attachment.field}.jpg`;
  const type = attachment.mimeType || "application/octet-stream";

  if (Platform.OS === "web") {
    const response = await fetch(attachment.uri);
    const blob = await response.blob();
    form.append(attachment.field, blob, name);
    return;
  }

  form.append(attachment.field, {
    uri: attachment.uri,
    name,
    type,
  });
};

export const expandNestedFormPayload = (payload = {}, keys = []) => {
  const next = { ...(payload || {}) };

  keys.forEach((key) => {
    const value = next[key];
    if (!value || typeof value !== "object" || value instanceof Date) {
      return;
    }

    delete next[key];

    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (item && typeof item === "object" && !(item instanceof Date)) {
          Object.entries(item).forEach(([childKey, childValue]) => {
            next[`${key}[${index}][${childKey}]`] = childValue;
          });
          return;
        }
        next[`${key}[${index}]`] = item;
      });
      return;
    }

    Object.entries(value).forEach(([childKey, childValue]) => {
      next[`${key}[${childKey}]`] = childValue;
    });
  });

  return next;
};

export const buildMultipartFormData = async (
  { payload = {}, attachments = [], meta = {}, entityField = "entity_id" } = {}
) => {
  const form = new FormData();
  appendFormDataPayload(form, payload);

  if (
    meta?.includeEntity &&
    meta?.entityId !== undefined &&
    meta?.entityId !== null &&
    meta?.entityId !== ""
  ) {
    form.append(entityField, String(meta.entityId));
  }

  for (const attachment of attachments) {
    // eslint-disable-next-line no-await-in-loop
    await appendAttachment(form, attachment);
  }

  return form;
};

export default {
  appendFormDataPayload,
  appendAttachment,
  expandNestedFormPayload,
  buildMultipartFormData,
};
