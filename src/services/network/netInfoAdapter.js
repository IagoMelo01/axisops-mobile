import * as Network from 'expo-network';
import api from '../../api/api';

/**
 * Adapter que prioriza `@react-native-community/netinfo` quando disponível
 * e utiliza `expo-network` como fallback para ambientes onde a dependência
 * nativa não está instalada (ex.: testes ou builds web).
 */

let NetInfoModule = null;

try {
  // eslint-disable-next-line global-require
  NetInfoModule = require('@react-native-community/netinfo');
  if (NetInfoModule && NetInfoModule.default) {
    NetInfoModule = NetInfoModule.default;
  }
} catch (error) {
  NetInfoModule = null;
}

const withTimeout = async (promise, timeoutMs = 5000) => {
  let timeoutHandle;
  const timeoutPromise = new Promise((resolve) => {
    timeoutHandle = setTimeout(() => resolve(null), timeoutMs);
  });

  try {
    const result = await Promise.race([promise, timeoutPromise]);
    return result;
  } finally {
    clearTimeout(timeoutHandle);
  }
};

const isHealthEndpointReachable = async (timeoutMs = 5000) => {
  try {
    const response = await withTimeout(
      api.get('/health', {
        responseType: 'text',
        transformResponse: [(data) => data],
        timeout: timeoutMs,
        headers: { Accept: 'text/plain' },
      }),
      timeoutMs
    );

    if (!response) {
      return false;
    }

    const body = typeof response.data === 'string' ? response.data.trim().toLowerCase() : '';
    const validBody = body.length === 0 || body.includes('conectado');

    return response.status === 200 && validBody;
  } catch (error) {
    console.warn('Falha ao consultar /health', error);
    return false;
  }
};

const mergeWithHealthStatus = async (baseState) => {
  const healthReachable = await isHealthEndpointReachable();
  const normalizedState = baseState && typeof baseState === 'object' ? baseState : {};
  const isConnectedFlag =
    typeof normalizedState.isConnected === 'boolean'
      ? normalizedState.isConnected && healthReachable
      : healthReachable;

  return {
    ...normalizedState,
    isConnected: isConnectedFlag,
    isInternetReachable: healthReachable,
  };
};

export async function fetchNetworkState() {
  if (NetInfoModule?.fetch) {
    try {
      const state = await withTimeout(NetInfoModule.fetch());
      if (state) {
        return mergeWithHealthStatus(state);
      }
    } catch (error) {
      console.warn('NetInfo.fetch falhou, usando fallback', error);
    }
  }

  const fallbackState = await Network.getNetworkStateAsync();
  return mergeWithHealthStatus(fallbackState);
}

export function subscribeToNetworkState(listener) {
  if (NetInfoModule?.addEventListener) {
    let cancelled = false;
    const handler = async (state) => {
      if (cancelled) return;
      try {
        const stateWithHealth = await mergeWithHealthStatus(state);
        if (!cancelled) {
          listener(stateWithHealth);
        }
      } catch (error) {
        console.warn('Falha ao processar estado de rede com healthcheck', error);
        if (!cancelled) {
          listener(state);
        }
      }
    };

    const unsubscribe = NetInfoModule.addEventListener(handler);
    return () => {
      cancelled = true;
      try {
        unsubscribe?.();
      } catch (error) {
        console.warn('Falha ao remover listener do NetInfo', error);
      }
    };
  }

  let cancelled = false;
  const emit = async () => {
    if (cancelled) {
      return;
    }
    try {
      const state = await Network.getNetworkStateAsync();
      const stateWithHealth = await mergeWithHealthStatus(state);
      if (!cancelled) {
        listener(stateWithHealth);
      }
    } catch (error) {
      console.warn('Falha ao obter estado de rede (fallback)', error);
    }
  };

  emit();

  const interval = setInterval(() => {
    if (cancelled) {
      return;
    }
    emit();
  }, 5000);

  return () => {
    cancelled = true;
    clearInterval(interval);
  };
}
