import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import * as LocalAuthentication from 'expo-local-authentication';
import secureStorage from '../utils/secureStorage';
import api from '../api/api';
import { syncReferenceData } from '../services/offlineData/syncReferenceData';
import { resolveEntityId } from '../utils/entity';
import outboxService from '../services/outbox/outboxService';
import {
  deriveCredentialHash,
  buildUserSummary,
  normalizeEmail,
} from '../utils/credentials';
import { fetchNetworkState } from '../services/network/netInfoAdapter';

const TOKEN_KEY = 'token';
const PROFILE_KEY = 'profile';
const OFFLINE_USED_KEY = 'offline-used';
const OFFLINE_CREDENTIALS_KEY = 'offline-credentials';
const BIOMETRIC_PREF_KEY = 'biometric-pref';
const BIOMETRIC_CREDENTIALS_KEY = 'biometric-credentials';

const defaultOfflineUsage = { biometric: false, password: false };

const parseOfflineUsage = (raw) => {
  if (!raw) {
    return { ...defaultOfflineUsage };
  }

  if (raw === 'true') {
    return { biometric: true, password: true };
  }

  if (raw === 'false') {
    return { ...defaultOfflineUsage };
  }

  try {
    const parsed = JSON.parse(raw);
    return {
      biometric: Boolean(parsed?.biometric),
      password: Boolean(parsed?.password),
    };
  } catch (error) {
    console.warn('[auth] Falha ao interpretar indicador de sessão offline.', error);
    return { ...defaultOfflineUsage };
  }
};

const serializeOfflineUsage = (usage) =>
  JSON.stringify({
    biometric: Boolean(usage?.biometric),
    password: Boolean(usage?.password),
  });

const parseCredentialRecord = (raw) => {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.hash) {
      return null;
    }
    return {
      version: parsed.version ?? 1,
      hash: parsed.hash,
      email: parsed.email ? normalizeEmail(parsed.email) : null,
      user: parsed.user ?? null,
      storedAt: parsed.storedAt ?? null,
    };
  } catch (error) {
    console.warn('[auth] Falha ao interpretar credenciais offline.', error);
    return null;
  }
};

const parseBiometricCredentials = (raw) => {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.email || !parsed?.password) {
      return null;
    }

    return {
      email: normalizeEmail(parsed.email),
      password: parsed.password,
      storedAt: parsed.storedAt ?? null,
    };
  } catch (error) {
    console.warn('[auth] Falha ao interpretar credenciais biométricas.', error);
    return null;
  }
};

const resolveNumber = (value) => {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  const numeric = Number(value);
  return Number.isNaN(numeric) ? null : numeric;
};

const extractEntityIdForSync = (rawProfile) => {
  if (!rawProfile || typeof rawProfile !== 'object') {
    return null;
  }

  const direct = resolveEntityId(rawProfile);
  if (direct !== null) {
    return direct;
  }

  const byKey =
    resolveNumber(rawProfile.entity_id) ??
    resolveNumber(rawProfile.entityId) ??
    resolveNumber(rawProfile.entityID);
  if (byKey !== null) {
    return byKey;
  }

  if (rawProfile.entity) {
    const nested = extractEntityIdForSync(rawProfile.entity);
    if (nested !== null) {
      return nested;
    }
  }

  if (rawProfile.user) {
    const nested = extractEntityIdForSync(rawProfile.user);
    if (nested !== null) {
      return nested;
    }
  }

  return null;
};

const parseProfile = (rawProfile) => {
  if (!rawProfile) {
    return null;
  }

  try {
    return JSON.parse(rawProfile);
  } catch (error) {
    console.warn('[auth] Falha ao interpretar o perfil salvo localmente.', error);
    return null;
  }
};

