const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const unwrapAxiosData = (responseOrData) => {
  if (
    isPlainObject(responseOrData) &&
    Object.prototype.hasOwnProperty.call(responseOrData, "data")
  ) {
    return responseOrData.data;
  }
  return responseOrData;
};

export function extractListData(responseOrData, fallback = []) {
  const data = unwrapAxiosData(responseOrData);

  if (Array.isArray(data)) {
    return data;
  }

  if (!isPlainObject(data)) {
    return fallback;
  }

  const candidates = [
    data.data,
    data.items,
    data.results,
    data.records,
    data.entities,
    data.users,
    data.cities,
    data.companies,
    data.contracts,
    data.vehicles,
    data.checklists,
    data.questions,
  ];

  const list = candidates.find(Array.isArray);
  return Array.isArray(list) ? list : fallback;
}

export function extractRecordData(responseOrData, fallback = null, preferredKeys = []) {
  const data = unwrapAxiosData(responseOrData);

  if (!isPlainObject(data)) {
    return fallback;
  }

  const keys = [
    ...preferredKeys,
    "data",
    "entity",
    "user",
    "city",
    "company",
    "contract",
    "vehicle",
    "checklist",
    "checklist_template",
    "template",
    "question",
    "route",
  ];

  for (const key of keys) {
    const value = data[key];
    if (isPlainObject(value)) {
      return value;
    }
  }

  return Object.prototype.hasOwnProperty.call(data, "id") ? data : fallback;
}

export function getApiErrorMessage(error, fallback = "Falha na operação.") {
  if (error?.response?.data?.message) {
    return String(error.response.data.message);
  }
  if (error?.response?.data?.error) {
    return String(error.response.data.error);
  }
  if (typeof error?.message === "string" && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export default {
  extractListData,
  extractRecordData,
  getApiErrorMessage,
};
