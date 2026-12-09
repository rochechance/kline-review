import { useState, useEffect, useRef, useCallback } from 'react';
import { isStaticMode } from '../services/api';

export interface SyncState {
  symbol: string;
  resolution: string;
  target_cursor_ts?: number | null;
  current_index: number;
  total_bars: number;
  is_replay_active: boolean;
  is_playing: boolean;
  speed: number;
  action: string;
  device_id: string;
  client_count: number;
  reset_timestamp?: number | null;
  initial_balance?: number;
  risk_percentage?: number;
  commission_per_unit?: number;
  slippage_ticks?: number;
  trade_id?: string;
  updated_at: number;
}

export interface UseDeviceSyncOptions {
  onRemoteSync?: (state: SyncState) => void;
  enabled?: boolean;
}

export interface UseDeviceSyncResult {
  isSynced: boolean;
  connectedDevicesCount: number;
  isMaster: boolean;
  deviceId: string;
  syncLoadSlice: (
    symbol: string,
    resolution: string,
    targetCursorTs?: number,
    currentIndex?: number,
    totalBars?: number
  ) => void;
  syncStepTo: (currentIndex: number, totalBars?: number) => void;
  syncSymbolChange: (symbol: string, resolution: string) => void;
  syncResetTrades: (initialBalance?: number) => void;
}

const DEVICE_ID_KEY = 'tv-replay-device-id';

