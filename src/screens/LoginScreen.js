import React, { useState, useContext, useMemo } from 'react';
import {
  ActivityIndicator,
  Image,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  StyleSheet,
  Alert,
} from 'react-native';
import api from '../api/api';
import secureStorage from '../utils/secureStorage';
import { AuthContext } from '../contexts/AuthContext';
import Screen from '../components/Screen';
import { fetchNetworkState } from '../services/network/netInfoAdapter';

export default function LoginScreen({ navigation }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [biometricLoading, setBiometricLoading] = useState(false);

  const {
    setUser,
    login: persistSession,
    resumeOfflineSession,
    resumeOfflineWithPassword,
    attemptBiometricLogin,
    biometricSupported,
    offlineSessionAvailable,
    offlineSessionUsed,
    offlinePasswordAvailable,
    biometricStatus,
    clearBiometricStatus,
    biometricLoginEnabled,
  } = useContext(AuthContext);

  const biometricBannerStyle = useMemo(() => {
    if (!biometricStatus) {
      return null;
    }

    switch (biometricStatus.type) {
      case 'lockout':
      case 'error':
        return styles.bannerDanger;
      case 'fallback':
        return styles.bannerWarning;
      default:
        return styles.bannerInfo;
    }
  }, [biometricStatus]);

  const handleLogin = async () => {
    if (!email || !password) {
      Alert.alert('Erro', 'Por favor, informe email e senha.');
      return;
    }
    setLoading(true);
    try {
      let isOnline = true;
      try {
        const network = await fetchNetworkState();
        isOnline = Boolean(
          network?.isConnected &&
            (network.isInternetReachable === null || network.isInternetReachable !== false)
        );
      } catch (networkError) {
        console.warn('Falha ao verificar estado de rede, assumindo offline.', networkError);
        isOnline = false;
      }

      if (!isOnline) {
        try {
          await resumeOfflineWithPassword({ email, password });
        } catch (offlineError) {
          const message =
            offlineError instanceof Error
              ? offlineError.message
              : 'Não foi possível validar as credenciais offline.';
          Alert.alert('Acesso offline', message);
        }
        return;
      }

      const response = await api.post('/login', { email: String(email).trim(), password });
      const token = response.data.token;
      await secureStorage.setItemAsync('token', token);
      await secureStorage.deleteItemAsync('profile');
      await secureStorage.deleteItemAsync('offline-used');
      api.defaults.headers.common.Authorization = `Bearer ${token}`;

      const profileResponse = await api.get('/profile');
      const profileData = profileResponse.data;
      const userData = profileData?.user || profileData;
      const isVerified = !!userData?.email_verified_at;

      if (!isVerified) {
        setUser(null);
        navigation.replace('VerifyEmail', { email });
        return;
      }

      await persistSession(token, profileData, { password, email });
    } catch (error) {
      const status = error?.response?.status;
      const data = error?.response?.data;
      const headers = error?.response?.headers || {};
      let message = 'Falha ao fazer login. Verifique suas credenciais.';

      if (status === 429) {
        const retryHeader = headers['retry-after'] ?? headers['Retry-After'];
        const retryAfter = parseInt(retryHeader ?? data?.retry_after ?? data?.retryAfter, 10);
        const seconds = Number.isFinite(retryAfter) ? retryAfter : null;
        message = seconds
          ? `Muitas tentativas. Tente novamente em ${seconds} segundos.`
          : 'Muitas tentativas. Aguarde um momento e tente novamente.';
      } else if (status === 401) {
        message = 'Credenciais inválidas. Verifique seu email e senha.';
      } else if (status === 400) {
        message = data?.message || 'Requisição inválida. Verifique os dados informados.';
      } else if (status >= 500) {
        message = 'Servidor indisponível no momento. Tente novamente em instantes.';
      }

      // eslint-disable-next-line no-console
      console.error('Login error', { status, data, headers, full: error });
      Alert.alert('Erro', message);
    } finally {
      setLoading(false);
    }
  };

  const handleBiometricLogin = async () => {
    clearBiometricStatus();
    setBiometricLoading(true);
    try {
      if (biometricLoginEnabled) {
        await attemptBiometricLogin();
        return;
      }

      await resumeOfflineSession();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível autenticar.';
      Alert.alert('Biometria', message);
    } finally {
      setBiometricLoading(false);
    }
  };

  return (
    <Screen
      bg="#0F172A"
      scroll
      contentContainerStyle={styles.screenContent}
      statusBarStyle="light-content"
    >
      <View style={styles.logoWrapper}>
        <Image
          source={require('../../assets/Vertical.png')}
          style={styles.logo}
          resizeMode="contain"
        />
        <Text style={styles.title}>Bem-vindo de volta</Text>
        <Text style={styles.subtitle}>
          Acesse sua conta para continuar gerindo sua frota
        </Text>
      </View>

      <View style={styles.card}>
        {(offlineSessionAvailable || biometricLoginEnabled) && biometricSupported && (
          <View style={[styles.banner, styles.bannerInfo]}>
            <Text style={styles.bannerText}>
              Use sua biometria para entrar rapidamente mesmo sem conexão.
            </Text>
          </View>
        )}

        {offlinePasswordAvailable && (
          <View style={[styles.banner, styles.bannerInfo]}>
            <Text style={styles.bannerText}>
              Sem internet? Informe sua senha para acessar offline.
            </Text>
          </View>
        )}

        {biometricStatus?.message && biometricBannerStyle && (
          <View style={[styles.banner, biometricBannerStyle]}>
            <Text style={styles.bannerText}>{biometricStatus.message}</Text>
          </View>
        )}

        {(offlineSessionAvailable || biometricLoginEnabled) && !biometricSupported && (
          <View style={[styles.banner, styles.bannerWarning]}>
            <Text style={styles.bannerText}>
              Ative a biometria no dispositivo para utilizar o acesso offline.
            </Text>
          </View>
        )}

        {offlineSessionUsed && (
          <View style={[styles.banner, styles.bannerWarning]}>
            <Text style={styles.bannerText}>
              Autenticação offline já utilizada. Conecte-se para validar novamente.
            </Text>
          </View>
        )}

        <View style={styles.inputGroup}>
          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            placeholder="exemplo@email.com"
            placeholderTextColor="#94A3B8"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={styles.label}>Senha</Text>
          <TextInput
            style={styles.input}
            placeholder="Digite sua senha"
            placeholderTextColor="#94A3B8"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            textContentType="password"
          />
        </View>

        <TouchableOpacity
          onPress={() => navigation.navigate('ForgotPassword', { email })}
          style={styles.forgotButton}
        >
          <Text style={styles.forgotText}>Esqueci minha senha</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.primaryButton, loading && styles.primaryButtonDisabled]}
          onPress={handleLogin}
          activeOpacity={0.85}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text style={styles.primaryButtonText}>Entrar</Text>
          )}
        </TouchableOpacity>

        {(offlineSessionAvailable || biometricLoginEnabled) && biometricSupported && (
          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={handleBiometricLogin}
            activeOpacity={0.85}
            disabled={biometricLoading}
          >
            {biometricLoading ? (
              <ActivityIndicator size="small" color="#2563EB" />
            ) : (
              <Text style={styles.secondaryButtonText}>Entrar com biometria</Text>
            )}
          </TouchableOpacity>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  logoWrapper: {
    alignItems: 'center',
    marginBottom: 32,
  },
  logo: {
    width: 120,
    height: 120,
    marginBottom: 16,
    borderRadius: 15,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#E2E8F0',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: '#94A3B8',
    marginTop: 8,
    textAlign: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  inputGroup: {
    marginBottom: 18,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 6,
  },
  input: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 16,
    fontSize: 16,
    backgroundColor: '#E2E8F0',
    color: '#0F172A',
  },
  forgotButton: {
    alignSelf: 'flex-end',
    marginBottom: 24,
  },
  forgotText: {
    color: '#2563EB',
    fontWeight: '600',
    fontSize: 14,
  },
  primaryButton: {
    backgroundColor: '#2563EB',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  primaryButtonDisabled: {
    opacity: 0.6,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 16,
    letterSpacing: 0.3,
  },
  secondaryButton: {
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#2563EB',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#2563EB',
    fontWeight: '600',
    fontSize: 16,
  },
  banner: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  bannerInfo: {
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: '#2563EB',
  },
  bannerWarning: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  bannerDanger: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  bannerText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '500',
  },
});
