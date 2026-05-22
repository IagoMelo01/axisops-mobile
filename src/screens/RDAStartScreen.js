import React, { useContext, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, TextInput } from 'react-native';
import RDAService from '../services/rda/RDAService';
import { EntityContext } from '../contexts/EntityContext';
import { appendEntityParam, matchesCurrentEntity, requireEntitySelection } from '../utils/entity';

function sqlNow(d = new Date()){
  const pad=n=>String(n).padStart(2,'0');
  const Y=d.getFullYear(); const M=pad(d.getMonth()+1); const D=pad(d.getDate());
  const h=pad(d.getHours()); const m=pad(d.getMinutes()); const s=pad(d.getSeconds());
  return `${Y}-${M}-${D} ${h}:${m}:${s}`;
}


export default function RDAStartScreen({ route, navigation }) {
  const { rdaId } = route.params || {};
  const [rda, setRda] = useState(null);
  const [loading, setLoading] = useState(true);
  const [closing, setClosing] = useState(false);
  const [endOdo, setEndOdo] = useState('');
  const { currentEntityId, isSuperAdmin } = useContext(EntityContext);

  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);

  const load = async () => {
    try {
      if (requireEntity) {
        setRda(null);
        return;
      }

      // não há GET /routes/{id} no seu app? (tem no Swagger) — usei a lista e filtrei para robustez.
      const res = await RDAService.getAllRDAs(
        appendEntityParam({}, isSuperAdmin, currentEntityId)
      );
      const all = Array.isArray(res?.data) ? res.data : res;
      const scoped = isSuperAdmin
        ? all.filter((route) => matchesCurrentEntity(route, currentEntityId))
        : all;
      const one = scoped.find(r => r.id === rdaId);
      setRda(one || null);
    } catch (e) {
      console.error(e);
      Alert.alert('Erro', 'Não foi possível carregar o RDA.');
      navigation.replace('RDAList');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [rdaId, currentEntityId, isSuperAdmin, requireEntity]);

  const doClose = () => {
    if (!endOdo.trim()) {
      Alert.alert('Atenção', 'Informe o hodômetro final.');
      return;
    }

    // Se for usar checklist de chegada, abra aqui e no callback chame submitClose(finalChecklistId)
    submitClose();
  };

  const submitClose = async () => {
    try {
      setClosing(true);
      const end = parseInt(endOdo.replace(/\D/g,''), 10);
      const payload = {
        end_date: sqlNow(),
        mileage_end: end,
      };
      if (isSuperAdmin && currentEntityId != null) {
        payload.entity_id = currentEntityId;
      }
      await RDAService.updateRDA(
        rdaId,
        payload,
        appendEntityParam({}, isSuperAdmin, currentEntityId)
      );
      Alert.alert('Pronto!', 'RDA encerrado com sucesso.');
      navigation.reset({ index: 0, routes: [{ name: 'RDAList' }] });
    } catch (e) {
      console.error(e?.response?.data || e?.message);
      Alert.alert('Erro', 'Não foi possível encerrar o RDA.');
    } finally {
      setClosing(false);
    }
  };

  if (requireEntity) {
    return (
      <View style={styles.center}>
        <Text style={styles.requireEntityText}>
          Selecione uma entidade para visualizar e encerrar o RDA.
        </Text>
      </View>
    );
  }

  if (loading) return <View style={styles.center}><ActivityIndicator/></View>;
  if (!rda) return null;

  const kmStart = rda.mileage_start ?? 0;
  const kmEnd   = endOdo ? parseInt(endOdo.replace(/\D/g,''), 10) : null;
  const kmCalc  = kmEnd != null ? Math.max(0, kmEnd - kmStart) : null;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>RDA #{rda.id}</Text>
      <Text style={styles.sub}>Veículo: {rda.vehicle?.plate || rda.vehicle_id}</Text>
      <Text style={styles.sub}>Origem: {rda.origin || '-'}</Text>
      <Text style={styles.sub}>Destino: {rda.destination || '-'}</Text>
      <Text style={styles.sub}>Início: {new Date(rda.start_date).toLocaleString()}</Text>
      <Text style={styles.sub}>Hod. inicial: {kmStart}</Text>

      <Text style={[styles.label, { marginTop:16 }]}>Hodômetro final (km)</Text>
      <TextInput
        style={styles.input}
        keyboardType="numeric"
        value={endOdo}
        onChangeText={setEndOdo}
        placeholder="Ex.: 12890"
      />

      {kmCalc != null && (
        <Text style={{ marginTop:8, fontWeight:'600', color:'#E2E8F0' }}>Km percorridos: {kmCalc}</Text>
      )}

      <TouchableOpacity style={[styles.btn, closing && { opacity: 0.6 }]} onPress={doClose} disabled={closing}>
        {closing ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Encerrar RDA</Text>}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  center:{ flex:1, alignItems:'center', justifyContent:'center', backgroundColor:'#0F172A' },
  container:{ flex:1, backgroundColor:'#0F172A', padding:24 },
  title:{ fontSize:20, fontWeight:'700', color:'#E2E8F0' },
  sub:{ color:'#94A3B8', marginTop:6 },
  label:{ marginTop:12, marginBottom:6, fontWeight:'600', color:'#E2E8F0' },
  input:{ height:50, borderWidth:1, borderColor:'#E2E8F0', borderRadius:10, paddingHorizontal:12, backgroundColor:'#E2E8F0', color:'#0F172A' },
  btn:{ marginTop:16, backgroundColor:'#2563EB', borderRadius:10, paddingVertical:14, alignItems:'center' },
  btnText:{ color:'#fff', fontWeight:'700' },
  requireEntityText: {
    color: '#2563EB',
    fontSize: 16,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
});
