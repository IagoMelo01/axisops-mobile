import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import api from '../api/api';

export default function ForgotPasswordScreen({ route, navigation }) {
  const prefillEmail = route?.params?.email || '';
  const [email, setEmail] = useState(prefillEmail);
  const [sending, setSending] = useState(false);

  const handleSend = async () => {
    if (!email?.trim()) {
      Alert.alert('Atenção', 'Informe seu e-mail.');
      return;
    }
    setSending(true);
    try {
      // Endpoint: POST /api/forgot-password  (baseURL já tem /api)
      await api.post('/forgot-password', { email: email.trim() });

      Alert.alert(
        'Verifique seu e-mail',
        'Enviamos um link para redefinição de senha. Olhe sua caixa de entrada e a pasta de spam.'
      );

      // volta para o login já com o e-mail preenchido
      navigation.replace('Login', { email: email.trim() });
    } catch (err) {
      console.error('forgot-password error', err?.response?.data || err?.message);
      // 200: ok | 422: erro de validação
      const msg =
        err?.response?.status === 422
          ? 'E-mail inválido ou não encontrado.'
          : 'Não foi possível enviar o link agora. Tente novamente em instantes.';
      Alert.alert('Erro', msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Redefinir senha</Text>
      <Text style={styles.subtitle}>Informe seu e‑mail para receber o link de redefinição.</Text>

      <TextInput
        style={styles.input}
        placeholder="seuemail@exemplo.com"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
      />

      <TouchableOpacity style={[styles.button, sending && { opacity: 0.6 }]} onPress={handleSend} disabled={sending}>
        {sending ? <ActivityIndicator /> : <Text style={styles.buttonText}>Enviar link</Text>}
      </TouchableOpacity>

      <TouchableOpacity style={styles.link} onPress={() => navigation.replace('Login', { email })}>
        <Text style={styles.linkText}>Voltar ao login</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F172A', padding: 24, justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 8, textAlign: 'center', color: '#E2E8F0' },
  subtitle: { fontSize: 14, color: '#94A3B8', marginBottom: 16, textAlign: 'center' },
  input: {
    height: 50, borderColor: '#E2E8F0', borderWidth: 1, borderRadius: 8,
    paddingHorizontal: 12, marginBottom: 12, backgroundColor: '#E2E8F0', color: '#0F172A',
  },
  button: {
    backgroundColor: '#2563EB', borderRadius: 10, paddingVertical: 14, alignItems: 'center',
  },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  link: { marginTop: 16, alignItems: 'center' },
  linkText: { color: '#2563EB', fontWeight: '600' },
});
