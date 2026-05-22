const slugify = (value = "") =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "_")
    .toLowerCase();

const looksLikeFieldArray = (value) =>
  Array.isArray(value) &&
  value.some(
    (item) =>
      item &&
      typeof item === "object" &&
      ("label" in item || "key" in item || "name" in item || "title" in item)
  );

const inspectForFieldArrays = (value, seenNodes, results) => {
  if (!value || typeof value !== "object") return;
  if (seenNodes.has(value)) return;
  seenNodes.add(value);

  if (Array.isArray(value)) {
    if (looksLikeFieldArray(value)) {
      results.push(value);
    }
    value.forEach((entry) => inspectForFieldArrays(entry, seenNodes, results));
    return;
  }

  Object.values(value).forEach((child) =>
    inspectForFieldArrays(child, seenNodes, results)
  );
};

const candidateArraysFromObject = (source, keys = []) => {
  const collected = [];
  const seenNodes = new WeakSet();
  const seeds = keys.length
    ? keys
        .map((key) => (key ? source?.[key] : null))
        .filter((value) => value !== undefined && value !== null)
    : [source];

  seeds.forEach((seed) => {
    inspectForFieldArrays(seed, seenNodes, collected);
  });

  return collected.flat();
};

export const stageMatchesClosing = (stage) => {
  const normalized = String(stage || "").toLowerCase();
  if (!normalized) return true;
  if (
    normalized.includes("closing") ||
    normalized.includes("fech") ||
    normalized.includes("close")
  ) {
    return true;
  }
  if (
    normalized.includes("both") ||
    normalized.includes("todos") ||
    normalized.includes("all")
  ) {
    return true;
  }
  if (normalized.includes("admin")) {
    return true;
  }
  return false;
};

export const stageMatchesOpening = (stage) => {
  const normalized = String(stage || "").toLowerCase();
  if (!normalized) return true;
  if (
    normalized.includes("opening") ||
    normalized.includes("open") ||
    normalized.includes("abert")
  ) {
    return true;
  }
  if (
    normalized.includes("both") ||
    normalized.includes("todos") ||
    normalized.includes("all")
  ) {
    return true;
  }
  return false;
};

const normalizeOptions = (options) => {
  if (!options) return [];
  const source = Array.isArray(options)
    ? options
    : String(options)
        .split(/\r?\n|,/)
        .map((option) => option.trim())
        .filter(Boolean);
  return source.map((option) => String(option).trim()).filter(Boolean);
};

const normalizeFields = (
  fields,
  { fallbackStage, group, defaultType = "text" } = {}
) => {
  if (!Array.isArray(fields)) return [];
  return fields
    .map((field) => {
      if (!field) return null;
      const label = String(
        field.label || field.name || field.title || field.key || ""
      ).trim();
      if (!label) return null;
      const key = String(field.key || slugify(label)).trim();
      if (!key) return null;
      const rawType = String(field.type || defaultType || "text").toLowerCase();
      // Mapear alguns alias comuns
      const type =
        rawType === "bool" || rawType === "checkbox" || rawType === "switch"
          ? "boolean"
          : rawType === "dropdown" || rawType === "list"
          ? "select"
          : rawType === "textarea" || rawType === "multiline"
          ? "textarea"
          : rawType === "int" || rawType === "float" || rawType === "decimal"
          ? "number"
          : rawType;
      const stageValue = fallbackStage || field.stage || field.etapa || field.fase || "closing";
      const options = normalizeOptions(
        field.options || field.optionsText || field.choices || field.values
      );
      return {
        key,
        label,
        type,
        stage: stageValue,
        is_required: Boolean(field.is_required),
        options,
        group,
      };
    })
    .filter(Boolean);
};

const mergeByKey = (fields) => {
  const map = new Map();
  fields.forEach((field) => {
    if (!field?.key) return;
    if (!map.has(field.key)) {
      map.set(field.key, field);
      return;
    }
    const existing = map.get(field.key);
    map.set(field.key, {
      ...existing,
      ...field,
      options: field.options?.length ? field.options : existing.options,
    });
  });
  return Array.from(map.values());
};

