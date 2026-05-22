import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

let cachedAvailability = null;

const secureOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

async function isSecureStoreAvailable() {
  if (cachedAvailability != null) {
    return cachedAvailability;
  }

  if (Platform.OS === 'web') {
    cachedAvailability = false;
    return cachedAvailability;
  }

  try {
    cachedAvailability = await SecureStore.isAvailableAsync();
  } catch (error) {
    console.warn('[secureStorage] SecureStore unavailable, falling back to AsyncStorage', error);
    cachedAvailability = false;
  }

  return cachedAvailability;
}

async function setItemAsync(key, value) {
  if (value == null) {
    await deleteItemAsync(key);
    return;
  }

  if (await isSecureStoreAvailable()) {
    await SecureStore.setItemAsync(key, value, secureOptions);
    return;
  }

  await AsyncStorage.setItem(key, value);
}

async function getItemAsync(key) {
  if (await isSecureStoreAvailable()) {
    return SecureStore.getItemAsync(key);
  }

  return AsyncStorage.getItem(key);
}

async function deleteItemAsync(key) {
  if (await isSecureStoreAvailable()) {
    await SecureStore.deleteItemAsync(key);
    return;
  }

  await AsyncStorage.removeItem(key);
}

export default {
  isSecureStoreAvailable,
  setItemAsync,
  getItemAsync,
  deleteItemAsync,
};
