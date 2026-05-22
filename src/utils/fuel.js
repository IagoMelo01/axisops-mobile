export const AVAILABLE_FUEL_TYPES = [
  "Diesel S10",
  "Diesel S500",
  "Diesel",
  "Gasolina",
  "Etanol",
  "GNV",
  "Elétrico",
  "Híbrido",
];

const normalizeText = (value) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");

export const normalizeFuelTypes = (input) => {
  if (!input) return [];

  const values = Array.isArray(input)
    ? input
    : String(input)
        .split(/[,;\n]/)
        .map((entry) => entry.trim())
        .filter(Boolean);

  const unique = new Map();
  values.forEach((value) => {
    const normalized = normalizeText(value);
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (!unique.has(key)) {
      unique.set(key, normalized);
    }
  });

  return Array.from(unique.values());
};

const orderMap = new Map(
  AVAILABLE_FUEL_TYPES.map((fuel, index) => [fuel.toLowerCase(), index])
);

export const orderFuelTypes = (types = []) => {
  return [...types].sort((a, b) => {
    const aKey = a.toLowerCase();
    const bKey = b.toLowerCase();
    const aIndex = orderMap.has(aKey) ? orderMap.get(aKey) : Number.POSITIVE_INFINITY;
    const bIndex = orderMap.has(bKey) ? orderMap.get(bKey) : Number.POSITIVE_INFINITY;

    if (aIndex === bIndex) {
      return a.localeCompare(b, "pt-BR");
    }

    return aIndex - bIndex;
  });
};
