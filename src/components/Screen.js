import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

export default function Screen({
  children,
  bg = '#0F172A',
  scroll = false,
  style,
  contentContainerStyle,
  statusBarStyle = 'light-content',
}) {
  const insets = useSafeAreaInsets();
  const Container = scroll ? ScrollView : View;

  const baseStyle = [
    { flex: 1, paddingBottom: scroll ? 0 : insets.bottom },
    !scroll && contentContainerStyle,
    style,
  ];

  const scrollProps = scroll
    ? {
        contentContainerStyle: [
          { paddingBottom: insets.bottom + 24 },
          contentContainerStyle,
        ],
        keyboardShouldPersistTaps: 'handled',
        showsVerticalScrollIndicator: false,
      }
    : {};

  return (
    <SafeAreaView
      edges={['top', 'right', 'bottom', 'left']}
      style={{ flex: 1, backgroundColor: bg }}
    >
      <StatusBar
        translucent
        backgroundColor="transparent"
        barStyle={statusBarStyle}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : insets.top}
      >
        <Container style={baseStyle} {...scrollProps}>
          {children}
        </Container>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
