import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense, lazy } from 'react';
import { MouseEventParams } from 'lightweight-charts';
import { TradingViewLayout } from './components/layout/TradingViewLayout';
import { ChartContainer, ChartReadyParams } from './components/chart/ChartContainer';
import { DrawingOverlay } from './components/drawing/DrawingOverlay';
import { ChartTradingOverlay } from './components/trading/ChartTradingOverlay';
import { PaperTradingDrawer } from './components/trading/PaperTradingDrawer';
import { LiveSessionDualChart } from './components/live/LiveSessionDualChart';
import { DrawingItem } from './utils/vectorSerializer';
import { drawingStore, useDrawingStore } from './stores/useDrawingStore';
import { replayStore, useReplayStore } from './stores/replayStore';
import { tradingStore, useTradingStore, ClosedTradeItem } from './stores/tradingStore';
import { normalizeRiskPercentage } from './services/riskEngine';
import { BarData, SymbolInfo, fetchBars, fetchKlines, fetchSymbols, klinesToBars } from './services/api';
import {
  formatOrderContractSymbol,
  roundToSymbolTick,
  getSymbolTickSize,
  getSymbolFallbackPrice,
  symbolsMatch,
  SymbolGapFilter,
  matchesSymbolGapFilter,
} from './utils/symbolUtils';
import { computeExitFocusRange } from './utils/chartScaleMath';
import { findRandomDaySixthBar, mergeAndDedupeBars } from './utils/randomDayBar';
import { MIN_BAR_SPACING } from './hooks/useChart';
import { useSvgReplayDrop } from './hooks/useSvgReplayDrop';
import { useReplayController } from './hooks/useReplayController';
import { useDeviceSync, fetchCurrentSyncState, SyncState } from './hooks/useDeviceSync';

const TradeClassificationModal = lazy(() =>
  import('./components/trading/TradeClassificationModal').then((m) => ({
    default: m.TradeClassificationModal,
  }))
);

const FALLBACK_SYMBOLS = ['BTC', 'ETH'];
const PREFERRED_RESOLUTIONS = ['5m', '15m', '30m', '1h'];
const EXCLUDED_SYMBOLS = new Set(['EUSIDXEUR', 'DEUIDXEUR', 'GER30']);

function isExcludedSymbol(sym: string): boolean {
  const clean = sym.replace('1!', '').replace(/Z\d+$/i, '').trim().toUpperCase();
  return EXCLUDED_SYMBOLS.has(clean);
}

const RESOLUTION_SECONDS: Record<string, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '2h': 7200,
  '4h': 14400,
  '1d': 86400,
  D: 86400,
  '1w': 604800,
  W: 604800,
};

function getResolutionSeconds(res: string): number {
  return RESOLUTION_SECONDS[res] ?? RESOLUTION_SECONDS[res.toLowerCase()] ?? 300;
}

function pickInitialSymbolAndResolution(
  symbols: SymbolInfo[],
  gapFilter: SymbolGapFilter = 'all'
): { symbol: string; resolution: string } {
  const baseEligible = Array.isArray(symbols) ? symbols.filter((s) => !isExcludedSymbol(s.symbol)) : [];
  const filteredEligible =
    gapFilter === 'all' ? baseEligible : baseEligible.filter((s) => matchesSymbolGapFilter(s.symbol, gapFilter));
  const eligible = filteredEligible.length > 0 ? filteredEligible : baseEligible;
  if (eligible.length === 0) {
    const fallbackPool =
      gapFilter === 'session_gap' ? ['ES', 'SPX500'] : FALLBACK_SYMBOLS;
    const sym = fallbackPool[Math.floor(Math.random() * fallbackPool.length)];
    const res = PREFERRED_RESOLUTIONS[Math.floor(Math.random() * PREFERRED_RESOLUTIONS.length)];
    return { symbol: sym, resolution: res };
  }
  const chosen = eligible[Math.floor(Math.random() * eligible.length)];
  const preferredAvailable = chosen.resolutions.filter((r) => PREFERRED_RESOLUTIONS.includes(r));
  const pool = preferredAvailable.length > 0 ? preferredAvailable : PREFERRED_RESOLUTIONS;
  const res = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : '5m';
  return { symbol: chosen.symbol, resolution: res };
}

/**
 * Find the cutIndex (1-based count of visible bars) for the last COMPLETED bar
 * whose close time (bar.time + targetResSec) <= cursorEndTime.
 * Guarantees zero future lookahead leakage when switching timeframes during replay.
 */
function findAntiLookaheadCutIndex(bars: BarData[], targetResolution: string, cursorEndTime: number): number {
  if (bars.length === 0) return 0;
  const resSec = getResolutionSeconds(targetResolution);
  let lastCompletedIdx = -1;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].time + resSec <= cursorEndTime) {
      lastCompletedIdx = i;
    } else {
      break;
    }
  }
  if (lastCompletedIdx >= 0) {
    return lastCompletedIdx + 1;
  }
  return 1;
}

