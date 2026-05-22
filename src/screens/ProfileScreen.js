import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  Switch,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import Screen from '../components/Screen';
import api from '../api/api';
import { AuthContext } from '../contexts/AuthContext';

export default function ProfileScreen() {
  const {
    user,
    refreshProfile,
    logout,
    biometricSupported,
    biometricLoginEnabled,
    enableBiometricLogin,
    disableBiometricLogin,
  } = useContext(AuthContext);
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [biometricPassword, setBiometricPassword] = useState('');
  const [biometricSaving, setBiometricSaving] = useState(false);

  const parsedUser = useMemo(() => user || {}, [user]);

  const applyProfileToForm = useCallback((profileData) => {
    const profileUser = profileData?.user || profileData || {};
    setName(profileUser?.name || '');
    setEmail(profileUser?.email || '');
  }, []);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const profileData = await refreshProfile();
      applyProfileToForm(profileData);
    } catch (error) {
      console.error('Falha ao carregar perfil', error?.response?.data || error?.message);
      Alert.alert(
        'Não foi possível carregar',
        'Verifique sua conexão e tente novamente em instantes.'
      );
    } finally {
      setLoading(false);
    }
  }, [applyProfileToForm, refreshProfile]);

  useEffect(() => {
    applyProfileToForm(parsedUser);
  }, [applyProfileToForm, parsedUser]);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [loadProfile])
  );

  const handleSave = async () => {
    if (!name?.trim() || !email?.trim()) {
      Alert.alert('Atenção', 'Informe nome e e-mail.');
      return;
    }

    if (!parsedUser?.id) {
      Alert.alert('Erro', 'Não foi possível identificar o usuário logado.');
      return;
    }

    setSaving(true);
    try {
      await api.put(`/users/${parsedUser.id}`, {
        name: name.trim(),
        email: email.trim(),
      });

      const profileData = await refreshProfile();
      applyProfileToForm(profileData);
      Alert.alert('Perfil atualizado', 'Suas informações foram salvas.');
    } catch (error) {
      console.error('Falha ao atualizar perfil', error?.response?.data || error?.message);
      const status = error?.response?.status;
      const message =
        status === 422
          ? 'Dados inválidos. Confira o nome e o e-mail informado.'
          : 'Não foi possível salvar agora. Tente novamente em instantes.';
      Alert.alert('Erro ao salvar', message);
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async () => {
    if (!email?.trim()) {
      Alert.alert('Atenção', 'Informe um e-mail para receber o link.');
      return;
    }

    setSendingReset(true);
    try {
      await api.post('/forgot-password', { email: email.trim() });
      Alert.alert(
        'Link enviado',
        'Enviamos um link de redefinição para o e-mail informado. Verifique sua caixa de entrada e o spam.'
      );
    } catch (error) {
      console.error('Falha ao solicitar redefinição', error?.response?.data || error?.message);
      const status = error?.response?.status;
      const message =
        status === 422
          ? 'E-mail inválido ou não encontrado.'
          : 'Não foi possível enviar o link agora. Tente novamente mais tarde.';
      Alert.alert('Erro', message);
    } finally {
      setSendingReset(false);
    }
  };

  const handleLogout = async () => {
    await logout();
  };

  const handleToggleBiometric = async (value) => {
    if (value) {
      if (!biometricPassword) {
        Alert.alert('Atenção', 'Informe sua senha para ativar a biometria.');
        return;
      }

      setBiometricSaving(true);
      try {
        await enableBiometricLogin({ password: biometricPassword });
        Alert.alert('Pronto!', 'Login por biometria ativado com sucesso.');
        setBiometricPassword('');
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Não foi possível ativar a biometria. Tente novamente.';
        Alert.alert('Biometria', message);
      } finally {
        setBiometricSaving(false);
      }
      return;
    }

    setBiometricSaving(true);
    try {
      await disableBiometricLogin();
      setBiometricPassword('');
      Alert.alert('Biometria desativada', 'O login por biometria foi desabilitado.');
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Não foi possível desativar a biometria agora.';
      Alert.alert('Biometria', message);
    } finally {
      setBiometricSaving(false);
    }
  };

  return (
    <Screen
      bg="#0F172A"
      scroll
      contentContainerStyle={styles.screenContent}
      statusBarStyle="light-content"
    >
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Meu perfil</Text>
          <Text style={styles.subtitle}>Atualize seus dados pessoais e acesso.</Text>
        </View>
        <View style={styles.avatar}>
          <Ionicons name="person" size={28} color="#2563EB" />
        </View>
      </View>

      <View style={styles.card}>
        {loading ? (
          <View style={styles.loadingWrapper}>
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={styles.loadingText}>Carregando perfil...</Text>
          </View>
        ) : (
          <>
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Nome</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="Seu nome"
                placeholderTextColor="#94A3B8"
                autoCapitalize="words"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>E-mail</Text>
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="seuemail@exemplo.com"
                placeholderTextColor="#94A3B8"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <TouchableOpacity
              style={[styles.primaryButton, (saving || sendingReset) && styles.buttonDisabled]}
              onPress={handleSave}
              activeOpacity={0.85}
              disabled={saving || sendingReset}
            >
              {saving ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.primaryButtonText}>Salvar alterações</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.secondaryButton, (saving || sendingReset) && styles.buttonDisabled]}
              onPress={handleResetPassword}
              activeOpacity={0.85}
              disabled={saving || sendingReset}
            >
              {sendingReset ? (
                <ActivityIndicator color="#2563EB" />
              ) : (
                <Text style={styles.secondaryButtonText}>Solicitar redefinição de senha</Text>
              )}
            </TouchableOpacity>

            <View style={styles.biometricCard}>
              <View style={styles.biometricHeader}>
                <View>
                  <Text style={styles.label}>Login por biometria</Text>
                  <Text style={styles.biometricSubtitle}>
                    Use a biometria do aparelho para entrar rapidamente.
                  </Text>
                  {!biometricSupported && (
                    <Text style={styles.biometricWarning}>
                      Ative a biometria no dispositivo para utilizar essa opção.
                    </Text>
                  )}
                </View>
                <Switch
                  value={biometricLoginEnabled}
                  onValueChange={handleToggleBiometric}
                  disabled={!biometricSupported || biometricSaving}
                  trackColor={{ false: '#E2E8F0', true: '#2563EB' }}
                  thumbColor={biometricLoginEnabled ? '#2563EB' : '#94A3B8'}
                />
              </View>

              {!biometricLoginEnabled && (
                <>
                  <Text style={styles.biometricHint}>
                    Precisamos da sua senha para salvar o acesso biométrico com segurança no aparelho.
                  </Text>
                  <TextInput
                    style={[styles.input, styles.biometricInput]}
                    value={biometricPassword}
                    onChangeText={setBiometricPassword}
                    placeholder="Digite sua senha"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry
                    autoCapitalize="none"
                  />

                  <TouchableOpacity
                    style={[
                      styles.primaryButton,
                      (biometricSaving || !biometricSupported) && styles.buttonDisabled,
                    ]}
                    onPress={() => handleToggleBiometric(true)}
                    activeOpacity={0.85}
                    disabled={biometricSaving || !biometricSupported}
                  >
                    {biometricSaving ? (
                      <ActivityIndicator color="#FFF" />
                    ) : (
                      <Text style={styles.primaryButtonText}>Ativar biometria</Text>
                    )}
                  </TouchableOpacity>
                </>
              )}

              {biometricLoginEnabled && (
                <TouchableOpacity
                  style={[styles.secondaryButton, biometricSaving && styles.buttonDisabled]}
                  onPress={() => handleToggleBiometric(false)}
                  activeOpacity={0.85}
                  disabled={biometricSaving}
                >
                  {biometricSaving ? (
                    <ActivityIndicator color="#2563EB" />
                  ) : (
                    <Text style={styles.secondaryButtonText}>Desativar login biométrico</Text>
                  )}
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              style={styles.dangerButton}
              onPress={handleLogout}
              activeOpacity={0.85}
            >
              <Text style={styles.dangerButtonText}>Sair da conta</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    padding: 20,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  subtitle: {
    marginTop: 4,
    fontSize: 14,
    color: '#94A3B8',
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 6,
  },
  loadingWrapper: {
    alignItems: 'center',
    paddingVertical: 20,
  },
  loadingText: {
    marginTop: 8,
    color: '#94A3B8',
  },
  fieldGroup: {
    marginBottom: 12,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#E2E8F0',
    color: '#0F172A',
  },
  primaryButton: {
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryButtonText: {
    color: '#FFF',
    fontWeight: '700',
    fontSize: 16,
  },
  secondaryButton: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#2563EB',
    backgroundColor: '#E2E8F0',
  },
  secondaryButtonText: {
    color: '#2563EB',
    fontWeight: '700',
    fontSize: 15,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  biometricCard: {
    marginTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 16,
    gap: 10,
  },
  biometricHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  biometricSubtitle: {
    color: '#94A3B8',
    marginTop: 4,
    maxWidth: 240,
  },
  biometricHint: {
    color: '#94A3B8',
    fontSize: 13,
  },
  biometricInput: {
    marginTop: 8,
  },
  biometricWarning: {
    color: '#DC2626',
    marginTop: 6,
    fontSize: 13,
  },
  dangerButton: {
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  dangerButtonText: {
    color: '#FFF',
    fontWeight: '700',
    fontSize: 15,
  },
});