export function getOrCreateDeviceId(): string {
  try {
    const existing = sessionStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const newId = `dev_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(DEVICE_ID_KEY, newId);
    return newId;
  } catch {
    return `dev_${Math.random().toString(36).slice(2, 9)}`;
  }
}

export async function fetchCurrentSyncState(): Promise<SyncState | null> {
  if (isStaticMode()) {
    return null;
  }
  try {
    const res = await fetch('/api/sync/state');
    if (!res.ok) return null;
    return (await res.json()) as SyncState;
  } catch (err) {
    console.warn('[useDeviceSync] Failed to fetch /api/sync/state:', err);
    return null;
  }
}

export function useDeviceSync(options: UseDeviceSyncOptions = {}): UseDeviceSyncResult {
  const { onRemoteSync, enabled = true } = options;
  const effectiveEnabled = enabled && !isStaticMode();
  const [deviceId] = useState<string>(getOrCreateDeviceId);
  const [isSynced, setIsSynced] = useState<boolean>(false);
  const [connectedDevicesCount, setConnectedDevicesCount] = useState<number>(1);
  const [isMaster] = useState<boolean>(true);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoffDelayRef = useRef<number>(1000);
  const lastProcessedUpdatedAtRef = useRef<number>(0);
  const onRemoteSyncRef = useRef(onRemoteSync);
  onRemoteSyncRef.current = onRemoteSync;

  const sendPayload = useCallback(
    (payload: Record<string, any>) => {
      if (isStaticMode()) return;
      const fullPayload = {
        ...payload,
        device_id: deviceId,
        timestamp: Date.now(),
      };

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify(fullPayload));
          return;
        } catch (e) {
          console.warn('[useDeviceSync] WebSocket send failed, falling back to HTTP:', e);
        }
      }

      // Fallback via HTTP POST if WebSocket is connecting or interrupted
      fetch('/api/sync/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fullPayload),
      }).catch((err) => {
        console.warn('[useDeviceSync] HTTP sync fallback failed:', err);
      });
    },
    [deviceId]
  );

  const syncLoadSlice = useCallback(
    (
      symbol: string,
      resolution: string,
      targetCursorTs?: number,
      currentIndex: number = 200,
      totalBars?: number
    ) => {
      sendPayload({
        action: 'LOAD_SLICE',
        symbol,
        resolution,
        target_cursor_ts: targetCursorTs ?? null,
        current_index: currentIndex,
        ...(typeof totalBars === 'number' ? { total_bars: totalBars } : {}),
        is_replay_active: true,
      });
    },
    [sendPayload]
  );

  const syncStepTo = useCallback(
    (currentIndex: number, totalBars?: number) => {
      sendPayload({
        action: 'STEP_TO',
        current_index: currentIndex,
        ...(typeof totalBars === 'number' ? { total_bars: totalBars } : {}),
      });
    },
    [sendPayload]
  );

  const syncSymbolChange = useCallback(
    (symbol: string, resolution: string) => {
      sendPayload({
        action: 'CHANGE_SYMBOL',
        symbol,
        resolution,
      });
    },
    [sendPayload]
  );

  const syncResetTrades = useCallback(
    (initialBalance?: number) => {
      sendPayload({
        action: 'RESET_TRADES',
        initial_balance: initialBalance ?? 100000,
      });
    },
    [sendPayload]
  );

  useEffect(() => {
    if (!effectiveEnabled || typeof window === 'undefined') return;

    let isDisposed = false;

    const connectWebSocket = () => {
      if (isDisposed) return;
      if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
        return;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;
      const wsUrl = `${proto}//${host}/api/sync/ws?deviceId=${encodeURIComponent(deviceId)}`;

      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (isDisposed || wsRef.current !== ws) {
            ws.close();
            return;
          }
          setIsSynced(true);
          backoffDelayRef.current = 1000;
        };

        ws.onmessage = (event) => {
          if (isDisposed || wsRef.current !== ws) return;
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'SYNC_STATE' && data.state) {
              const state = data.state as SyncState;
              if (typeof state.client_count === 'number') {
                setConnectedDevicesCount(Math.max(1, state.client_count));
              }
              if (typeof state.updated_at === 'number' && state.updated_at > lastProcessedUpdatedAtRef.current) {
                lastProcessedUpdatedAtRef.current = state.updated_at;
              }
              if (
                state.action === 'RESET_TRADES' ||
                state.action === 'DELETE_TRADE' ||
                state.action === 'TRADES_UPDATED' ||
                state.action === 'UPDATE_SETTINGS' ||
                (state.device_id && state.device_id !== deviceId)
              ) {
                onRemoteSyncRef.current?.(state);
              }
            }
          } catch (err) {
            console.warn('[useDeviceSync] Failed to parse WebSocket message:', err);
          }
        };

        ws.onclose = () => {
          if (isDisposed || wsRef.current !== ws) return;
          wsRef.current = null;
          setIsSynced(false);
          scheduleReconnect();
        };

        ws.onerror = () => {
          if (isDisposed || wsRef.current !== ws) return;
          setIsSynced(false);
          try {
            ws.close();
          } catch {
            // ignore
          }
        };
      } catch (err) {
        console.warn('[useDeviceSync] Failed to create WebSocket:', err);
        scheduleReconnect();
      }
    };

    const scheduleReconnect = () => {
      if (isDisposed) return;
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
      }
      const delay = backoffDelayRef.current;
      backoffDelayRef.current = Math.min(8000, delay * 2);
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        connectWebSocket();
      }, delay);
    };

    connectWebSocket();

    // Re-check state and reconnect immediately when iPad or mobile phone wakes up
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          connectWebSocket();
        }
        fetchCurrentSyncState().then((state) => {
          if (isDisposed) return;
          if (state) {
            if (typeof state.client_count === 'number') {
              setConnectedDevicesCount(Math.max(1, state.client_count));
            }
            const updatedAt = typeof state.updated_at === 'number' ? state.updated_at : 0;
            if (
              updatedAt > lastProcessedUpdatedAtRef.current &&
              (state.action === 'RESET_TRADES' ||
                state.action === 'DELETE_TRADE' ||
                state.action === 'TRADES_UPDATED' ||
                state.action === 'UPDATE_SETTINGS' ||
                (state.device_id && state.device_id !== deviceId))
            ) {
              lastProcessedUpdatedAtRef.current = updatedAt;
              onRemoteSyncRef.current?.(state);
            }
          }
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isDisposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [effectiveEnabled, deviceId]);

  return {
    isSynced,
    connectedDevicesCount,
    isMaster,
    deviceId,
    syncLoadSlice,
    syncStepTo,
    syncSymbolChange,
    syncResetTrades,
  };
}