export const App: React.FC = () => {
  const [appMode, setAppMode] = useState<'replay' | 'live'>(() => {
    try {
      if (typeof window !== 'undefined') {
        const path = (window.location.pathname || '').toLowerCase();
        const search = (window.location.search || '').toLowerCase();
        if (path.includes('pa05risk') || search.includes('mode=live') || search.includes('live')) {
          return 'live';
        }
      }
    } catch {}
    return 'replay';
  });

  const handleSwitchToReplay = useCallback(() => {
    setAppMode('replay');
    try {
      if (typeof window !== 'undefined' && window.location.pathname.includes('pa05risk')) {
        window.history.pushState(null, '', '/');
      }
    } catch {}
  }, []);

  const [symbol, setSymbol] = useState<string>('');
  const [availableSymbols, setAvailableSymbols] = useState<string[]>(FALLBACK_SYMBOLS);
  const [symbolsInfo, setSymbolsInfo] = useState<SymbolInfo[]>([]);
  const [resolution, setResolution] = useState<string>(
    () => PREFERRED_RESOLUTIONS[Math.floor(Math.random() * PREFERRED_RESOLUTIONS.length)]
  );
  const [symbolsReady, setSymbolsReady] = useState<boolean>(false);
  const [activeTool, setActiveTool] = useState('crosshair');
  const drawings = useDrawingStore((state) => state.drawings);
  const selectedDrawingId = useDrawingStore((state) => state.selectedDrawingId);
  const canUndo = useDrawingStore((state) => state.canUndo);
  const [bars, setBars] = useState<BarData[]>([]);
  const [chartBars, setChartBars] = useState<BarData[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [contextMenuPoint, setContextMenuPoint] = useState<{ x: number; y: number; price: number; timestamp?: number } | null>(null);
  const [importToast, setImportToast] = useState<string | null>(null);
  const importToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showImportToast = useCallback((message: string, durationMs: number) => {
    if (importToastTimerRef.current !== null) {
      clearTimeout(importToastTimerRef.current);
    }
    setImportToast(message);
    importToastTimerRef.current = setTimeout(() => {
      setImportToast(null);
      importToastTimerRef.current = null;
    }, durationMs);
  }, []);

  const [chartType, setChartType] = useState<'candlestick' | 'line'>('candlestick');

  const handleToggleChartType = useCallback(() => {
    setChartType((prev) => (prev === 'candlestick' ? 'line' : 'candlestick'));
  }, []);

  const [autoJumpToExit, setAutoJumpToExit] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tv-replay-auto-jump-exit') === 'true';
    } catch {
      return false;
    }
  });
  const autoJumpToExitRef = useRef<boolean>(autoJumpToExit);
  useEffect(() => {
    autoJumpToExitRef.current = autoJumpToExit;
  }, [autoJumpToExit]);

  const [autoRandomAfterTrade, setAutoRandomAfterTrade] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tv-replay-auto-random-after-trade') === 'true';
    } catch {
      return false;
    }
  });
  const autoRandomAfterTradeRef = useRef<boolean>(autoRandomAfterTrade);
  useEffect(() => {
    autoRandomAfterTradeRef.current = autoRandomAfterTrade;
  }, [autoRandomAfterTrade]);

  const [symbolGapFilter, setSymbolGapFilter] = useState<SymbolGapFilter>(() => {
    try {
      const saved = localStorage.getItem('tv-replay-symbol-gap-filter');
      if (saved === 'continuous' || saved === 'session_gap' || saved === 'all') {
        return saved;
      }
    } catch {
      // localStorage may fail
    }
    return 'all';
  });
  const symbolGapFilterRef = useRef<SymbolGapFilter>(symbolGapFilter);
  useEffect(() => {
    symbolGapFilterRef.current = symbolGapFilter;
  }, [symbolGapFilter]);

  const [isFastForwarding, setIsFastForwarding] = useState<boolean>(false);
  const isFastForwardingRef = useRef<boolean>(false);
  const fastForwardRunIdRef = useRef<number>(0);
  const pendingAutoRandomRef = useRef<boolean>(false);
  const handleRandomKLineRef = useRef<() => Promise<void>>(async () => {});
  const fastForwardToExitRef = useRef<(entryIdx: number, forceSyncStep?: boolean) => Promise<void>>(async () => {});
  const hoveredChartPriceRef = useRef<number | null>(null);
  const handleQuickTradeRef = useRef<(side: 'buy' | 'sell') => void>(() => {});
  const handleSkipSliceRef = useRef<() => Promise<void>>(async () => {});

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('tv-replay-theme');
      if (saved === 'dark' || saved === 'light') {
        return saved;
      }
    } catch {
      // localStorage may fail in restricted/SSR environments
    }
    return 'light';
  });

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('tv-replay-theme', next);
      } catch {
        // localStorage may fail
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      if (theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    }
  }, [theme]);

  const chartParamsRef = useRef<ChartReadyParams | null>(null);
  const [chartParams, setChartParams] = useState<ChartReadyParams | null>(null);
  const isFreshLoadRef = useRef<boolean>(true);
  const prevLoadedRef = useRef<{ symbol: string; resolution: string } | null>(null);
  const skipNextAutoLoadRef = useRef<boolean>(false);
  const symbolsInfoRef = useRef<SymbolInfo[]>([]);
  const initialSyncSessionRef = useRef<SyncState | null>(null);
  const inFlightSliceRef = useRef<{ symbol: string; resolution: string; cursorTs?: number } | null>(null);
  const symbolRef = useRef<string>(symbol);
  symbolRef.current = symbol;
  const resolutionRef = useRef<string>(resolution);
  resolutionRef.current = resolution;
  const orderContractSymbolRef = useRef<string>('BTC');

  const isDrawerOpen = useTradingStore((state) => state.isDrawerOpen);
  const toggleDrawer = useTradingStore((state) => state.toggleDrawer);

  const isRemoteSyncRef = useRef<boolean>(false);
  const lastLoadedCursorTsRef = useRef<number | null>(null);
  const lastHandledResetTsRef = useRef<number>((() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem('tv_kline_replay_last_reset');
        const parsed = raw ? Number(raw) : 0;
        return Number.isFinite(parsed) ? parsed : 0;
      }
    } catch {}
    return 0;
  })());

  const remoteSyncResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (remoteSyncResetTimerRef.current !== null) {
        clearTimeout(remoteSyncResetTimerRef.current);
        remoteSyncResetTimerRef.current = null;
      }
    };
  }, []);

  const handleRemoteSync = useCallback(async (remoteState: SyncState) => {
    if (remoteSyncResetTimerRef.current !== null) {
      clearTimeout(remoteSyncResetTimerRef.current);
      remoteSyncResetTimerRef.current = null;
    }
    isRemoteSyncRef.current = true;
    try {
      if (remoteState.action === 'RESET_TRADES') {
        const resetTs = Number((remoteState as any).reset_timestamp || 0);
        if (resetTs > 0 && resetTs <= lastHandledResetTsRef.current) {
          return;
        }
        const effectiveResetTs = resetTs > 0 ? resetTs : Date.now();
        lastHandledResetTsRef.current = effectiveResetTs;
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem('tv_kline_replay_last_reset', String(effectiveResetTs));
          }
        } catch {}
        await tradingStore.resetAccount((remoteState as any).initial_balance || 100000, { skipBroadcast: true });
        return;
      }
      if (remoteState.action === 'DELETE_TRADE' && remoteState.trade_id) {
        await tradingStore.deleteTrade(remoteState.trade_id, { skipBackend: true });
        return;
      }
      if (remoteState.action === 'TRADES_UPDATED') {
        await tradingStore.hydrateFromBackend();
        return;
      }
      if (
        remoteState.action === 'UPDATE_SETTINGS' &&
        typeof remoteState.initial_balance === 'number' &&
        remoteState.initial_balance > 0
      ) {
        tradingStore.setInitialBalance(remoteState.initial_balance, { skipBroadcast: true });
        const normalizedRisk = normalizeRiskPercentage(remoteState.risk_percentage);
        if (normalizedRisk !== undefined) {
          tradingStore.setRiskPercentage(normalizedRisk);
        }
        return;
      }

      const curState = replayStore.getState();
      const curSymbol = symbolRef.current;
      const curRes = resolutionRef.current;
      const remoteCleanSym = remoteState.symbol
        ? remoteState.symbol.replace('1!', '').replace(/Z\d+$/i, '')
        : '';

      const isSliceChanged =
        Boolean(remoteState.target_cursor_ts && remoteState.target_cursor_ts !== lastLoadedCursorTsRef.current) ||
        Boolean(remoteCleanSym && remoteCleanSym !== curSymbol) ||
        Boolean(remoteState.resolution && remoteState.resolution !== curRes);

      if (isSliceChanged && remoteState.symbol) {
        const cleanSymbol = remoteCleanSym;
        const targetTf = remoteState.resolution || '5m';
        const targetTs = remoteState.target_cursor_ts ?? undefined;

        const inFlight = inFlightSliceRef.current;
        if (
          inFlight &&
          inFlight.symbol === cleanSymbol &&
          inFlight.resolution === targetTf &&
          inFlight.cursorTs === targetTs
        ) {
          return;
        }

        if (cleanSymbol !== curSymbol || targetTf !== curRes) {
          skipNextAutoLoadRef.current = true;
        }
        setSymbol(cleanSymbol);
        setResolution(targetTf);
        symbolRef.current = cleanSymbol;
        resolutionRef.current = targetTf;
        lastLoadedCursorTsRef.current = targetTs ?? null;

        await replayStore.loadSlice(cleanSymbol, targetTf, targetTs);
        setIsLoading(false);
        const visible = replayStore.getVisibleBars();
        setBars(replayStore.getState().allBars);
        setChartBars(visible);
        chartParamsRef.current?.setData?.(visible, false);

        if (
          typeof remoteState.current_index === 'number' &&
          remoteState.current_index !== replayStore.getState().currentIndex
        ) {
          replayStore.stepTo(remoteState.current_index);
        }
      } else if (
        typeof remoteState.current_index === 'number' &&
        remoteState.current_index !== curState.currentIndex
      ) {
        replayStore.stepTo(remoteState.current_index);
      }
    } catch (err) {
      console.warn('[App] Error applying remote sync:', err);
    } finally {
      remoteSyncResetTimerRef.current = setTimeout(() => {
        isRemoteSyncRef.current = false;
        remoteSyncResetTimerRef.current = null;
      }, 60);
    }
  }, []);

  const {
    syncLoadSlice,
    syncStepTo,
  } = useDeviceSync({
    onRemoteSync: handleRemoteSync,
  });

  const {
    isReplayActive,
    isJumpMode,
    handleToggleReplay,
    handleStepBackward,
    handleStepForward,
  } = useReplayController({
    bars,
    onClearContextMenu: () => setContextMenuPoint(null),
    onStepChange: (newIndex) => {
      if (!isRemoteSyncRef.current && !isFastForwardingRef.current) {
        syncStepTo(newIndex, replayStore.getState().allBars.length);
      }
    },
    onInterceptPause: () => {
      showImportToast(
        autoRandomAfterTradeRef.current
          ? '⏸️ 请先为已平仓交易添加复盘分类标签，完成后自动切换随机新 K 线'
          : '⏸️ 请先为已平仓交易添加复盘分类标签，完成后自动继续回放',
        3500
      );
    },
    autoRandomAfterTrade,
    pendingAutoRandomRef,
    onAutoRandomAfterTrade: () => {
      void handleRandomKLineRef.current();
    },
    isFastForwarding,
    isFastForwardingRef,
  });
  const replayState = useReplayStore();

  useEffect(() => {
    return tradingStore.onTradeClosed(() => {
      if (autoRandomAfterTradeRef.current) {
        pendingAutoRandomRef.current = true;
        if (replayStore.getState().isPlaying) {
          replayStore.pause();
        }
      }
    });
  }, []);

  const fastForwardToExit = useCallback(
    async (entryIdx: number, forceSyncStep = false) => {
      if (isFastForwardingRef.current) return;
      const MAX_FAST_FORWARD_BARS = 2000;
      const MAX_JUMP_HOLD_BARS = 30;
      const runId = ++fastForwardRunIdRef.current;
      isFastForwardingRef.current = true;
      setIsFastForwarding(true);

      if (replayStore.getState().isPlaying) {
        replayStore.pause();
      }

      let scanned = 0;
      let closedOnExit = false;
      let closedOnTimeStop = false;
      let reachedEnd = false;
      let didAsyncFetch = false;

      const closeExpiredPositionsAtBar = (
        bar: BarData,
        visibleBars: BarData[]
      ): boolean => {
        const activeContract = orderContractSymbolRef.current;
        const openPositions = tradingStore
          .getState()
          .positions.filter((p) => symbolsMatch(p.symbol, activeContract));
        if (openPositions.length === 0 || visibleBars.length === 0) return false;

        const currentBarNum = visibleBars.length;
        const snap = visibleBars.slice(-200);
        const startBarNum = Math.max(1, currentBarNum - snap.length + 1);
        let closedAny = false;

        for (const pos of openPositions) {
          const openSec = pos.openTime > 1e11 ? Math.floor(pos.openTime / 1000) : pos.openTime;
          let entryBarIdx = 0;
          for (let i = visibleBars.length - 1; i >= 0; i--) {
            if (visibleBars[i].time < openSec) {
              entryBarIdx = i + 1;
              break;
            }
          }
          const barsHeld = visibleBars.length - entryBarIdx;
          if (barsHeld >= MAX_JUMP_HOLD_BARS) {
            tradingStore.closePosition(
              pos.id,
              bar.close,
              snap,
              bar.time * 1000,
              'EXIT_MANUAL',
              resolutionRef.current,
              startBarNum,
              currentBarNum,
              visibleBars,
              'jump_to_exit'
            );
            closedAny = true;
          }
        }

        return closedAny;
      };

      try {
        const initialVisible = replayStore.getVisibleBars();
        const initialBar = initialVisible[initialVisible.length - 1];
        if (initialBar && closeExpiredPositionsAtBar(initialBar, initialVisible)) {
          closedOnExit = true;
          closedOnTimeStop = true;
        }

        while (!closedOnExit && scanned < MAX_FAST_FORWARD_BARS) {
          if (fastForwardRunIdRef.current !== runId) {
            return;
          }

          let nextBar = replayStore.advanceOneBarSilent();
          if (!nextBar) {
            didAsyncFetch = true;
            showImportToast('⏳ 正在加载后续 K 线并直达止盈/止损...', 10000);
            const cleanSym = symbolRef.current.replace('1!', '').replace(/Z\d+$/i, '');
            const added = await replayStore.fetchMoreForward(
              500,
              cleanSym || orderContractSymbolRef.current,
              resolutionRef.current
            );
            if (fastForwardRunIdRef.current !== runId) {
              return;
            }
            if (added <= 0) {
              reachedEnd = true;
              break;
            }
            nextBar = replayStore.advanceOneBarSilent();
            if (!nextBar) {
              reachedEnd = true;
              break;
            }
          }

          scanned += 1;
          const visible = replayStore.getVisibleBars();
          const currentBarNum = visible.length;
          const snap = visible.slice(-200);
          const startBarNum = Math.max(1, currentBarNum - snap.length + 1);
          const tickOutcome = tradingStore.onPriceTick(
            nextBar.close,
            snap,
            nextBar,
            orderContractSymbolRef.current,
            resolutionRef.current,
            startBarNum,
            currentBarNum,
            visible,
            'jump_to_exit'
          );

          if (tickOutcome.newClosedTrades.length > 0) {
            closedOnExit = true;
            break;
          }

          if (closeExpiredPositionsAtBar(nextBar, visible)) {
            closedOnExit = true;
            closedOnTimeStop = true;
            break;
          }
        }

        if (fastForwardRunIdRef.current !== runId) {
          return;
        }

        if (replayStore.getState().isPlaying) {
          replayStore.pause();
        }

        replayStore.commitSilentSync();

        const visible = replayStore.getVisibleBars();
        const allLoadedBars = replayStore.getState().allBars;
        const exitIdx = replayStore.getState().currentIndex;

        const chart = chartParamsRef.current?.chart;
        const prevRange = chart?.timeScale?.().getVisibleLogicalRange?.() ?? null;
        const chartWidth =
          (typeof chart?.timeScale?.().width === 'function' ? chart.timeScale().width() : 0) ||
          (typeof document !== 'undefined'
            ? document.querySelector('.tv-chart-viewport')?.clientWidth ?? 800
            : 800);
        const targetRange = computeExitFocusRange({
          entryIdx,
          exitIdx,
          prevRange,
          chartWidth,
          minBarSpacing: MIN_BAR_SPACING,
        });

        if (chartParamsRef.current?.focusDataAndRange) {
          chartParamsRef.current.focusDataAndRange(visible, targetRange.from, targetRange.to);
        } else {
          chartParamsRef.current?.setData?.(visible, false);
        }

        setBars(allLoadedBars);
        setChartBars(visible);

        if ((didAsyncFetch || forceSyncStep) && !isRemoteSyncRef.current) {
          syncStepTo(exitIdx, allLoadedBars.length);
        }

        if (closedOnTimeStop) {
          showImportToast('⏱️ 持仓满 30 根 K 线未触及 TP/SL，已按第 30 根收盘价平仓', 4000);
        } else if (!closedOnExit) {
          if (scanned >= MAX_FAST_FORWARD_BARS && !reachedEnd) {
            showImportToast('⏹️ 已向后扫描 2000 根 K 线仍未触及止盈/止损，已自动停止', 4000);
          } else {
            showImportToast('⏹️ 已推进至历史数据末尾，未触及止盈/止损', 4000);
          }
        } else if (didAsyncFetch) {
          if (importToastTimerRef.current !== null) {
            clearTimeout(importToastTimerRef.current);
            importToastTimerRef.current = null;
          }
          setImportToast(null);
        }
      } finally {
        if (fastForwardRunIdRef.current === runId) {
          isFastForwardingRef.current = false;
          setIsFastForwarding(false);
        }
      }
    },
    [showImportToast, syncStepTo]
  );
  fastForwardToExitRef.current = fastForwardToExit;

  const handleToggleAutoJumpToExit = useCallback(() => {
    const next = !autoJumpToExitRef.current;
    autoJumpToExitRef.current = next;
    setAutoJumpToExit(next);
    try {
      localStorage.setItem('tv-replay-auto-jump-exit', String(next));
    } catch {
      // localStorage may fail
    }
    if (!next) {
      fastForwardRunIdRef.current += 1;
      isFastForwardingRef.current = false;
      setIsFastForwarding(false);
      showImportToast('已关闭：入场直达止盈/止损', 2000);
      return;
    }

    const activeContract = orderContractSymbolRef.current;
    const activePositions = tradingStore
      .getState()
      .positions.filter((p) => symbolsMatch(p.symbol, activeContract));
    if (activePositions.length > 0 && !isFastForwardingRef.current) {
      const hasTpOrSl = activePositions.some(
        (p) => p.takeProfitPrice != null || p.stopLossPrice != null
      );
      if (hasTpOrSl) {
        const rs = replayStore.getState();
        const openTs = activePositions[0].openTime;
        const openSec = openTs > 1e11 ? Math.floor(openTs / 1000) : openTs;
        const foundIdx = rs.allBars.findIndex((b) => b.time >= openSec);
        const entryIdx = foundIdx >= 0 && foundIdx <= rs.currentIndex ? foundIdx : rs.currentIndex;
        void fastForwardToExit(entryIdx, true);
      } else {
        showImportToast('⚠️ 已开启入场直达：当前持仓未设置止盈/止损，暂不快进', 3500);
      }
    } else {
      showImportToast('⚡ 已开启：入场直达止盈/止损', 2000);
    }
  }, [fastForwardToExit, showImportToast]);

  const handleToggleAutoRandomAfterTrade = useCallback(() => {
    const next = !autoRandomAfterTradeRef.current;
    autoRandomAfterTradeRef.current = next;
    setAutoRandomAfterTrade(next);
    if (!next) {
      pendingAutoRandomRef.current = false;
    }
    try {
      localStorage.setItem('tv-replay-auto-random-after-trade', String(next));
    } catch {
      // localStorage may fail
    }
    showImportToast(
      next ? '🎲 已开启：平仓后自动随机新 K 线' : '已关闭：平仓后自动随机新 K 线',
      2000
    );
  }, [showImportToast]);

  const handleToggleSymbolGapFilter = useCallback(() => {
    const current = symbolGapFilterRef.current;
    const next: SymbolGapFilter =
      current === 'all' ? 'continuous' : current === 'continuous' ? 'session_gap' : 'all';
    symbolGapFilterRef.current = next;
    setSymbolGapFilter(next);
    try {
      localStorage.setItem('tv-replay-symbol-gap-filter', next);
    } catch {
      // localStorage may fail
    }
    const toastMsg =
      next === 'continuous'
        ? '🌊 品种类别：无跳空 (24h 流畅交易)'
        : next === 'session_gap'
        ? '📊 品种类别：有日内跳空 (期货/指数/贵金属)'
        : '🌐 品种类别：全部品种';
    showImportToast(toastMsg, 2200);

    const activeSym = symbolRef.current;
    if (next !== 'all' && activeSym && !matchesSymbolGapFilter(activeSym, next)) {
      void handleRandomKLineRef.current();
    }
  }, [showImportToast]);

  // Fetch available symbols/instruments + initial sync state and hydrate persisted trades on mount
  useEffect(() => {
    let cancelled = false;
    tradingStore.hydrateFromBackend();

    Promise.all([
      fetchSymbols().catch((err) => {
        console.warn(`Could not load symbols from API: ${err.message}. Using fallback.`);
        return [] as SymbolInfo[];
      }),
      fetchCurrentSyncState().catch(() => null),
    ]).then(([symbols, syncState]) => {
      if (cancelled) return;

      const resolvedSymbols = Array.isArray(symbols)
        ? symbols.filter((s) => !isExcludedSymbol(s.symbol))
        : [];
      if (resolvedSymbols.length > 0) {
        symbolsInfoRef.current = resolvedSymbols;
        setSymbolsInfo(resolvedSymbols);
        replayStore.setSymbolRanges?.(resolvedSymbols);
        setAvailableSymbols(resolvedSymbols.map((s) => s.symbol));
      }

      const fallback = pickInitialSymbolAndResolution(resolvedSymbols, symbolGapFilterRef.current);
      let initSymbol = fallback.symbol;
      let initResolution = fallback.resolution;

      if (syncState && typeof syncState.initial_balance === 'number' && syncState.initial_balance > 0) {
        tradingStore.setInitialBalance(syncState.initial_balance, { skipBroadcast: true });
        const normalizedRisk = normalizeRiskPercentage(syncState.risk_percentage);
        if (normalizedRisk !== undefined) {
          tradingStore.setRiskPercentage(normalizedRisk);
        }
      }

      if (syncState && syncState.target_cursor_ts && (!syncState.symbol || !isExcludedSymbol(syncState.symbol))) {
        initialSyncSessionRef.current = syncState;
        if (syncState.symbol) {
          const syncCleanSym = syncState.symbol.replace('1!', '').replace(/Z\d+$/i, '');
          if (syncCleanSym && !isExcludedSymbol(syncCleanSym)) {
            initSymbol = syncCleanSym;
          }
        }
        if (syncState.resolution) {
          initResolution = syncState.resolution;
        }
      } else {
        initialSyncSessionRef.current = null;
      }

      setSymbol((prev) => (syncState?.target_cursor_ts ? initSymbol : prev || initSymbol));
      setResolution(initResolution);
      symbolRef.current = initSymbol;
      resolutionRef.current = initResolution;
      setSymbolsReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Re-hydrate trades from backend when tab becomes visible or regains focus
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        tradingStore.hydrateFromBackend();
      }
    };
    const handleFocus = () => {
      tradingStore.hydrateFromBackend();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  // Load bar data from backend API with fallback seed data
  useEffect(() => {
    if (!symbolsReady || !symbol) return;

    if (skipNextAutoLoadRef.current) {
      skipNextAutoLoadRef.current = false;
      prevLoadedRef.current = { symbol, resolution };
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    isFreshLoadRef.current = true;

    const prevLoaded = prevLoadedRef.current;
    if (prevLoaded !== null && prevLoaded.symbol !== symbol) {
      drawingStore.reset();
    }
    const isSameSymbolResolutionSwitch =
      prevLoaded !== null &&
      prevLoaded.symbol === symbol &&
      prevLoaded.resolution !== resolution;

    // Anti-lookahead timeframe switch anchor:
    // - Never add prevResSec to curBar.time (which leaks the next un-replayed sub-bar under ts <= cursor_ts)
    // - When switching to a higher TF mid-bucket, align to bucketStart - 1 so only completed higher-TF bars
    //   appear in `before` and `after` resumes cleanly at `bucketStart` without skipping the rest of the bucket.
    let anchorEndTime: number | null = null;
    let targetCursorTs: number | undefined = undefined;
    if (isSameSymbolResolutionSwitch && replayStore.getState().isReplayActive) {
      const curBar = replayStore.getCurrentBar();
      if (curBar) {
        const prevSec = getResolutionSeconds(prevLoaded.resolution);
        const nextSec = getResolutionSeconds(resolution);
        anchorEndTime = curBar.time + prevSec;
        if (nextSec > prevSec) {
          const bucketStart = curBar.time - (curBar.time % nextSec);
          const isBucketComplete = curBar.time + prevSec >= bucketStart + nextSec;
          targetCursorTs = isBucketComplete ? bucketStart + nextSec - 1 : bucketStart - 1;
        } else if (nextSec < prevSec) {
          targetCursorTs = curBar.time + prevSec - 1;
        } else {
          targetCursorTs = curBar.time;
        }
      }
    }

    const cleanSymbol = symbol.replace('1!', '').replace(/Z\d+$/i, '');

    const runLoad = async () => {
      let resolvedTargetCursorTs = targetCursorTs;
      let existingSession: SyncState | null = null;

      const pendingSync = initialSyncSessionRef.current;
      if (!resolvedTargetCursorTs && pendingSync && pendingSync.target_cursor_ts) {
        const pendingCleanSym = pendingSync.symbol
          ? pendingSync.symbol.replace('1!', '').replace(/Z\d+$/i, '')
          : '';
        if (
          (!pendingCleanSym || pendingCleanSym === cleanSymbol) &&
          (!pendingSync.resolution || pendingSync.resolution === resolution)
        ) {
          resolvedTargetCursorTs = pendingSync.target_cursor_ts;
          existingSession = pendingSync;
        }
      }

      if (!resolvedTargetCursorTs) {
        const symInfo = symbolsInfoRef.current.find(
          (s) => s.symbol === cleanSymbol || s.symbol === symbol || s.symbol.startsWith(cleanSymbol)
        );
        const resSec = getResolutionSeconds(resolution);
        const minTs = symInfo?.min_ts ?? 1577836800; // 2020-01-01
        const maxTs = symInfo?.max_ts ?? 1794441300; // 2026-11-21
        const earliest = minTs + 201 * resSec;
        const latest = Math.max(earliest, maxTs - 1000 * resSec);
        if (latest > earliest) {
          const raw = Math.floor(Math.random() * (latest - earliest)) + earliest;
          resolvedTargetCursorTs = raw - (raw % resSec) + resSec - 1;
        }
      }

      inFlightSliceRef.current = {
        symbol: cleanSymbol,
        resolution,
        cursorTs: resolvedTargetCursorTs,
      };
      lastLoadedCursorTsRef.current = resolvedTargetCursorTs ?? null;

      try {
        await replayStore.loadSlice(cleanSymbol, resolution, resolvedTargetCursorTs);
        if (cancelled) return;

        initialSyncSessionRef.current = null;
        inFlightSliceRef.current = null;
        prevLoadedRef.current = { symbol: cleanSymbol, resolution };
        lastLoadedCursorTsRef.current = resolvedTargetCursorTs ?? null;
        setIsLoading(false);

        const loadedIndex = replayStore.getState().currentIndex;
        if (
          existingSession &&
          typeof existingSession.current_index === 'number' &&
          existingSession.current_index !== loadedIndex
        ) {
          replayStore.stepTo(existingSession.current_index);
        }

        const visible = replayStore.getVisibleBars();
        const allLoadedBars = replayStore.getState().allBars;
        setBars(allLoadedBars);
        setChartBars(visible);

        if (!existingSession && resolvedTargetCursorTs) {
          syncLoadSlice(
            cleanSymbol,
            resolution,
            resolvedTargetCursorTs,
            replayStore.getState().currentIndex,
            allLoadedBars.length
          );
        }
      } catch {
        if (cancelled) return;
        inFlightSliceRef.current = null;
        initialSyncSessionRef.current = null;
        fetchBars(cleanSymbol, resolution, undefined, { limit: 5000 })
          .then((data) => {
            if (!cancelled) {
              prevLoadedRef.current = { symbol, resolution };
              setIsLoading(false);

              if (data && data.length > 0) {
                let sessionBars = data;
                let initialCut: number;

                if (isSameSymbolResolutionSwitch && anchorEndTime !== null) {
                  // Anchor to the last fully completed bar at or before the previous replay cursor
                  const alignedCut = findAntiLookaheadCutIndex(data, resolution, anchorEndTime);
                  const startIdx = Math.max(0, alignedCut - 201);
                  sessionBars = data.slice(startIdx);
                  initialCut = alignedCut - startIdx;
                } else if (data.length >= 201) {
                  // Left side renders at most 200 bars, starting from bar 201
                  const minStartBar = 201;
                  const maxTarget = Math.max(minStartBar, data.length - 300);
                  const randomStartBar = Math.floor(Math.random() * (maxTarget - minStartBar + 1)) + minStartBar;
                  const sliceStart = randomStartBar - 201;
                  sessionBars = data.slice(sliceStart);
                  initialCut = 201;
                } else {
                  sessionBars = data;
                  initialCut = Math.max(1, Math.floor(data.length * 0.75));
                }

                setBars(sessionBars);
                replayStore.initialize(sessionBars, initialCut);
                const visible = replayStore.getVisibleBars();
                setChartBars(visible);
                if (!existingSession && sessionBars.length >= 201) {
                  syncLoadSlice(cleanSymbol, resolution, sessionBars[200]?.time, initialCut, sessionBars.length);
                }
              } else {
                setBars([]);
                setChartBars([]);
              }
            }
          })
          .catch((err) => {
            if (!cancelled) {
              prevLoadedRef.current = { symbol, resolution };
              console.warn(`Could not load bars from API for ${cleanSymbol}: ${err.message}. Using demo seed data.`);
              const demoTime = Math.floor(Date.now() / 1000) - 3600 * 10;
              const fallbackAnchor = getSymbolFallbackPrice(cleanSymbol);
              const amp = Math.max(fallbackAnchor * 0.001, 0.001);
              const fallbackBars: BarData[] = Array.from({ length: 60 }, (_, i) => {
                const time = demoTime + i * 300;
                const base = fallbackAnchor + Math.sin(i / 5) * amp;
                const open = roundToSymbolTick(base, cleanSymbol);
                const high = roundToSymbolTick(base + amp * 0.25, cleanSymbol);
                const low = roundToSymbolTick(base - amp * 0.25, cleanSymbol);
                const close = roundToSymbolTick((open + high + low) / 3, cleanSymbol);
                const volume = Math.floor(Math.random() * 500 + 100);
                return { time, open, high, low, close, volume };
              });
              setBars(fallbackBars);
              setIsLoading(false);
              const fallbackCut = Math.min(201, fallbackBars.length);
              replayStore.initialize(fallbackBars, fallbackCut);
            }
          });
      }
    };

    runLoad();

    return () => {
      cancelled = true;
      fastForwardRunIdRef.current += 1;
      isFastForwardingRef.current = false;
      setIsFastForwarding(false);
      pendingAutoRandomRef.current = false;
    };
  }, [symbolsReady, symbol, resolution]);

  // Subscribe to replay events to update chart canvas and synchronously drive paper trading
  useEffect(() => {
    const unsubStep = replayStore.onStep((nextBar) => {
      if (isFastForwardingRef.current) {
        return;
      }
      chartParamsRef.current?.updateBar(nextBar);
      const visible = replayStore.getVisibleBars();
      const currentBarNum = visible.length;
      const snap = visible.slice(-200);
      const startBarNum = Math.max(1, currentBarNum - snap.length + 1);

      // Track bars watched before opening a trade while no positions are active
      if (tradingStore.getState().positions.length === 0) {
        tradingStore.incrementBarsWatched();
      }

      const tickOutcome = tradingStore.onPriceTick(
        nextBar.close,
        snap,
        nextBar,
        orderContractSymbolRef.current,
        resolutionRef.current,
        startBarNum,
        currentBarNum,
        visible
      );

      if (
        autoJumpToExitRef.current &&
        !isRemoteSyncRef.current &&
        tickOutcome.survivingEnteredCount > 0
      ) {
        const activeContract = orderContractSymbolRef.current;
        const activePositions = tradingStore
          .getState()
          .positions.filter((p) => symbolsMatch(p.symbol, activeContract));
        if (activePositions.length > 0) {
          const hasTpOrSl = activePositions.some(
            (p) => p.takeProfitPrice != null || p.stopLossPrice != null
          );
          if (!hasTpOrSl) {
            if (replayStore.getState().isPlaying) {
              replayStore.pause();
            }
            showImportToast('⚠️ 当前持仓未设置止盈或止损，已停止自动直达', 3500);
          } else {
            void fastForwardToExitRef.current(replayStore.getState().currentIndex);
          }
        }
      }
    });

    const unsubReset = replayStore.onReset((visible) => {
      const preserveRange = !isFreshLoadRef.current;
      isFreshLoadRef.current = false;
      setChartBars(visible);
      chartParamsRef.current?.setData(visible, preserveRange);
    });

    return () => {
      unsubStep();
      unsubReset();
    };
  }, []);

  const handleChartReady = (params: ChartReadyParams) => {
    chartParamsRef.current = params;
    setChartParams(params);
    if (replayStore.getState().isReplayActive) {
      params.setData(replayStore.getVisibleBars());
    }
  };

  const handleAddDrawing = (drawing: DrawingItem) => {
    drawingStore.addDrawing(drawing);
  };

  const handleUpdateDrawing = (drawing: DrawingItem) => {
    drawingStore.updateDrawing(drawing);
  };

  const handleDeleteDrawing = (id: string) => {
    drawingStore.deleteDrawing(id);
  };

  const handleSmartDelete = () => {
    drawingStore.smartDelete();
  };

  const handleUndo = () => {
    drawingStore.undo();
  };

  // Global hotkeys: Q/W/E (Drawing tools), Alt+R (Range Export), Alt+L (Chart Type), Shift+R (Replay), Ctrl+Z / Cmd+Z (Undo), Delete / Backspace
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }

      const tradingState = tradingStore.getState();
      if (tradingState.isTagModalOpen) {
        return;
      }

      const target = event.target as HTMLElement | null;
      const contentEditableEl =
        target && typeof target.closest === 'function'
          ? target.closest('[contenteditable]')
          : null;
      const isTargetContentEditable = Boolean(
        target?.isContentEditable ||
          (contentEditableEl && contentEditableEl.getAttribute('contenteditable') !== 'false')
      );
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          isTargetContentEditable)
      ) {
        return;
      }

      const keyLower = (event.key ?? '').toLowerCase();
      const code = event.code;

      // Single-key drawing tool shortcuts: Q (Trendline), W (Horizontal Ray), E (Fibonacci)
      // Quick trading shortcuts: B (Quick Buy), S (Quick Sell), X (Quick Skip / Pass)
      if (
        !tradingState.isDrawerOpen &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        if (code === 'KeyB' || keyLower === 'b') {
          event.preventDefault();
          handleQuickTradeRef.current('buy');
          return;
        }
        if (code === 'KeyS' || keyLower === 's') {
          event.preventDefault();
          handleQuickTradeRef.current('sell');
          return;
        }
        if (code === 'KeyX' || keyLower === 'x') {
          event.preventDefault();
          void handleSkipSliceRef.current();
          return;
        }

        const singleKeyToolMap: Record<string, string> = {
          q: 'trendline',
          KeyQ: 'trendline',
          w: 'horizontal-ray',
          KeyW: 'horizontal-ray',
          e: 'fibonacci',
          KeyE: 'fibonacci',
        };
        const mappedTool = singleKeyToolMap[code] ?? singleKeyToolMap[keyLower];
        if (mappedTool) {
          event.preventDefault();
          setActiveTool((prev) => (prev === mappedTool ? 'crosshair' : mappedTool));
          return;
        }
      }

      // Hotkeys Alt+R for range export and Alt+L for chart type toggle
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (code === 'KeyR' || keyLower === 'r') {
          event.preventDefault();
          setActiveTool((prev) => (prev === 'range-export' ? 'crosshair' : 'range-export'));
          return;
        }
        if (code === 'KeyL' || keyLower === 'l') {
          event.preventDefault();
          handleToggleChartType();
          return;
        }
      }

      // Escape to cancel active drawing or range selection and return to 'crosshair'
      if (event.key === 'Escape') {
        setActiveTool((prev) => (prev !== 'crosshair' ? 'crosshair' : prev));
      }

      // Hotkey Shift + R to toggle replay mode (ignoring Ctrl/Meta/Alt combos like Ctrl+Shift+R)
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.shiftKey &&
        (event.code === 'KeyR' || event.key.toLowerCase() === 'r')
      ) {
        event.preventDefault();
        handleToggleReplay();
        return;
      }

      // Hotkey Ctrl+Z or Cmd+Z to undo drawing
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === 'z' || event.key === 'Z' || event.code === 'KeyZ')
      ) {
        event.preventDefault();
        drawingStore.undo();
        return;
      }

      // Hotkey Delete or Backspace to delete selected drawing
      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const selId = drawingStore.getState().selectedDrawingId;
        if (selId) {
          event.preventDefault();
          drawingStore.deleteSelected();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleToggleReplay, handleToggleChartType]);

  const handleChartClick = (param: MouseEventParams) => {
    if (replayStore.getState().isJumpMode && param.time) {
      const time = typeof param.time === 'number' ? param.time : Number(param.time);
      replayStore.jumpToBar(time);
    }
  };

  const authoritativeBars = replayState.allBars.length > 0 ? replayState.allBars : bars;

  const visibleBars = useMemo(
    () => (isReplayActive ? replayState.allBars.slice(0, replayState.currentIndex + 1) : authoritativeBars),
    [isReplayActive, replayState.allBars, replayState.currentIndex, authoritativeBars]
  );

  // Determine current candle & quotes
  const currentBar = isReplayActive
    ? (replayState.currentIndex >= 0 ? replayState.allBars[replayState.currentIndex] ?? null : null)
    : authoritativeBars.length > 0
    ? authoritativeBars[authoritativeBars.length - 1]
    : null;

  const activeSymbol = symbol || availableSymbols[0] || 'BTC';
  const currentPrice = currentBar ? currentBar.close : getSymbolFallbackPrice(activeSymbol);
  const orderContractSymbol = formatOrderContractSymbol(activeSymbol);
  orderContractSymbolRef.current = orderContractSymbol;

  const stableTimeToCoordinate = useCallback(
    (t: number) => chartParamsRef.current?.timeToCoordinate(t) ?? null,
    []
  );
  const stablePriceToCoordinate = useCallback(
    (p: number) => chartParamsRef.current?.priceToCoordinate(p) ?? null,
    []
  );
  const stableCoordinateToTime = useCallback(
    (x: number) => chartParamsRef.current?.coordinateToTime(x) ?? null,
    []
  );
  const stableCoordinateToPrice = useCallback(
    (y: number) => chartParamsRef.current?.coordinateToPrice(y) ?? null,
    []
  );

  const handleClearContextMenu = useCallback(() => {
    setContextMenuPoint(null);
  }, []);

  const buttonLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressButtonClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const buttonTouchStartRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const suppressButtonClickRef = useRef<boolean>(false);
  const lastButtonXRef = useRef<number | null>(null);

  const clearButtonLongPressTimer = useCallback(() => {
    if (buttonLongPressTimerRef.current !== null) {
      clearTimeout(buttonLongPressTimerRef.current);
      buttonLongPressTimerRef.current = null;
    }
  }, []);

  const clearSuppressButtonClickTimer = useCallback(() => {
    if (suppressButtonClickTimerRef.current !== null) {
      clearTimeout(suppressButtonClickTimerRef.current);
      suppressButtonClickTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearButtonLongPressTimer();
      clearSuppressButtonClickTimer();
      if (importToastTimerRef.current !== null) {
        clearTimeout(importToastTimerRef.current);
        importToastTimerRef.current = null;
      }
    };
  }, [clearButtonLongPressTimer, clearSuppressButtonClickTimer]);

  const handleVirtualButtonTouchStart = useCallback(
    (e: React.TouchEvent<HTMLButtonElement>) => {
      if (e.touches.length !== 1) {
        clearButtonLongPressTimer();
        buttonTouchStartRef.current = null;
        return;
      }
      const touch = e.touches[0];
      buttonTouchStartRef.current = { clientX: touch.clientX, clientY: touch.clientY };
      lastButtonXRef.current = touch.clientX;
      suppressButtonClickRef.current = false;

      clearButtonLongPressTimer();
      buttonLongPressTimerRef.current = setTimeout(() => {
        const startPos = buttonTouchStartRef.current;
        if (!startPos) return;
        suppressButtonClickRef.current = true;
        const containerEl = document.querySelector('.tv-chart-viewport');
        if (containerEl) {
          const rect = containerEl.getBoundingClientRect();
          const x = startPos.clientX - rect.left;
          const y = startPos.clientY - rect.top;
          const p = chartParamsRef.current?.coordinateToPrice(y) ?? null;
          if (p !== null && p > 0) {
            try {
              if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                navigator.vibrate(50);
              }
            } catch {
              // Ignore vibrate errors
            }
            setContextMenuPoint({
              x,
              y,
              price: roundToSymbolTick(p, orderContractSymbol),
              timestamp: Date.now(),
            });
          }
        }
        buttonLongPressTimerRef.current = null;
      }, 500);
    },
    [clearButtonLongPressTimer, orderContractSymbol]
  );

  const handleVirtualButtonTouchMove = useCallback(
    (e: React.TouchEvent<HTMLButtonElement>) => {
      if (!buttonTouchStartRef.current) return;
      if (e.touches.length !== 1) {
        clearButtonLongPressTimer();
        return;
      }
      const touch = e.touches[0];
      const dx = touch.clientX - buttonTouchStartRef.current.clientX;
      const dy = touch.clientY - buttonTouchStartRef.current.clientY;
      if (Math.hypot(dx, dy) > 8) {
        clearButtonLongPressTimer();
      }

      // Smooth chart panning when dragging horizontally across the right virtual button strip
      if (lastButtonXRef.current !== null && chartParamsRef.current?.chart) {
        const deltaX = touch.clientX - lastButtonXRef.current;
        if (Math.abs(touch.clientX - (buttonTouchStartRef.current?.clientX ?? touch.clientX)) > 8) {
          suppressButtonClickRef.current = true;
          try {
            const chart = chartParamsRef.current.chart;
            const currentPos = chart.timeScale().scrollPosition();
            const barSpacing = chart.timeScale().options().barSpacing || 6;
            chart.timeScale().scrollToPosition(currentPos + deltaX / barSpacing, false);
          } catch {
            // ignore
          }
        }
        lastButtonXRef.current = touch.clientX;
      }
    },
    [clearButtonLongPressTimer]
  );

  const handleVirtualButtonTouchEnd = useCallback(() => {
    clearButtonLongPressTimer();
    buttonTouchStartRef.current = null;
    lastButtonXRef.current = null;
    if (suppressButtonClickRef.current) {
      clearSuppressButtonClickTimer();
      suppressButtonClickTimerRef.current = setTimeout(() => {
        suppressButtonClickRef.current = false;
        suppressButtonClickTimerRef.current = null;
      }, 150);
    }
  }, [clearButtonLongPressTimer, clearSuppressButtonClickTimer]);

  const handleVirtualButtonTouchCancel = useCallback(() => {
    clearButtonLongPressTimer();
    clearSuppressButtonClickTimer();
    buttonTouchStartRef.current = null;
    lastButtonXRef.current = null;
    suppressButtonClickRef.current = false;
  }, [clearButtonLongPressTimer, clearSuppressButtonClickTimer]);

  const recentBarsSnapshot = useMemo(() => visibleBars.slice(-200), [visibleBars]);

  // SVG Replay Drag & Drop and Importer hook
  const { handleDragOver, handleDrop } = useSvgReplayDrop({
    setBars,
    setChartBars,
    setSymbol,
    setResolution,
    symbolRef,
    resolutionRef,
    isFreshLoadRef,
    skipNextAutoLoadRef,
    showToast: showImportToast,
  });

  const handleRandomKLine = useCallback(async () => {
    fastForwardRunIdRef.current += 1;
    isFastForwardingRef.current = false;
    setIsFastForwarding(false);
    pendingAutoRandomRef.current = false;
    setContextMenuPoint(null);
    replayStore.pause();
    setIsLoading(true);

    let symList = (symbolsInfoRef.current.length > 0 ? symbolsInfoRef.current : symbolsInfo).filter(
      (s) => !isExcludedSymbol(s.symbol)
    );
    if (symList.length === 0) {
      try {
        const fetched = await fetchSymbols();
        const eligibleFetched = Array.isArray(fetched)
          ? fetched.filter((s) => !isExcludedSymbol(s.symbol))
          : [];
        if (eligibleFetched.length > 0) {
          symList = eligibleFetched;
          symbolsInfoRef.current = eligibleFetched;
          setSymbolsInfo(eligibleFetched);
          replayStore.setSymbolRanges?.(eligibleFetched);
          setAvailableSymbols(eligibleFetched.map((s) => s.symbol));
        }
      } catch {
        // Fallback to availableSymbols / current symbol below
      }
    }

    const currentSym = symbolRef.current || '';
    const currentClean = currentSym.replace('1!', '').replace(/Z\d+$/i, '');
    const rawCandidates =
      symList.length > 0
        ? symList.map((s) => s.symbol)
        : availableSymbols.length > 0
        ? availableSymbols
        : [currentSym || 'BTC'];
    const eligibleCandidates = rawCandidates.filter((s) => !isExcludedSymbol(s));
    const activeGapFilter = symbolGapFilterRef.current;
    const gapFilteredCandidates =
      activeGapFilter === 'all'
        ? eligibleCandidates
        : eligibleCandidates.filter((s) => matchesSymbolGapFilter(s, activeGapFilter));
    const fallbackForFilter =
      activeGapFilter === 'session_gap' ? ['ES', 'SPX500'] : FALLBACK_SYMBOLS;
    const candidates =
      gapFilteredCandidates.length > 0
        ? gapFilteredCandidates
        : eligibleCandidates.length > 0 && activeGapFilter === 'all'
        ? eligibleCandidates
        : fallbackForFilter;
    const filteredCandidates =
      candidates.length > 1 && currentClean
        ? candidates.filter((s) => s.replace('1!', '').replace(/Z\d+$/i, '') !== currentClean)
        : candidates;
    const pool = filteredCandidates.length > 0 ? filteredCandidates : candidates;
    const rawChosen = pool[Math.floor(Math.random() * pool.length)] || currentSym || 'BTC';
    const cleanSymbol = rawChosen.replace('1!', '').replace(/Z\d+$/i, '');

    const symInfo = symList.find(
      (s) => s.symbol === cleanSymbol || s.symbol === rawChosen || s.symbol.startsWith(cleanSymbol)
    );
    let targetRes = resolutionRef.current || resolution;
    if (symInfo?.resolutions && symInfo.resolutions.length > 0 && !symInfo.resolutions.includes(targetRes)) {
      const preferred = symInfo.resolutions.filter((r) => PREFERRED_RESOLUTIONS.includes(r));
      targetRes = preferred.length > 0 ? preferred[0] : symInfo.resolutions[0];
    }

    const resSec = getResolutionSeconds(targetRes);
    const minTs = symInfo?.min_ts ?? 1577836800;
    const maxTs = symInfo?.max_ts ?? 1794441300;
    const earliest = minTs + 201 * resSec;
    const latest = Math.max(earliest, maxTs - 1000 * resSec);
    let targetCursorTs: number | undefined = undefined;
    if (latest > earliest) {
      const raw = Math.floor(Math.random() * (latest - earliest)) + earliest;
      targetCursorTs = raw - (raw % resSec) + resSec - 1;
    }

    // For intraday timeframes, align the random cursor to the 6th bar of a trading day
    // (counting bar #1 right after a cross-day/session gap, or at 00:00 UTC for 24/7 markets)
    // so users never land right before an overnight gap at the end of a session.
    if (targetCursorTs !== undefined && resSec < 86400) {
      try {
        const lookbackLimit = resSec <= 60 ? 1500 : 500;
        const [beforeCol, afterCol] = await Promise.all([
          fetchKlines(cleanSymbol, targetRes, targetCursorTs, 'before', lookbackLimit),
          fetchKlines(cleanSymbol, targetRes, targetCursorTs, 'after', 500),
        ]);
        const windowBars = mergeAndDedupeBars(klinesToBars(beforeCol), klinesToBars(afterCol));
        const sixthBarTs = findRandomDaySixthBar(windowBars, resSec, { minFutureBars: 100 });
        if (sixthBarTs !== null) {
          targetCursorTs = sixthBarTs;
        }
      } catch {
        // Fall back to unaligned targetCursorTs if alignment prefetch fails
      }
    }

    // Reset pending orders, active positions, and watched bars for fresh practice session
    tradingStore.setState({
      orders: [],
      positions: [],
      barsSinceLastTrade: 0,
    });
    drawingStore.reset();

    // Reset pan & vertical scale so old offsets/coordinates don't leave the new candles off-screen
    chartParamsRef.current?.resetPan?.();
    chartParamsRef.current?.resetVerticalScale?.();

    const applyActiveSymbolAndRes = () => {
      if (cleanSymbol !== symbolRef.current || targetRes !== resolutionRef.current) {
        skipNextAutoLoadRef.current = true;
        setSymbol(cleanSymbol);
        symbolRef.current = cleanSymbol;
        if (targetRes !== resolutionRef.current) {
          setResolution(targetRes);
          resolutionRef.current = targetRes;
        }
      }
      orderContractSymbolRef.current = formatOrderContractSymbol(cleanSymbol);
      prevLoadedRef.current = { symbol: cleanSymbol, resolution: targetRes };
    };

    try {
      await replayStore.loadSlice(cleanSymbol, targetRes, targetCursorTs);
      applyActiveSymbolAndRes();
      const visible = replayStore.getVisibleBars();
      const allLoadedBars = replayStore.getState().allBars;
      setBars(allLoadedBars);
      setChartBars(visible);
      chartParamsRef.current?.setData?.(visible, false);
      lastLoadedCursorTsRef.current = targetCursorTs ?? null;
      syncLoadSlice(cleanSymbol, targetRes, targetCursorTs, replayStore.getState().currentIndex, allLoadedBars.length);
      showImportToast(`已随机切换至 ${cleanSymbol} (${targetRes})`, 2500);
    } catch (err) {
      console.warn('Failed to load random slice via loadSlice, trying fetchBars:', err);
      try {
        const data = await fetchBars(cleanSymbol, targetRes, undefined, { limit: 5000 });
        if (data && data.length > 0) {
          applyActiveSymbolAndRes();
          let sessionBars = data;
          let initialCut = Math.max(1, Math.floor(data.length * 0.75));
          if (data.length >= 201) {
            const alignedTs = findRandomDaySixthBar(data, resSec, {
              minHistoryBars: 201,
              minFutureBars: 300,
            });
            const alignedIdx = alignedTs !== null ? data.findIndex((b) => b.time === alignedTs) : -1;
            const minStartBar = 201;
            const maxTarget = Math.max(minStartBar, data.length - 300);
            const randomStartBar =
              alignedIdx >= 200
                ? alignedIdx + 1
                : Math.floor(Math.random() * (maxTarget - minStartBar + 1)) + minStartBar;
            const sliceStart = randomStartBar - 201;
            sessionBars = data.slice(sliceStart);
            initialCut = 201;
          }
          setBars(sessionBars);
          replayStore.initialize(sessionBars, initialCut);
          const visible = replayStore.getVisibleBars();
          setChartBars(visible);
          chartParamsRef.current?.setData?.(visible, false);
          syncLoadSlice(cleanSymbol, targetRes, sessionBars[initialCut - 1]?.time, replayStore.getState().currentIndex, sessionBars.length);
          showImportToast(`已随机切换至 ${cleanSymbol} (${targetRes})`, 2500);
        }
      } catch (fallbackErr) {
        console.error('Failed to load fallback random bars:', fallbackErr);
      }
    } finally {
      setIsLoading(false);
    }
  }, [availableSymbols, resolution, showImportToast, symbolsInfo, syncLoadSlice]);
  handleRandomKLineRef.current = handleRandomKLine;

  const handleQuickTrade = useCallback(
    (side: 'buy' | 'sell') => {
      const activeContract = orderContractSymbolRef.current || symbolRef.current || 'BTC';
      const currentBar = replayStore.getCurrentBar() || (bars.length > 0 ? bars[bars.length - 1] : null);
      const marketPrice = currentBar ? currentBar.close : (currentPrice || 100);
      const targetPrice =
        hoveredChartPriceRef.current && hoveredChartPriceRef.current > 0
          ? hoveredChartPriceRef.current
          : marketPrice;

      const tickSize = getSymbolTickSize(activeContract);
      const validPrice = roundToSymbolTick(targetPrice, activeContract);
      const isBuy = side === 'buy';

      // Default risk distance: 1% of price (at least 25 ticks)
      const riskDist = Math.max(tickSize * 25, validPrice * 0.01);
      const sl = roundToSymbolTick(isBuy ? validPrice - riskDist : validPrice + riskDist, activeContract);
      const tp = roundToSymbolTick(isBuy ? validPrice + 2 * riskDist : validPrice - 2 * riskDist, activeContract);

      const orderType: 'stop' | 'limit' = isBuy
        ? validPrice > marketPrice
          ? 'stop'
          : 'limit'
        : validPrice < marketPrice
        ? 'stop'
        : 'limit';

      const currentRiskPct = tradingStore.getState().riskPercentage || 1;
      const balance = tradingStore.getState().accountBalance;
      const maxLoss = Math.max(0, balance) * (currentRiskPct / 100);
      const units = tradingStore.calculateRiskUnits(validPrice, sl, activeContract, currentRiskPct);

      tradingStore.placeOrder({
        symbol: activeContract,
        side,
        type: orderType,
        price: validPrice,
        stopLossPrice: sl,
        takeProfitPrice: tp,
        units,
        riskPercentage: currentRiskPct,
        maxLossAmount: maxLoss,
        currentMarketPrice: marketPrice,
        barTime: currentBar?.time,
        barsSnapshot: recentBarsSnapshot,
      });

      showImportToast(
        isBuy ? '快捷开多 (B): 2R 挂单已就绪' : '快捷开空 (S): 2R 挂单已就绪',
        2500
      );
    },
    [bars, currentPrice, recentBarsSnapshot, showImportToast]
  );
  handleQuickTradeRef.current = handleQuickTrade;

  const handleSkipSlice = useCallback(async () => {
    tradingStore.setState({ orders: [] });
    if (replayStore.getState().isPlaying) {
      replayStore.pause();
    }
    showImportToast('已跳过本题，随机新图加载中...', 3000);
    await handleRandomKLine();
  }, [handleRandomKLine, showImportToast]);
  handleSkipSliceRef.current = handleSkipSlice;

  const handleRetryTrade = useCallback(
    async (trade: ClosedTradeItem) => {
      if (isFastForwardingRef.current) {
        isFastForwardingRef.current = false;
        fastForwardRunIdRef.current += 1;
        setIsFastForwarding(false);
      }
      replayStore.pause();

      tradingStore.setState({ isDrawerOpen: false, orders: [] });

      const rawSymbol = trade.symbol || symbolRef.current || 'BTCUSDT';
      const cleanSymbol = rawSymbol.replace('1!', '').replace(/Z\d+$/i, '');
      const targetTf = trade.timeframe || resolutionRef.current || '5m';
      const entrySec = Math.floor(trade.openTime > 1e11 ? trade.openTime / 1000 : trade.openTime);

      if (cleanSymbol !== symbolRef.current || targetTf !== resolutionRef.current) {
        skipNextAutoLoadRef.current = true;
        setSymbol(cleanSymbol);
        setResolution(targetTf);
        symbolRef.current = cleanSymbol;
        resolutionRef.current = targetTf;
      }
      lastLoadedCursorTsRef.current = entrySec;

      setIsLoading(true);
      try {
        await replayStore.loadSlice(cleanSymbol, targetTf, entrySec);
        const visible = replayStore.getVisibleBars();
        const allLoadedBars = replayStore.getState().allBars;
        setBars(allLoadedBars);
        setChartBars(visible);
        chartParamsRef.current?.setData?.(visible, false);
        syncLoadSlice(
          cleanSymbol,
          targetTf,
          entrySec,
          replayStore.getState().currentIndex,
          allLoadedBars.length
        );
        showImportToast('已加载错题切片，重新做出决策吧！', 3500);
      } catch (err) {
        console.error('Failed to retry trade slice:', err);
        showImportToast('加载错题切片失败', 3000);
      } finally {
        setIsLoading(false);
      }
    },
    [showImportToast, syncLoadSlice]
  );

  if (appMode === 'live') {
    return (
      <LiveSessionDualChart
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onSwitchToReplayMode={handleSwitchToReplay}
      />
    );
  }

  return (
    <TradingViewLayout
      activeTool={activeTool}
      onSelectTool={setActiveTool}
      onClearDrawings={handleSmartDelete}
      onSmartDelete={handleSmartDelete}
      onDeleteSelected={() => drawingStore.deleteSelected()}
      selectedId={selectedDrawingId}
      selectedDrawingId={selectedDrawingId}
      canUndo={canUndo}
      onUndo={handleUndo}
      isTradingDrawerOpen={isDrawerOpen}
      onToggleTradingDrawer={toggleDrawer}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      onAddDrawing={handleAddDrawing}
      visibleBars={visibleBars}
      currentPrice={currentPrice}
      onRandomKLine={handleRandomKLine}
      onSkipSlice={handleSkipSlice}
      chartType={chartType}
      onToggleChartType={handleToggleChartType}
      autoJumpToExit={autoJumpToExit}
      onToggleAutoJumpToExit={handleToggleAutoJumpToExit}
      autoRandomAfterTrade={autoRandomAfterTrade}
      onToggleAutoRandomAfterTrade={handleToggleAutoRandomAfterTrade}
      symbolGapFilter={symbolGapFilter}
      onToggleSymbolGapFilter={handleToggleSymbolGapFilter}
      bottomDrawerSlot={
        <PaperTradingDrawer
          symbol={orderContractSymbol || symbol}
          currentPrice={currentPrice}
          currentBarTime={currentBar?.time}
          barsSnapshot={recentBarsSnapshot}
          theme={theme}
          allBars={authoritativeBars}
          visibleBars={visibleBars}
          drawings={drawings}
          timeframe={resolution}
          onRetryTrade={handleRetryTrade}
        />
      }
    >
      <div
        className={`relative w-full h-full flex-1 ${theme === 'dark' ? 'bg-[#000000]' : 'bg-white'} overflow-hidden`}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {importToast && (
          <div
            data-testid="import-replay-toast"
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#2962ff] text-white px-4 py-1.5 rounded-full shadow-lg text-xs font-semibold flex items-center gap-2 pointer-events-none"
          >
            {!/^\p{Emoji}/u.test(importToast) && <span>🎬</span>}
            <span>{importToast}</span>
          </div>
        )}

        {isLoading && bars.length === 0 && (
          <div className={`absolute inset-0 z-10 flex items-center justify-center ${theme === 'dark' ? 'bg-[#000000]/80 text-[#787b86]' : 'bg-white/80 text-[#787b86]'} text-sm`}>
            Loading {activeSymbol} {resolution}...
          </div>
        )}

        {/* Core Chart Canvas */}
        <ChartContainer
          bars={chartBars}
          symbol={activeSymbol}
          chartType={chartType}
          activeTool={isJumpMode ? 'crosshair' : activeTool}
          onChartReady={handleChartReady}
          onClick={handleChartClick}
          onChartContextMenu={setContextMenuPoint}
          onCrosshairPriceChange={(p) => {
            hoveredChartPriceRef.current = p;
          }}
          className={isJumpMode ? 'cursor-crosshair' : ''}
          theme={theme}
          autoFitOnDataChange={false}
        />

        {/* SVG Drawing Layer */}
        <DrawingOverlay
          drawings={drawings}
          activeTool={isJumpMode ? 'crosshair' : activeTool}
          onSelectTool={setActiveTool}
          bars={visibleBars}
          symbol={orderContractSymbol}
          timeframe={resolution}
          chartType={chartType}
          theme={theme}
          onShowToast={(msg, duration) => showImportToast(msg, duration ?? 4000)}
          onAddDrawing={handleAddDrawing}
          onUpdateDrawing={handleUpdateDrawing}
          onDeleteDrawing={handleDeleteDrawing}
          onSelectDrawing={(id) => drawingStore.selectDrawing(id)}
          selectedDrawingId={selectedDrawingId}
          timeToCoordinate={stableTimeToCoordinate}
          priceToCoordinate={stablePriceToCoordinate}
          coordinateToTime={stableCoordinateToTime}
          coordinateToPrice={stableCoordinateToPrice}
          chart={chartParams?.chart ?? chartParamsRef.current?.chart ?? null}
        />

        {/* On-Chart Active Order & Position Lines with Dragging & Quick Trading (z-20 above DrawingOverlay) */}
        <ChartTradingOverlay
          priceToCoordinate={stablePriceToCoordinate}
          coordinateToPrice={stableCoordinateToPrice}
          chart={chartParams?.chart ?? chartParamsRef.current?.chart ?? null}
          symbol={orderContractSymbol}
          currentPrice={currentPrice}
          currentBarTime={currentBar?.time}
          barsSnapshot={recentBarsSnapshot}
          visibleBars={visibleBars}
          timeframe={resolution}
          contextMenuPoint={contextMenuPoint}
          onClearContextMenu={handleClearContextMenu}
        />

        {/* Trade Classification Tag Modal (Triggered on Next Bar after trade close) */}
        <Suspense fallback={null}>
          <TradeClassificationModal theme={theme} autoRandomAfterTrade={autoRandomAfterTrade} />
        </Suspense>

        {/* Invisible 15% Right Touch / Click Areas for Previous / Next Bar (Upper 50% = Prev, Lower 50% = Next) */}
        <div
          data-testid="virtual-step-controls"
          className="absolute right-0 top-0 w-[15%] h-full z-20 pointer-events-none flex flex-col select-none"
        >
          {/* Upper 50%: Previous Bar (上一根) */}
          <button
            type="button"
            data-testid="virtual-step-backward"
            onClick={() => {
              if (suppressButtonClickRef.current) {
                suppressButtonClickRef.current = false;
                return;
              }
              handleStepBackward();
            }}
            onTouchStart={handleVirtualButtonTouchStart}
            onTouchMove={handleVirtualButtonTouchMove}
            onTouchEnd={handleVirtualButtonTouchEnd}
            onTouchCancel={handleVirtualButtonTouchCancel}
            onContextMenu={(e) => {
              e.preventDefault();
              const containerEl = document.querySelector('.tv-chart-viewport');
              if (containerEl) {
                const rect = containerEl.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const y = e.clientY - rect.top;
                const p = chartParamsRef.current?.coordinateToPrice(y) ?? null;
                if (p !== null && p > 0) {
                  setContextMenuPoint({ x, y, price: roundToSymbolTick(p, orderContractSymbol), timestamp: Date.now() });
                }
              }
            }}
            className={`w-full h-1/2 ${activeTool !== 'crosshair' ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer'} opacity-0 bg-transparent border-0 outline-none p-0 m-0`}
            title="上一根 (Previous Bar / ArrowLeft)"
            aria-label="Previous Bar"
          />
          {/* Lower 50%: Next Bar (下一根) */}
          <button
            type="button"
            data-testid="virtual-step-forward"
            onClick={() => {
              if (suppressButtonClickRef.current) {
                suppressButtonClickRef.current = false;
                return;
              }
              handleStepForward();
            }}
            onTouchStart={handleVirtualButtonTouchStart}
            onTouchMove={handleVirtualButtonTouchMove}
            onTouchEnd={handleVirtualButtonTouchEnd}
            onTouchCancel={handleVirtualButtonTouchCancel}
            onContextMenu={(e) => {
              e.preventDefault();
              const containerEl = document.querySelector('.tv-chart-viewport');
              if (containerEl) {
                const rect = containerEl.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const y = e.clientY - rect.top;
                const p = chartParamsRef.current?.coordinateToPrice(y) ?? null;
                if (p !== null && p > 0) {
                  setContextMenuPoint({ x, y, price: roundToSymbolTick(p, orderContractSymbol), timestamp: Date.now() });
                }
              }
            }}
            className={`w-full h-1/2 ${activeTool !== 'crosshair' ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer'} opacity-0 bg-transparent border-0 outline-none p-0 m-0`}
            title="下一根 (Next Bar / ArrowRight)"
            aria-label="Next Bar"
          />
        </div>
      </div>
    </TradingViewLayout>
  );
};

export default App;
