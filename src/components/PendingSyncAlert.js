import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useSync } from '../contexts/SyncContext';
import { OUTBOX_TYPES } from '../services/outbox/schema';
import { describeQueueState } from '../utils/syncAlerts';

const getTypeInfo = (stats, type) => {
  if (!type) {
    return {
      label: 'Envios pendentes',
      ...stats.totals,
    };
  }

  const entry = stats.byType?.[type] || {};
  const label = OUTBOX_TYPES[type]?.label || 'Formulários';

  return {
    label: `Envios de ${label.toLowerCase()}`,
    ...entry,
  };
};

const statusColors = {
  offline: {
    background: 'rgba(220, 38, 38, 0.12)',
    icon: '#DC2626',
    iconBackground: 'rgba(220, 38, 38, 0.18)',
  },
  error: {
    background: 'rgba(220, 38, 38, 0.12)',
    icon: '#DC2626',
    iconBackground: 'rgba(220, 38, 38, 0.18)',
  },
  sending: {
    background: 'rgba(37, 99, 235, 0.12)',
    icon: '#2563EB',
    iconBackground: 'rgba(37, 99, 235, 0.18)',
  },
  pending: {
    background: 'rgba(217, 119, 6, 0.12)',
    icon: '#D97706',
    iconBackground: 'rgba(217, 119, 6, 0.18)',
  },
  syncing: {
    background: 'rgba(37, 99, 235, 0.12)',
    icon: '#2563EB',
    iconBackground: 'rgba(37, 99, 235, 0.18)',
  },
  idle: {
    background: 'rgba(34, 197, 94, 0.12)',
    icon: '#22C55E',
    iconBackground: 'rgba(34, 197, 94, 0.18)',
  },
};

export default function PendingSyncAlert({ type, style }) {
  const { stats, online, syncing, triggerSync } = useSync();

  const info = useMemo(() => getTypeInfo(stats, type), [stats, type]);

  const queueState = useMemo(() => {
    return describeQueueState({
      pending: info.pending,
      sending: info.sending,
      error: info.error,
      online,
      syncing,
    });
  }, [info.pending, info.sending, info.error, online, syncing]);

  if (!queueState.highlightCount) {
    return null;
  }

  const colors = statusColors[queueState.status] || statusColors.pending;
  const iconName = !queueState.online
    ? 'cloud-offline'
    : queueState.status === 'error'
    ? 'warning'
    : queueState.status === 'sending' || queueState.status === 'syncing'
    ? 'cloud-upload'
    : 'time';

  const queueCount = queueState.pending + queueState.error + queueState.sending;
  const badgeValue =
    queueCount > 0 ? String(queueCount) : queueState.syncing ? '↻' : '0';

  const badgeStyles = [
    styles.badge,
    { backgroundColor: colors.iconBackground, borderColor: colors.icon },
  ];
  const badgeTextStyles = [styles.badgeText, { color: colors.icon }];

  return (
    <TouchableOpacity
      style={[styles.container, { backgroundColor: colors.background }, style]}
      onPress={triggerSync}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityHint="Tocar para tentar enviar os formulários pendentes"
    >
      <View
        style={[
          styles.iconWrapper,
          { backgroundColor: colors.iconBackground || 'rgba(255,255,255,0.7)' },
        ]}
      >
        <Ionicons name={iconName} size={18} color={colors.icon} />
      </View>
      <View style={styles.textWrapper}>
        <Text style={styles.title}>{info.label}</Text>
        <Text style={styles.subtitle} numberOfLines={2}>
          {queueState.subtitle}
        </Text>
      </View>
      <View style={badgeStyles}>
        <Text style={badgeTextStyles}>{badgeValue}</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  iconWrapper: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrapper: {
    flex: 1,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 2,
  },
  subtitle: {
    fontSize: 12,
    color: '#94A3B8',
  },
  badge: {
    minWidth: 28,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
