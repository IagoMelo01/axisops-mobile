import React, { useContext, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import api from '../api/api';
import { AuthContext } from '../contexts/AuthContext';

export default function VerifyEmailScreen({ route, navigation }) {
  const { email } = route.params || {};
  const { login } = useContext(AuthContext);

  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);

  const resendVerification = async () => {
    if (!email) {
      Alert.alert('Erro', 'Email não encontrado.');
      return;
    }
    setSending(true);
    try {
      await api.post('/email/verification-notification', { email });
      Alert.alert('Enviado', 'Reenviamos o e-mail de verificação. Verifique sua caixa de entrada (e Spam).');
    } catch (err) {
      console.error(err);
      Alert.alert('Erro', 'Não foi possível reenviar o e-mail agora.');
    } finally {
      setSending(false);
    }
  };

  const checkAndEnter = async () => {
    setChecking(true);
    try {
      const profile = await api.get('/profile');
      const profileData = profile.data;
      const userData = profileData.user || profileData;
      const verified = !!userData?.email_verified_at;

      if (!verified) {
        Alert.alert('Ainda não verificado', 'Confirme o e‑mail e toque em “Já confirmei” novamente.');
        return;
      }

      await login(undefined, profileData);
      navigation.reset({ index: 0, routes: [{ name: 'Dashboard' }] });
    } catch (err) {
      console.error(err);
      Alert.alert('Erro', 'Não foi possível checar sua conta agora.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Verifique seu e‑mail</Text>
      <Text style={styles.subtitle}>
        Enviamos um link de confirmação para:
      </Text>
      <Text style={styles.email}>{email}</Text>

      <TouchableOpacity style={styles.button} onPress={resendVerification} disabled={sending}>
        {sending ? <ActivityIndicator /> : <Text style={styles.buttonText}>Reenviar verificação</Text>}
      </TouchableOpacity>

      <TouchableOpacity style={[styles.button, styles.primary]} onPress={checkAndEnter} disabled={checking}>
        {checking ? <ActivityIndicator color="#fff" /> : <Text style={[styles.buttonText, styles.primaryText]}>Já confirmei</Text>}
      </TouchableOpacity>

      <TouchableOpacity style={styles.link} onPress={() => navigation.replace('Login')}>
        <Text style={styles.linkText}>Trocar conta</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0F172A' },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 8, color: '#E2E8F0' },
  subtitle: { fontSize: 16, color: '#94A3B8', textAlign: 'center' },
  email: { fontSize: 16, fontWeight: '600', marginVertical: 8, color: '#E2E8F0' },
  button: { width: '100%', padding: 14, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', marginTop: 14, alignItems: 'center' },
  buttonText: { fontSize: 16, color: '#E2E8F0' },
  primary: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  primaryText: { color: '#fff', fontWeight: '600' },
  link: { marginTop: 16 },
  linkText: { color: '#2563EB', fontWeight: '600' },
});