export const AuthContext = createContext({
  user: null,
  setUser: () => {},
  role: null,
  entity: null,
  entityId: null,
  entities: [],
  refreshProfile: () => Promise.resolve(),
  loading: true,
  login: () => Promise.resolve(),
  logout: () => Promise.resolve(),
  resumeOfflineSession: () => Promise.reject(),
  resumeOfflineWithPassword: () => Promise.reject(),
  biometricSupported: false,
  offlineSessionAvailable: false,
  offlineSessionUsed: false,
  offlinePasswordAvailable: false,
  offlinePasswordUsed: false,
  requiresRevalidation: false,
  authStrategy: null,
  biometricStatus: null,
  clearBiometricStatus: () => {},
  biometricLoginEnabled: false,
  enableBiometricLogin: () => Promise.reject(),
  disableBiometricLogin: () => Promise.reject(),
  attemptBiometricLogin: () => Promise.reject(),
});

export function AuthProvider({ children }) {
  const [user, setUserState] = useState(null);
  const [role, setRole] = useState(null);
  const [entity, setEntity] = useState(null);
  const [entityId, setEntityId] = useState(null);
  const [entities, setEntities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [offlineSessionAvailable, setOfflineSessionAvailable] = useState(false);
  const [offlineUsage, setOfflineUsage] = useState({ ...defaultOfflineUsage });
  const [offlinePasswordAvailable, setOfflinePasswordAvailable] = useState(false);
  const [requiresRevalidation, setRequiresRevalidation] = useState(false);
  const [authStrategy, setAuthStrategy] = useState(null);
  const [storedOfflineProfile, setStoredOfflineProfile] = useState(null);
  const [storedCredentialRecord, setStoredCredentialRecord] = useState(null);
  const [biometricStatus, setBiometricStatus] = useState(null);
  const [biometricLoginEnabled, setBiometricLoginEnabled] = useState(false);
  const [biometricCredentials, setBiometricCredentials] = useState(null);
  const clearBiometricStatus = useCallback(() => {
    setBiometricStatus(null);
  }, []);

  const profileCooldownUntilRef = React.useRef(0);
  const profileLoadingRef = React.useRef(false);

  const offlineSessionUsed = offlineUsage.biometric || offlineUsage.password;
  const offlinePasswordUsed = offlineUsage.password;

  const applyProfileData = useCallback((rawProfile) => {
    if (!rawProfile) {
      setUserState(null);
      setRole(null);
      setEntity(null);
      setEntityId(null);
      setEntities([]);
      return;
    }

    const profile = rawProfile?.user ? rawProfile.user : rawProfile;
    const resolvedRole = rawProfile?.role || profile?.role || null;
    const resolvedEntity = rawProfile?.entity || profile?.entity || null;
    const resolvedEntityId =
      rawProfile?.entity_id ||
      profile?.entity_id ||
      resolvedEntity?.id ||
      null;

    const resolvedEntities =
      (Array.isArray(rawProfile?.entities) && rawProfile.entities) ||
      (Array.isArray(profile?.entities) && profile.entities) ||
      [];

    setUserState(profile || null);
    setRole(resolvedRole || null);
    setEntity(resolvedEntity || null);
    setEntityId(resolvedEntityId || null);
    setEntities(resolvedEntities);
  }, []);

  const persistOfflineUsage = useCallback(async (usage) => {
    const normalized = {
      biometric: Boolean(usage?.biometric),
      password: Boolean(usage?.password),
    };
    setOfflineUsage(normalized);
    await secureStorage.setItemAsync(OFFLINE_USED_KEY, serializeOfflineUsage(normalized));
    return normalized;
  }, []);

  const persistBiometricPreference = useCallback(async (enabled, credentials = null) => {
    if (!enabled) {
      await secureStorage.deleteItemAsync(BIOMETRIC_PREF_KEY);
      await secureStorage.deleteItemAsync(BIOMETRIC_CREDENTIALS_KEY);
      setBiometricLoginEnabled(false);
      setBiometricCredentials(null);
      return;
    }

    if (!credentials?.email || !credentials?.password) {
      throw new Error('Credenciais inválidas para biometria.');
    }

    const normalized = {
      email: normalizeEmail(credentials.email),
      password: credentials.password,
      storedAt: credentials.storedAt ?? new Date().toISOString(),
    };

    await secureStorage.setItemAsync(BIOMETRIC_PREF_KEY, 'true');
    await secureStorage.setItemAsync(BIOMETRIC_CREDENTIALS_KEY, JSON.stringify(normalized));
    setBiometricLoginEnabled(true);
    setBiometricCredentials(normalized);
  }, []);

  const persistSession = useCallback(
    async (token, rawProfile) => {
      if (token) {
        await secureStorage.setItemAsync(TOKEN_KEY, token);
        api.defaults.headers.common.Authorization = `Bearer ${token}`;
      }

      if (rawProfile) {
        await secureStorage.setItemAsync(
          PROFILE_KEY,
          JSON.stringify(rawProfile)
        );
        setStoredOfflineProfile(rawProfile);
      }

      const resetUsage = await persistOfflineUsage(defaultOfflineUsage);
      const hasSession = Boolean(token && rawProfile);
      const usageAvailable = !resetUsage.biometric && !resetUsage.password;
      setOfflineSessionAvailable(hasSession && usageAvailable);
      const hasStoredCredentials = Boolean(
        hasSession && storedCredentialRecord?.hash && storedCredentialRecord?.email
      );
      setOfflinePasswordAvailable(hasStoredCredentials && usageAvailable);
      setRequiresRevalidation(false);
      setAuthStrategy('online');
      applyProfileData(rawProfile || null);
    },
    [applyProfileData, persistOfflineUsage, storedCredentialRecord]
  );

  const clearSession = useCallback(async () => {
    await secureStorage.deleteItemAsync(TOKEN_KEY);
    await secureStorage.deleteItemAsync(PROFILE_KEY);
    await secureStorage.deleteItemAsync(OFFLINE_USED_KEY);
    await secureStorage.deleteItemAsync(OFFLINE_CREDENTIALS_KEY);
    setStoredOfflineProfile(null);
    setStoredCredentialRecord(null);
    delete api.defaults.headers.common.Authorization;
    setOfflineSessionAvailable(false);
    setOfflinePasswordAvailable(false);
    setOfflineUsage({ ...defaultOfflineUsage });
    setRequiresRevalidation(false);
    setAuthStrategy(null);
    applyProfileData(null);
    try {
      await outboxService.flushType('authRevalidation');
    } catch (error) {
      console.warn('[auth] Falha ao limpar fila de revalidação ao sair.', error);
    }
  }, [applyProfileData]);

  const resumeOfflineSession = useCallback(async () => {
    setBiometricStatus(null);

    let profile = storedOfflineProfile;
    if (!profile) {
      const serializedProfile = await secureStorage.getItemAsync(PROFILE_KEY);
      profile = parseProfile(serializedProfile);
      setStoredOfflineProfile(profile);
    }

    if (!profile) {
      throw new Error('Sessão offline indisponível. Faça login com internet.');
    }

    if (offlineUsage.biometric || offlineUsage.password) {
      throw new Error(
        'A autenticação offline já foi utilizada. Conecte-se para revalidar.'
      );
    }

    if (!biometricSupported) {
      throw new Error(
        'A autenticação biométrica não está configurada neste dispositivo.'
      );
    }

    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Confirme sua identidade',
        cancelLabel: 'Cancelar',
        disableDeviceFallback: false,
      });

      if (!result.success) {
        if (result.error === 'user_cancel' || result.error === 'system_cancel') {
          console.info('[auth][biometric] Autenticação offline cancelada pelo usuário.', {
            error: result.error,
          });
          const message = 'Autenticação cancelada pelo usuário.';
          setBiometricStatus({ type: 'cancel', message });
          throw new Error(message);
        }

        if (result.error === 'lockout' || result.error === 'lockout_permanent') {
          const message =
            'Biometria bloqueada pelo dispositivo. Use o PIN do aparelho e depois valide online.';
          console.warn('[auth][biometric] Acesso biométrico bloqueado.', {
            error: result.error,
          });
          setBiometricStatus({ type: 'lockout', message });
          throw new Error(message);
        }

        if (result.error === 'fallback') {
          const message =
            'Biometria não disponível. Cadastre sua biometria ou conecte-se para entrar online.';
          console.info('[auth][biometric] Fallback acionado para autenticação offline.', {
            error: result.error,
          });
          setBiometricStatus({ type: 'fallback', message });
          throw new Error(message);
        }

        console.error('[auth][biometric] Falha técnica na autenticação offline.', {
          error: result.error,
        });
        const message = 'Falha na autenticação biométrica. Tente novamente.';
        setBiometricStatus({ type: 'error', message });
        throw new Error(message);
      }
    } catch (error) {
      if (error instanceof Error) {
        throw error;
      }

      console.error('[auth][biometric] Erro inesperado durante autenticação offline.', error);
      const message = 'Não foi possível confirmar a autenticação biométrica.';
      setBiometricStatus({ type: 'error', message });
      throw new Error(message);
    }

    setRequiresRevalidation(true);
    setAuthStrategy('offline-biometric');
    const nextUsage = { ...offlineUsage, biometric: true };
    await persistOfflineUsage(nextUsage);
    setOfflineSessionAvailable(false);
    setOfflinePasswordAvailable(false);
    applyProfileData(profile);
    return profile;
  }, [
    applyProfileData,
    biometricSupported,
    offlineUsage,
    persistOfflineUsage,
    storedOfflineProfile,
  ]);

  const enableBiometricLogin = useCallback(
    async ({ password }) => {
      if (!user?.email) {
        throw new Error('Não foi possível identificar o email do usuário.');
      }

      if (!password) {
        throw new Error('Informe a senha para ativar a biometria.');
      }

      if (!biometricSupported) {
        throw new Error('Biometria indisponível neste dispositivo.');
      }

      await persistBiometricPreference(true, {
        email: user.email,
        password,
      });
      return true;
    },
    [biometricSupported, persistBiometricPreference, user?.email]
  );

  const disableBiometricLogin = useCallback(async () => {
    await persistBiometricPreference(false);
    return true;
  }, [persistBiometricPreference]);

  const persistOfflineCredentials = useCallback(
    async (rawProfile, options = {}) => {
      const password = options.password ?? null;
      const emailFromOptions = options.email ? normalizeEmail(options.email) : null;
      const resolvedProfile = rawProfile?.user ? rawProfile.user : rawProfile;
      const email = emailFromOptions || normalizeEmail(resolvedProfile?.email);

      if (!password || !email) {
        return null;
      }

      const hash = deriveCredentialHash(email, password);
      if (!hash) {
        return null;
      }

      const summary = buildUserSummary(rawProfile);
      const record = {
        version: 1,
        hash,
        email,
        user: summary,
        storedAt: new Date().toISOString(),
      };

      await secureStorage.setItemAsync(
        OFFLINE_CREDENTIALS_KEY,
        JSON.stringify(record)
      );
      setStoredCredentialRecord(record);
      setOfflinePasswordAvailable(!offlineUsage.password && !offlineUsage.biometric);
      return record;
    },
    [offlineUsage.password, offlineUsage.biometric]
  );

  const resolveRevalidationRequests = useCallback(async () => {
    try {
      await outboxService.flushType('authRevalidation');
    } catch (error) {
      console.warn('[auth] Falha ao limpar fila de revalidação.', error);
    }
  }, []);

  const attemptBiometricLogin = useCallback(async () => {
    setBiometricStatus(null);

    if (!biometricLoginEnabled) {
      throw new Error('Ative o login por biometria no seu perfil.');
    }

    if (!biometricSupported) {
      throw new Error('Biometria indisponível no dispositivo.');
    }

    let storedBiometricCredentials = biometricCredentials;
    if (!storedBiometricCredentials) {
      const rawCredentials = await secureStorage.getItemAsync(BIOMETRIC_CREDENTIALS_KEY);
      storedBiometricCredentials = parseBiometricCredentials(rawCredentials);
      setBiometricCredentials(storedBiometricCredentials);
    }

    if (!storedBiometricCredentials?.email || !storedBiometricCredentials?.password) {
      throw new Error('Nenhuma credencial biométrica armazenada.');
    }

    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Use sua biometria para entrar',
        cancelLabel: 'Cancelar',
        disableDeviceFallback: false,
      });

      if (!result.success) {
        const message = result.error === 'user_cancel' ? 'Autenticação cancelada.' : 'Biometria não confirmada.';
        setBiometricStatus({ type: 'cancel', message });
        throw new Error(message);
      }
    } catch (error) {
      if (error instanceof Error) {
        throw error;
      }
      throw new Error('Não foi possível validar a biometria.');
    }

    let isOnline = true;
    try {
      const network = await fetchNetworkState();
      isOnline = Boolean(
        network?.isConnected && (network.isInternetReachable === null || network.isInternetReachable !== false)
      );
    } catch (networkError) {
      console.warn('[auth][biometric] Falha ao verificar rede, assumindo offline.', networkError);
      isOnline = false;
    }

    if (isOnline) {
      const response = await api.post('/login', {
        email: storedBiometricCredentials.email,
        password: storedBiometricCredentials.password,
      });
      const token = response.data.token;
      api.defaults.headers.common.Authorization = `Bearer ${token}`;
      await secureStorage.setItemAsync(TOKEN_KEY, token);

      const profileResponse = await api.get('/profile');
      const profileData = profileResponse.data;
      await persistSession(token, profileData, {
        password: storedBiometricCredentials.password,
        email: storedBiometricCredentials.email,
      });
      setBiometricStatus({ type: 'success', message: 'Login concluído com biometria.' });
      return { mode: 'online', profile: profileData };
    }

    let profile = storedOfflineProfile;
    if (!profile) {
      const serializedProfile = await secureStorage.getItemAsync(PROFILE_KEY);
      profile = parseProfile(serializedProfile);
      setStoredOfflineProfile(profile);
    }

    if (!profile) {
      throw new Error('Nenhuma sessão offline encontrada para continuar.');
    }

    if (offlineUsage.biometric || offlineUsage.password) {
      throw new Error('A autenticação offline já foi utilizada. Conecte-se para revalidar.');
    }

    const nextUsage = { ...offlineUsage, biometric: true };
    await persistOfflineUsage(nextUsage);
    setRequiresRevalidation(true);
    setAuthStrategy('offline-biometric');
    setOfflineSessionAvailable(false);
    setOfflinePasswordAvailable(false);
    applyProfileData(profile);
    setBiometricStatus({ type: 'success', message: 'Sessão offline iniciada via biometria.' });
    return { mode: 'offline', profile };
  }, [
    applyProfileData,
    biometricCredentials,
    biometricLoginEnabled,
    biometricSupported,
    offlineUsage,
    persistOfflineUsage,
    persistSession,
    storedOfflineProfile,
  ]);

  const resumeOfflineWithPassword = useCallback(
    async ({ email, password }) => {
      const normalizedEmail = normalizeEmail(email);
      if (!normalizedEmail || !password) {
        throw new Error('Informe email e senha para acessar offline.');
      }

      let credentialRecord = storedCredentialRecord;
      if (!credentialRecord) {
        const rawRecord = await secureStorage.getItemAsync(OFFLINE_CREDENTIALS_KEY);
        const parsedRecord = parseCredentialRecord(rawRecord);
        setStoredCredentialRecord(parsedRecord);
        credentialRecord = parsedRecord;
      }

      if (!credentialRecord || !credentialRecord.hash) {
        throw new Error('Nenhuma credencial offline disponível. Faça login com internet.');
      }

      if (offlineUsage.password || offlineUsage.biometric) {
        throw new Error('A autenticação offline já foi utilizada. Conecte-se para revalidar.');
      }

      const profile = storedOfflineProfile;
      if (!profile) {
        throw new Error('Sessão offline indisponível. Faça login com internet.');
      }

      if (credentialRecord.email && credentialRecord.email !== normalizedEmail) {
        throw new Error('Credenciais inválidas para acesso offline.');
      }

      const computedHash = deriveCredentialHash(normalizedEmail, password);
      if (!computedHash || computedHash !== credentialRecord.hash) {
        throw new Error('Credenciais inválidas para acesso offline.');
      }

      const nextUsage = { ...offlineUsage, password: true };
      await persistOfflineUsage(nextUsage);
      setRequiresRevalidation(true);
      setAuthStrategy('offline-password');
      setOfflineSessionAvailable(false);
      setOfflinePasswordAvailable(false);
      applyProfileData(profile);

      try {
        await outboxService.enqueue('authRevalidation', {
          payload: {
            email: credentialRecord.email ?? normalizedEmail,
            storedAt: credentialRecord.storedAt ?? new Date().toISOString(),
          },
        });
      } catch (error) {
        console.warn('[auth] Falha ao registrar revalidação offline.', error);
      }

      return profile;
    },
    [
      applyProfileData,
      offlineUsage,
      persistOfflineUsage,
      storedCredentialRecord,
      storedOfflineProfile,
    ]
  );

  const refreshProfile = useCallback(async () => {
    const now = Date.now();
    if (now < profileCooldownUntilRef.current) {
      const err = new Error('rate_limited');
      err.code = 'RATE_LIMIT_COOLDOWN';
      throw err;
    }

    if (profileLoadingRef.current) {
      const err = new Error('profile_refresh_in_progress');
      err.code = 'IN_PROGRESS';
      throw err;
    }

    profileLoadingRef.current = true;
    try {
      const response = await api.get('/profile');
      const token = await secureStorage.getItemAsync(TOKEN_KEY);
      await persistSession(token, response.data);
      await resolveRevalidationRequests();
      return response.data;
    } catch (error) {
      const status = error?.response?.status;
      if (status === 429) {
        const headers = error?.response?.headers || {};
        const retryHeader = headers['retry-after'] ?? headers['Retry-After'];
        const retryAfter = parseInt(retryHeader ?? error?.response?.data?.retry_after ?? error?.response?.data?.retryAfter, 10);
        const seconds = Number.isFinite(retryAfter) ? retryAfter : 15;
        profileCooldownUntilRef.current = Date.now() + seconds * 1000;
      }
      if (status === 401) {
        await clearSession();
      }

      throw error;
    } finally {
      profileLoadingRef.current = false;
    }
  }, [clearSession, persistSession]);

  const loadInitialSession = useCallback(async () => {
    setLoading(true);
    try {
      const [
        token,
        serializedProfile,
        offlineFlag,
        storedCredentials,
        biometricPref,
        rawBiometricCredentials,
      ] = await Promise.all([
        secureStorage.getItemAsync(TOKEN_KEY),
        secureStorage.getItemAsync(PROFILE_KEY),
        secureStorage.getItemAsync(OFFLINE_USED_KEY),
        secureStorage.getItemAsync(OFFLINE_CREDENTIALS_KEY),
        secureStorage.getItemAsync(BIOMETRIC_PREF_KEY),
        secureStorage.getItemAsync(BIOMETRIC_CREDENTIALS_KEY),
      ]);

      const parsedProfile = parseProfile(serializedProfile);
      setStoredOfflineProfile(parsedProfile);
      const usage = parseOfflineUsage(offlineFlag);
      setOfflineUsage(usage);
      const offlineReuseAvailable = !usage.biometric && !usage.password;
      setOfflineSessionAvailable(Boolean(token && parsedProfile && offlineReuseAvailable));
      const credentialRecord = parseCredentialRecord(storedCredentials);
      setStoredCredentialRecord(credentialRecord);
      const hasCredentials = Boolean(credentialRecord?.hash && credentialRecord?.email);
      setOfflinePasswordAvailable(
        Boolean(token && parsedProfile && hasCredentials && offlineReuseAvailable)
      );

      const biometricActive = biometricPref === 'true';
      const parsedBiometricCredentials = parseBiometricCredentials(rawBiometricCredentials);
      setBiometricLoginEnabled(Boolean(biometricActive && parsedBiometricCredentials));
      setBiometricCredentials(parsedBiometricCredentials);

      if (!token) {
        await secureStorage.deleteItemAsync(PROFILE_KEY);
        await secureStorage.deleteItemAsync(OFFLINE_USED_KEY);
        setStoredOfflineProfile(null);
        setOfflineSessionAvailable(false);
        setOfflineUsage({ ...defaultOfflineUsage });
        setRequiresRevalidation(false);
        setAuthStrategy(null);
        applyProfileData(null);
        return;
      }

      api.defaults.headers.common.Authorization = `Bearer ${token}`;

      try {
        await refreshProfile();
      } catch (error) {
        if (error?.response?.status === 401) {
          return;
        }

        if (!error?.response) {
          setAuthStrategy(null);
          applyProfileData(null);
          setOfflinePasswordAvailable(
            Boolean(token && parsedProfile && hasCredentials && offlineReuseAvailable)
          );
          return;
        }

        console.error('Falha ao carregar usuário', error);
        applyProfileData(null);
      }
    } catch (error) {
      console.error('Falha ao carregar usuário', error);
      applyProfileData(null);
      setOfflineSessionAvailable(false);
      setOfflinePasswordAvailable(false);
    } finally {
      setLoading(false);
    }
  }, [applyProfileData, refreshProfile]);

  useEffect(() => {
    let active = true;

    const checkBiometricSupport = async () => {
      try {
        const hasHardware = await LocalAuthentication.hasHardwareAsync();
        if (!hasHardware) {
          if (active) {
            setBiometricSupported(false);
          }
          return;
        }

        const isEnrolled = await LocalAuthentication.isEnrolledAsync();
        if (active) {
          setBiometricSupported(isEnrolled);
        }
      } catch (error) {
        console.warn('Falha ao verificar biometria', error);
        if (active) {
          setBiometricSupported(false);
        }
      }
    };

    checkBiometricSupport();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    loadInitialSession();
    // Intencionalmente sem dependências para evitar re-execuções após mudanças internas
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const login = useCallback(
    async (token, profileData, options = {}) => {
      const resolvedToken =
        token ?? (await secureStorage.getItemAsync(TOKEN_KEY)) ?? null;
      await persistSession(resolvedToken, profileData);
      await persistOfflineCredentials(profileData, {
        password: options.password ?? null,
        email: options.email ?? null,
      });
      await resolveRevalidationRequests();

      const entityIdForSync = extractEntityIdForSync(profileData);
      syncReferenceData({
        entityId: entityIdForSync ?? null,
        force: true,
        skip: false,
      }).catch((error) => {
        console.warn('[auth] Failed to sync reference data after login', error);
      });
    },
    [persistSession, persistOfflineCredentials, resolveRevalidationRequests]
  );

  const logout = useCallback(async () => {
    await clearSession();
  }, [clearSession]);

  const contextValue = useMemo(
    () => ({
      user,
      setUser: applyProfileData,
      role,
      entity,
      entityId,
      entities,
      refreshProfile,
      loading,
      login,
      logout,
      resumeOfflineSession,
      resumeOfflineWithPassword,
      biometricSupported,
      offlineSessionAvailable,
      offlineSessionUsed,
      offlinePasswordAvailable,
      offlinePasswordUsed,
      requiresRevalidation,
      authStrategy,
      biometricStatus,
      clearBiometricStatus,
      biometricLoginEnabled,
      enableBiometricLogin,
      disableBiometricLogin,
      attemptBiometricLogin,
    }),
    [
      applyProfileData,
      authStrategy,
      biometricStatus,
      clearBiometricStatus,
      biometricSupported,
      biometricLoginEnabled,
      enableBiometricLogin,
      disableBiometricLogin,
      attemptBiometricLogin,
      loading,
      entity,
      entityId,
      entities,
      login,
      logout,
      offlineSessionAvailable,
      offlineSessionUsed,
      offlinePasswordAvailable,
      offlinePasswordUsed,
      refreshProfile,
      requiresRevalidation,
      resumeOfflineSession,
      resumeOfflineWithPassword,
      role,
      user,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {loading ? null : children}
    </AuthContext.Provider>
  );
}
