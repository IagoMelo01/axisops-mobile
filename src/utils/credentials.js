const DEFAULT_SALT = 'axisops-offline-credentials::v1';

const normalizeEmail = (value) => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.toLowerCase();
};

const toCharCodes = (input) => {
  return Array.from(input).map((char) => char.charCodeAt(0));
};

const fnv1a64 = (input) => {
  let hash = BigInt('0xcbf29ce484222325');
  const prime = BigInt('0x100000001b3');
  for (let i = 0; i < input.length; i += 1) {
    hash ^= BigInt(input[i]);
    hash *= prime;
    hash &= BigInt('0xffffffffffffffff');
  }
  return hash;
};

const deriveCredentialHash = (email, password) => {
  if (!email || !password) {
    return null;
  }

  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    return null;
  }

  const material = `${DEFAULT_SALT}:${normalizedEmail}:${password}`;
  const codes = toCharCodes(material);
  const hash = fnv1a64(codes);
  return hash.toString(16).padStart(16, '0');
};

const buildUserSummary = (rawProfile) => {
  if (!rawProfile || typeof rawProfile !== 'object') {
    return null;
  }

  const base = rawProfile.user && typeof rawProfile.user === 'object' ? rawProfile.user : rawProfile;
  const userId = base?.id ?? base?.user_id ?? base?.userId ?? null;
  const email = normalizeEmail(base?.email ?? rawProfile?.email ?? null);
  const name =
    base?.name ??
    base?.full_name ??
    base?.fullName ??
    base?.display_name ??
    rawProfile?.name ??
    null;
  const role = rawProfile?.role ?? base?.role ?? null;

  return {
    id: userId,
    name: name || null,
    email: email || null,
    role: role || null,
  };
};

export { normalizeEmail, deriveCredentialHash, buildUserSummary };
