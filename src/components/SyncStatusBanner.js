import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useSync } from '../contexts/SyncContext';
import { OUTBOX_TYPES } from '../services/outbox/schema';
import { describeQueueState } from '../utils/syncAlerts';

export default function SyncStatusBanner({ type, style, compact = false }) {
  const { stats, online, syncing, lastSyncAt, triggerSync } = useSync();

  const info = useMemo(() => {
    if (type) {
      const typeStats = stats.byType?.[type] || {
        pending: 0,
        sending: 0,
        sent: 0,
        error: 0,
      };
      return {
        ...typeStats,
        label: OUTBOX_TYPES[type]?.label || type,
      };
    }

    return {
      ...stats.totals,
      label: 'Sincronização offline',
    };
  }, [stats, type]);

  const { pending = 0, sending = 0, error = 0 } = info;
  const shouldHide =
    type && online && !pending && !sending && !error;

  if (shouldHide) {
    return null;
  }

  const queueState = describeQueueState({
    pending,
    sending,
    error,
    online,
    syncing,
  });

  const subtitle =
    queueState.status === 'idle' && lastSyncAt
      ? `Última sync ${new Date(lastSyncAt).toLocaleTimeString('pt-BR')}`
      : queueState.subtitle;

  const iconName = online ? 'cloud-done' : 'cloud-offline';
  const iconColor = online ? '#22C55E' : '#DC2626';
  const title = type
    ? `Fila de ${info.label.toLowerCase()}`
    : info.label;

  return (
    <TouchableOpacity
      style={[
        styles.container,
        compact && styles.compactContainer,
        style,
      ]}
      activeOpacity={0.85}
      onPress={triggerSync}
      disabled={syncing}
    >
      <View
        style={[
          styles.iconWrapper,
          online ? styles.iconOnline : styles.iconOffline,
        ]}
      >
        <Ionicons name={iconName} size={20} color={iconColor} />
      </View>
      <View style={styles.textWrapper}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle} numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
      <View style={styles.trailing}>
        {syncing ? (
          <ActivityIndicator size="small" color="#0F172A" />
        ) : (
          <Ionicons name="refresh" size={18} color="#0F172A" />
        )}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.9)',
    marginBottom: 16,
  },
  compactContainer: {
    marginBottom: 8,
    paddingVertical: 10,
  },
  iconWrapper: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  iconOnline: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
  },
  iconOffline: {
    backgroundColor: 'rgba(248, 113, 113, 0.18)',
  },
  textWrapper: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 2,
  },
  subtitle: {
    fontSize: 13,
    color: '#94A3B8',
  },
  trailing: {
    marginLeft: 12,
  },
});
