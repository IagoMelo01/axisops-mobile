import React, { useContext, useEffect, useState } from 'react';
import { View, ActivityIndicator, Alert } from 'react-native';
import RDAService from '../services/rda/RDAService';
import { AuthContext } from '../contexts/AuthContext';
import { EntityContext } from '../contexts/EntityContext';
import { appendEntityParam, matchesCurrentEntity, requireEntitySelection } from '../utils/entity';

export default function RDAEntry({ navigation }) {
  const { user } = useContext(AuthContext);
  const { currentEntityId, isSuperAdmin } = useContext(EntityContext);
  const [loading, setLoading] = useState(true);

  const requireEntity = requireEntitySelection(isSuperAdmin, currentEntityId);

  const checkOpen = async () => {
    try {
      if (requireEntity) {
        setLoading(false);
        return;
      }

      const res = await RDAService.getAllRDAs(
        appendEntityParam({}, isSuperAdmin, currentEntityId)
      );
      const all = Array.isArray(res?.data) ? res.data : res;
      // filtra do usuário e pega o primeiro em aberto (sem end_date)
      const scoped = isSuperAdmin
        ? all.filter((route) => matchesCurrentEntity(route, currentEntityId))
        : all;
      const mine = scoped.filter(r => r.user_id === user?.id);
      const open = mine.find(r => !r.end_date);
      if (open?.id) {
        navigation.replace('RDAOpen', { rdaId: open.id });
      } else {
        navigation.replace('RDAList');
      }
    } catch (e) {
      console.error(e);
      Alert.alert('Erro', 'Não foi possível verificar seus RDAs.');
      navigation.replace('RDAList');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    if (requireEntity) {
      setLoading(false);
      return;
    }
    checkOpen();
  }, [user, requireEntity, currentEntityId, isSuperAdmin]);

  if (loading) {
    return <View style={{flex:1,alignItems:'center',justifyContent:'center'}}><ActivityIndicator/></View>;
  }
  return null;
}