export const extractContractClosingFields = (contract = {}, route = {}) => {
  const contractRouteFields = candidateArraysFromObject(contract, [
    "route_additional_fields",
    "routeAdditionalFields",
  ]);
  const routeLevelFields = candidateArraysFromObject(route, [
    "route_additional_fields",
    "routeAdditionalFields",
    "closing_additional_fields",
    "closingAdditionalFields",
  ]);
  const nestedContractRouteFields = candidateArraysFromObject(contract, [
    "additional_fields",
    "closing_additional_fields",
  ]);
  const nestedRouteContractFields = candidateArraysFromObject(route?.contract, [
    "route_additional_fields",
    "routeAdditionalFields",
    "closing_additional_fields",
  ]);

  const routeFields = mergeByKey(
    normalizeFields(
      [
        ...contractRouteFields,
        ...routeLevelFields,
        ...nestedContractRouteFields,
        ...nestedRouteContractFields,
      ],
      {
        group: "route",
      }
    ).filter((field) => stageMatchesClosing(field.stage))
  );

  const contractAdministrativeFields = candidateArraysFromObject(contract, [
    "administrative_additional_fields",
    "administrativeAdditionalFields",
  ]);
  const routeAdministrativeFields = candidateArraysFromObject(route, [
    "administrative_additional_fields",
    "administrativeAdditionalFields",
  ]);
  const nestedContractAdministrativeFields = candidateArraysFromObject(contract, [
    "additional_fields",
    "administrative",
  ]);
  const nestedRouteAdministrativeFields = candidateArraysFromObject(route?.contract, [
    "administrative_additional_fields",
    "administrativeAdditionalFields",
  ]);

  const administrativeFields = mergeByKey(
    normalizeFields(
      [
        ...contractAdministrativeFields,
        ...routeAdministrativeFields,
        ...nestedContractAdministrativeFields,
        ...nestedRouteAdministrativeFields,
      ],
      {
        fallbackStage: "administrative",
        group: "administrative",
      }
    )
  );

  const groups = [];
  if (routeFields.length) {
    groups.push({
      key: "route",
      title: "Campos adicionais do contrato",
      description:
        "Informações configuradas no contrato para abertura ou fechamento do RDO.",
      fields: routeFields,
    });
  }
  if (administrativeFields.length) {
    groups.push({
      key: "administrative",
      title: "Campos administrativos",
      description:
        "Dados exigidos pela equipe administrativa durante o encerramento do RDO.",
      fields: administrativeFields,
    });
  }

  const fields = [...routeFields, ...administrativeFields];

  return {
    fields,
    groups,
  };
};

export const extractContractOpeningFields = (contract = {}, route = {}) => {
  const contractRouteFields = candidateArraysFromObject(contract, [
    "route_additional_fields",
    "routeAdditionalFields",
    "opening_additional_fields",
    "openingAdditionalFields",
  ]);
  const routeLevelFields = candidateArraysFromObject(route, [
    "route_additional_fields",
    "routeAdditionalFields",
    "opening_additional_fields",
    "openingAdditionalFields",
  ]);
  const nestedContractRouteFields = candidateArraysFromObject(contract, [
    "additional_fields",
    "opening_additional_fields",
  ]);
  const nestedRouteContractFields = candidateArraysFromObject(route?.contract, [
    "route_additional_fields",
    "routeAdditionalFields",
    "opening_additional_fields",
    "openingAdditionalFields",
  ]);

  const routeFields = mergeByKey(
    normalizeFields(
      [
        ...contractRouteFields,
        ...routeLevelFields,
        ...nestedContractRouteFields,
        ...nestedRouteContractFields,
      ],
      {
        group: "route",
      }
    ).filter((field) => stageMatchesOpening(field.stage))
  );

  const groups = [];
  if (routeFields.length) {
    groups.push({
      key: "route",
      title: "Campos adicionais do contrato",
      description: "Informações configuradas no contrato para abertura do RDA.",
      fields: routeFields,
    });
  }

  return {
    fields: routeFields,
    groups,
  };
};
