const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const toHexByte = (value) => value.toString(16).padStart(2, "0");

const createRandomBytes = (length) => {
  const bytes = new Array(length).fill(0);

  if (globalThis?.crypto?.getRandomValues) {
    const typed = new Uint8Array(length);
    globalThis.crypto.getRandomValues(typed);
    return Array.from(typed);
  }

  return bytes.map(() => Math.floor(Math.random() * 256));
};

const formatUuidFromHex = (hex) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20
  )}-${hex.slice(20, 32)}`;

const fnv1a = (value, seed = 0x811c9dc5) => {
  let hash = seed >>> 0;
  const text = String(value);

  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return hash >>> 0;
};

export const isUuid = (value) =>
  typeof value === "string" && UUID_PATTERN.test(value.trim());

export const createUuid = () => {
  if (globalThis?.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  const bytes = createRandomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.map(toHexByte).join("");
  return formatUuidFromHex(hex);
};

export const stableUuidFromValue = (value, fallback = null) => {
  const source =
    value !== undefined && value !== null && String(value).trim().length
      ? String(value).trim()
      : fallback;

  if (!source) {
    return createUuid();
  }

  if (isUuid(source)) {
    return source.toLowerCase();
  }

  const chunks = [];
  for (let index = 0; index < 4; index += 1) {
    chunks.push(
      fnv1a(`${source}:${index}`, 0x811c9dc5 + index)
        .toString(16)
        .padStart(8, "0")
    );
  }

  const chars = chunks.join("").slice(0, 32).split("");
  chars[12] = "5";
  chars[16] = ["8", "9", "a", "b"][parseInt(chars[16], 16) % 4];

  return formatUuidFromHex(chars.join(""));
};

export default {
  createUuid,
  isUuid,
  stableUuidFromValue,
};
