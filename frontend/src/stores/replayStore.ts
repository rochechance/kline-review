import { useSyncExternalStore } from 'react';
import { BarData, SymbolInfo, fetchKlines, fetchSymbols, klinesToBars } from '../services/api';

export type ReplaySpeed = 0.5 | 1 | 3 | 5 | 10;

export interface ReplayState {
  isReplayActive: boolean;
  isJumpMode: boolean;
  isPlaying: boolean;
  allBars: BarData[];
  replayQueue: BarData[];
  queueLength: number;
  cutIndex: number;
  currentIndex: number;
  speed: ReplaySpeed;
  isPrefetching: boolean;
  symbol: string;
  resolution: string;
}

export interface ReplayStore {
  getState: () => ReplayState;
  subscribe: (listener: () => void) => () => void;
  onStep: (listener: (bar: BarData) => void) => () => void;
  onReset: (listener: (bars: BarData[]) => void) => () => void;

  initialize: (bars: BarData[], cutIndex?: number) => void;
  startReplay: (bars?: BarData[]) => void;
  jumpToBar: (indexOrTime: number) => void;
  stepTo: (index: number) => void;
  stepForward: (force?: boolean) => BarData | null;
  stepBackward: () => BarData | null;
  setStepInterceptor: (interceptor: ((proceed: () => BarData | null) => boolean) | null) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  setSpeed: (speed: ReplaySpeed | number) => void;
  setJumpMode: (active: boolean) => void;
  toggleJumpMode: () => void;
  exitReplay: () => void;

  getVisibleBars: () => BarData[];
  getCurrentBar: () => BarData | null;
  getNextBar: () => BarData | null;
  getProgress: () => { current: number; total: number; percent: number };
  destroy: () => void;

  // Sliced streaming & hidden queue silent prefetch
  loadSlice: (symbol: string, tf: string, cursorTs?: number) => Promise<void>;
  changeTimeframe: (newTf: string) => Promise<void>;
  changeSymbol: (newSymbol: string, tf?: string) => Promise<void>;
  jumpToTime: (targetTs: number) => Promise<void>;
  getReplayQueue: () => BarData[];
  setReplayQueue: (bars: BarData[]) => void;
  appendReplayQueue: (bars: BarData[]) => void;
  triggerSilentPrefetch: () => void;
  advanceOneBarSilent: () => BarData | null;
  commitSilentSync: () => void;
  fetchMoreForward: (limit?: number, symbolOverride?: string, tfOverride?: string) => Promise<number>;
  setPrefetchHandler: (handler: ((lastTs: number) => Promise<BarData[]>) | null) => void;
  setSymbolRanges?: (symbols: SymbolInfo[]) => void;
}

export function createReplayStore(
  initialBars: BarData[] = [],
  initialCutIndex?: number
): ReplayStore {
  const initialCut = initialCutIndex !== undefined
    ? Math.min(Math.max(1, initialCutIndex), initialBars.length)
    : 0;

  let replayQueue: BarData[] = [];
  let isPrefetching = false;
  let reachedEndOfData = false;
  let activeSymbol = '';
  let activeResolution = '5m';
  let abortController: AbortController | null = null;
  let customPrefetchHandler: ((lastTs: number) => Promise<BarData[]>) | null = null;
  let activePrefetchPromise: Promise<void> | null = null;
  let requestVersion = 0;
  const symbolRanges = new Map<string, { min_ts: number; max_ts: number }>();

  const setSymbolRanges = (symbols: SymbolInfo[]) => {
    for (const s of symbols) {
      if (s.symbol && typeof s.min_ts === 'number' && typeof s.max_ts === 'number') {
        symbolRanges.set(s.symbol.toUpperCase(), { min_ts: s.min_ts, max_ts: s.max_ts });
      }
    }
  };

  const getTfSeconds = (tfStr: string): number => {
    switch (tfStr.trim().toLowerCase()) {
      case '1m': return 60;
      case '5m': return 300;
      case '15m': return 900;
      case '30m': return 1800;
      case '1h': case '60': case '60m': return 3600;
      case '4h': case '240': case '240m': return 14400;
      case '1d': case 'd': case 'day': return 86400;
      default: return 300;
    }
  };

  let state: ReplayState = {
    isReplayActive: initialCutIndex !== undefined,
    isJumpMode: false,
    isPlaying: false,
    allBars: [...initialBars],
    replayQueue: [],
    queueLength: 0,
    cutIndex: initialCut,
    currentIndex: initialBars.length > 0 && initialCutIndex !== undefined ? Math.max(0, initialCut - 1) : 0,
    speed: 1,
    isPrefetching: false,
    symbol: '',
    resolution: '5m',
  };

  let timerId: ReturnType<typeof setInterval> | null = null;
  const stateListeners = new Set<() => void>();
  const stepListeners = new Set<(bar: BarData) => void>();
  const resetListeners = new Set<(bars: BarData[]) => void>();

  const notifyStateListeners = () => {
    state = {
      ...state,
      replayQueue,
      queueLength: replayQueue.length,
      isPrefetching,
      symbol: activeSymbol,
      resolution: activeResolution,
    };

    stateListeners.forEach((listener) => {
      try {
        listener();
      } catch (err) {
        console.error('Error in replay state listener:', err);
      }
    });
  };

  const notifyStepListeners = (bar: BarData) => {
    stepListeners.forEach((listener) => {
      try {
        listener(bar);
      } catch (err) {
        console.error('Error in replay step listener:', err);
      }
    });
  };

  const notifyResetListeners = (bars: BarData[]) => {
    resetListeners.forEach((listener) => {
      try {
        listener(bars);
      } catch (err) {
        console.error('Error in replay reset listener:', err);
      }
    });
  };

  const stopTimer = () => {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  };

  const getVisibleBars = (): BarData[] => {
    if (!state.isReplayActive) {
      return state.allBars;
    }
    if (state.allBars.length === 0 || state.currentIndex < 0) return [];
    return state.allBars.slice(0, state.currentIndex + 1);
  };

  const getCurrentBar = (): BarData | null => {
    if (state.allBars.length === 0) return null;
    const idx = state.isReplayActive ? state.currentIndex : state.allBars.length - 1;
    return state.allBars[idx] || null;
  };

  const getNextBar = (): BarData | null => {
    if (!state.isReplayActive) return null;
    if (state.currentIndex + 1 < state.allBars.length) {
      return state.allBars[state.currentIndex + 1];
    }
    if (replayQueue.length > 0) {
      return replayQueue[0];
    }
    return null;
  };

  const getProgress = () => {
    const total = state.allBars.length + replayQueue.length;
    const current = total === 0 ? 0 : state.isReplayActive ? state.currentIndex + 1 : total;
    const percent = total > 0 ? Math.round((current / total) * 100) : 100;
    return { current, total, percent };
  };

  let stepInterceptor: ((proceed: () => BarData | null) => boolean) | null = null;

  const setStepInterceptor = (
    interceptor: ((proceed: () => BarData | null) => boolean) | null
  ): void => {
    stepInterceptor = interceptor;
  };

  const triggerSilentPrefetch = () => {
    if (isPrefetching || reachedEndOfData) return;
    if (replayQueue.length >= 150) return;

    let lastTs: number | null = null;
    if (replayQueue.length > 0) {
      lastTs = replayQueue[replayQueue.length - 1].time;
    } else if (state.allBars.length > 0) {
      lastTs = state.allBars[state.allBars.length - 1].time;
    } else {
      const cur = getCurrentBar();
      if (cur) lastTs = cur.time;
    }

    if (lastTs === null) return;

    const reqVer = requestVersion;
    const reqSymbol = activeSymbol;
    const reqTf = activeResolution;

    if (customPrefetchHandler) {
      isPrefetching = true;
      notifyStateListeners();
      const promise = customPrefetchHandler(lastTs)
        .then((newBars) => {
          if (reqVer !== requestVersion || activeSymbol !== reqSymbol || activeResolution !== reqTf) {
            return;
          }
          if (newBars && newBars.length > 0) {
            const existing = new Set([
              ...state.allBars.map((b) => b.time),
              ...replayQueue.map((b) => b.time),
            ]);
            const filtered = newBars.filter(
              (b) => !existing.has(b.time) && (lastTs === null || b.time > lastTs)
            );
            if (filtered.length > 0) {
              replayQueue.push(...filtered);
            } else {
              reachedEndOfData = true;
            }
          } else {
            reachedEndOfData = true;
          }
        })
        .catch((err) => {
          console.warn('Silent prefetch custom handler error:', err);
        })
        .finally(() => {
          if (activePrefetchPromise === promise) {
            activePrefetchPromise = null;
          }
          if (reqVer === requestVersion) {
            isPrefetching = false;
            notifyStateListeners();
          }
        });
      activePrefetchPromise = promise;
      return;
    }

    if (!activeSymbol || !activeResolution) return;

    isPrefetching = true;
    notifyStateListeners();
    const signal = abortController?.signal;

    const promise = fetchKlines(reqSymbol, reqTf, lastTs, 'after', 500, signal)
      .then((col) => {
        if (
          signal?.aborted ||
          reqVer !== requestVersion ||
          activeSymbol !== reqSymbol ||
          activeResolution !== reqTf
        ) {
          return;
        }
        const newBars = klinesToBars(col);
        if (newBars.length > 0) {
          const existing = new Set([
            ...state.allBars.map((b) => b.time),
            ...replayQueue.map((b) => b.time),
          ]);
          const filtered = newBars.filter(
            (b) => !existing.has(b.time) && (lastTs === null || b.time > lastTs)
          );
          if (filtered.length > 0) {
            replayQueue.push(...filtered);
          } else {
            reachedEndOfData = true;
          }
        } else {
          reachedEndOfData = true;
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          console.warn('Silent prefetch error:', err);
        }
      })
      .finally(() => {
        if (activePrefetchPromise === promise) {
          activePrefetchPromise = null;
        }
        if (reqVer === requestVersion) {
          isPrefetching = false;
          notifyStateListeners();
        }
      });
    activePrefetchPromise = promise;
  };

  const advanceOneBarSilent = (): BarData | null => {
    if (state.allBars.length > 0 && state.currentIndex < state.allBars.length - 1) {
      const nextIndex = state.currentIndex + 1;
      const nextBar = state.allBars[nextIndex];
      state = {
        ...state,
        currentIndex: nextIndex,
      };
      return nextBar;
    }

    if (replayQueue.length > 0) {
      const nextBar = replayQueue.shift()!;
      const newAllBars = [...state.allBars, nextBar];
      state = {
        ...state,
        allBars: newAllBars,
        currentIndex: newAllBars.length - 1,
      };
      return nextBar;
    }

    return null;
  };

  const commitSilentSync = (): void => {
    notifyStateListeners();
    const remainingFuture = (state.allBars.length - 1 - state.currentIndex) + replayQueue.length;
    if (remainingFuture < 150) {
      triggerSilentPrefetch();
    }
  };

  const fetchMoreForward = async (
    limit: number = 500,
    symbolOverride?: string,
    tfOverride?: string
  ): Promise<number> => {
    const reqVer = requestVersion;
    if (activePrefetchPromise) {
      try {
        await activePrefetchPromise;
      } catch {
        // Ignore in-flight prefetch failures
      }
      if (reqVer !== requestVersion) {
        return 0;
      }
      if (replayQueue.length > 0) {
        return replayQueue.length;
      }
    }

    if (reachedEndOfData) {
      return 0;
    }

    let lastTs: number | null = null;
    if (replayQueue.length > 0) {
      lastTs = replayQueue[replayQueue.length - 1].time;
    } else if (state.allBars.length > 0) {
      lastTs = state.allBars[state.allBars.length - 1].time;
    } else {
      const cur = getCurrentBar();
      if (cur) lastTs = cur.time;
    }
    if (lastTs === null) {
      return 0;
    }

    const reqSymbol = activeSymbol || symbolOverride || '';
    const reqTf = activeResolution || tfOverride || '5m';

    if (customPrefetchHandler) {
      isPrefetching = true;
      notifyStateListeners();
      try {
        const newBars = await customPrefetchHandler(lastTs);
        if (reqVer !== requestVersion) {
          return 0;
        }
        if (newBars && newBars.length > 0) {
          const existing = new Set([
            ...state.allBars.map((b) => b.time),
            ...replayQueue.map((b) => b.time),
          ]);
          const filtered = newBars.filter(
            (b) => !existing.has(b.time) && (lastTs === null || b.time > lastTs)
          );
          if (filtered.length > 0) {
            replayQueue.push(...filtered);
            return filtered.length;
          }
        }
        reachedEndOfData = true;
        return 0;
      } catch (err) {
        console.warn('Forward fetch custom handler error:', err);
        return 0;
      } finally {
        if (reqVer === requestVersion) {
          isPrefetching = false;
          notifyStateListeners();
        }
      }
    }

    if (!reqSymbol || !reqTf) {
      return 0;
    }

    if (!abortController) {
      abortController = new AbortController();
    }
    const signal = abortController.signal;

    isPrefetching = true;
    notifyStateListeners();
    try {
      const col = await fetchKlines(reqSymbol, reqTf, lastTs, 'after', limit, signal);
      if (signal.aborted || reqVer !== requestVersion) {
        return 0;
      }
      const newBars = klinesToBars(col);
      if (newBars.length > 0) {
        const existing = new Set([
          ...state.allBars.map((b) => b.time),
          ...replayQueue.map((b) => b.time),
        ]);
        const filtered = newBars.filter(
          (b) => !existing.has(b.time) && (lastTs === null || b.time > lastTs)
        );
        if (filtered.length > 0) {
          replayQueue.push(...filtered);
          return filtered.length;
        }
      }
      reachedEndOfData = true;
      return 0;
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.warn('Forward fetch error:', err);
      }
      return 0;
    } finally {
      if (reqVer === requestVersion) {
        isPrefetching = false;
        notifyStateListeners();
      }
    }
  };

  const stepForward = (force = false): BarData | null => {
    if (!force && stepInterceptor) {
      const intercepted = stepInterceptor(() => stepForward(true));
      if (intercepted) {
        if (state.isPlaying) {
          pause();
        }
        return null;
      }
    }

    // 1. If not at the end of state.allBars, step forward within allBars
    if (state.allBars.length > 0 && state.currentIndex < state.allBars.length - 1) {
      const nextIndex = state.currentIndex + 1;
      const nextBar = state.allBars[nextIndex];

      state = {
        ...state,
        currentIndex: nextIndex,
      };

      notifyStateListeners();
      notifyStepListeners(nextBar);

      if (state.currentIndex >= state.allBars.length - 1 && replayQueue.length === 0 && state.isPlaying) {
        pause();
      }

      const remainingFuture = (state.allBars.length - 1 - state.currentIndex) + replayQueue.length;
      if (remainingFuture < 150) {
        triggerSilentPrefetch();
      }

      return nextBar;
    }

    // 2. If at the end of state.allBars, pop from hidden replayQueue
    if (replayQueue.length > 0) {
      const nextBar = replayQueue.shift()!;
      const newAllBars = [...state.allBars, nextBar];
      state = {
        ...state,
        allBars: newAllBars,
        currentIndex: newAllBars.length - 1,
      };

      notifyStateListeners();
      notifyStepListeners(nextBar);

      if (replayQueue.length === 0 && state.isPlaying) {
        pause();
      }

      if (replayQueue.length < 150) {
        triggerSilentPrefetch();
      }

      return nextBar;
    }

    if (state.isPlaying) {
      pause();
    }
    return null;
  };

  const stepBackward = (): BarData | null => {
    if (state.allBars.length === 0 || state.currentIndex <= 0) return null;

    if (state.isPlaying) {
      pause();
    }

    const prevIndex = state.currentIndex - 1;
    state = {
      ...state,
      currentIndex: prevIndex,
    };

    notifyStateListeners();
    notifyResetListeners(getVisibleBars());

    return state.allBars[prevIndex];
  };

  const stepTo = (targetIndex: number) => {
    if (state.allBars.length === 0 || targetIndex < 0) return;

    if (state.isPlaying) {
      pause();
    }

    // Pull from hidden replayQueue without mutating state.allBars in place
    const pulledBars: BarData[] = [];
    while (state.allBars.length + pulledBars.length <= targetIndex && replayQueue.length > 0) {
      pulledBars.push(replayQueue.shift()!);
    }
    const nextAllBars = pulledBars.length > 0 ? [...state.allBars, ...pulledBars] : state.allBars;

    const prevIndex = state.currentIndex;
    const clampedIndex = Math.max(0, Math.min(targetIndex, nextAllBars.length - 1));
    if (clampedIndex === prevIndex && pulledBars.length === 0) return;

    state = {
      ...state,
      allBars: nextAllBars,
      isReplayActive: true,
      currentIndex: clampedIndex,
      cutIndex: clampedIndex + 1,
    };

    notifyStateListeners();
    notifyResetListeners(getVisibleBars());
    if (clampedIndex > prevIndex) {
      const curBar = state.allBars[clampedIndex];
      if (curBar) {
        notifyStepListeners(curBar);
      }
    }

    const remainingFuture = (state.allBars.length - 1 - state.currentIndex) + replayQueue.length;
    if (remainingFuture < 150) {
      triggerSilentPrefetch();
    }
  };

  const startTimer = () => {
    stopTimer();
    const intervalMs = Math.max(20, Math.round(1000 / state.speed));
    timerId = setInterval(() => {
      const bar = stepForward();
      if (!bar) {
        pause();
      }
    }, intervalMs);
  };

  const play = () => {
    if (!state.isReplayActive || state.isPlaying) return;
    if (state.currentIndex >= state.allBars.length - 1 && replayQueue.length === 0) return;

    state = {
      ...state,
      isPlaying: true,
      isJumpMode: false,
    };
    notifyStateListeners();
    startTimer();
  };

  const pause = () => {
    if (!state.isPlaying && timerId === null) return;
    stopTimer();
    state = {
      ...state,
      isPlaying: false,
    };
    notifyStateListeners();
  };

  const togglePlay = () => {
    if (state.isPlaying) {
      pause();
    } else {
      play();
    }
  };

  const setSpeed = (speed: ReplaySpeed | number) => {
    const numericSpeed = Number(speed);
    const validSpeed = (Number.isFinite(numericSpeed) && numericSpeed > 0 ? numericSpeed : 1) as ReplaySpeed;
    state = {
      ...state,
      speed: validSpeed,
    };
    notifyStateListeners();
    if (state.isPlaying) {
      startTimer();
    }
  };

  const setJumpMode = (active: boolean) => {
    if (active && state.isPlaying) {
      pause();
    }
    state = {
      ...state,
      isJumpMode: active,
    };
    notifyStateListeners();
  };

  const toggleJumpMode = () => {
    setJumpMode(!state.isJumpMode);
  };

  const initialize = (bars: BarData[], cutIndex?: number) => {
    stopTimer();
    requestVersion++;
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    // Preserve activeSymbol/activeResolution so exiting and re-entering replay keeps prefetch/TF switching working
    replayQueue = [];
    isPrefetching = false;
    activePrefetchPromise = null;
    reachedEndOfData = false;
    const safeBars = bars ? [...bars] : [];
    const resolvedCut = cutIndex !== undefined
      ? Math.min(Math.max(1, cutIndex), safeBars.length)
      : Math.min(201, safeBars.length);

    state = {
      ...state,
      isReplayActive: true,
      isPlaying: false,
      isJumpMode: false,
      allBars: safeBars,
      cutIndex: resolvedCut,
      currentIndex: safeBars.length > 0 ? resolvedCut - 1 : 0,
    };

    notifyStateListeners();
    notifyResetListeners(getVisibleBars());
  };

  const startReplay = (bars?: BarData[]) => {
    const targetBars = bars && bars.length > 0 ? bars : state.allBars;
    const cut = Math.min(201, targetBars.length);
    initialize(targetBars, cut);
    setJumpMode(true);
  };

  const jumpToBar = (indexOrTime: number) => {
    if (state.allBars.length === 0) return;

    stopTimer();

    // Check if indexOrTime matches a bar timestamp
    let targetIdx = -1;
    const timeIdx = state.allBars.findIndex((b) => b.time === indexOrTime);
    if (timeIdx !== -1) {
      targetIdx = timeIdx;
    } else if (indexOrTime >= 0 && indexOrTime < state.allBars.length && Number.isInteger(indexOrTime)) {
      targetIdx = indexOrTime;
    } else {
      // Find closest bar timestamp
      let minDiff = Infinity;
      targetIdx = 0;
      for (let i = 0; i < state.allBars.length; i++) {
        const diff = Math.abs(state.allBars[i].time - indexOrTime);
        if (diff < minDiff) {
          minDiff = diff;
          targetIdx = i;
        }
      }
    }

    const cut = Math.min(Math.max(1, targetIdx + 1), state.allBars.length);
    state = {
      ...state,
      isReplayActive: true,
      isJumpMode: false,
      isPlaying: false,
      cutIndex: cut,
      currentIndex: Math.max(0, cut - 1),
    };

    notifyStateListeners();
    notifyResetListeners(getVisibleBars());
  };

  const exitReplay = () => {
    stopTimer();
    state = {
      ...state,
      isReplayActive: false,
      isPlaying: false,
      isJumpMode: false,
      currentIndex: state.allBars.length > 0 ? state.allBars.length - 1 : 0,
    };
    notifyStateListeners();
    notifyResetListeners(state.allBars);
  };

  const loadSlice = async (
    symbol: string,
    tf: string = '5m',
    cursorTs?: number
  ): Promise<void> => {
    const reqVer = ++requestVersion;
    if (abortController) {
      abortController.abort();
    }
    abortController = new AbortController();
    const signal = abortController.signal;

    replayQueue = [];
    isPrefetching = false;
    activePrefetchPromise = null;
    reachedEndOfData = false;

    // If cursorTs is not specified (fresh session / symbol change), pick a random historical anchor
    // using real symbol bounds from /api/symbols (with safe fallback if unavailable).
    let resolvedCursorTs = cursorTs;
    if (!resolvedCursorTs) {
      const resSec = getTfSeconds(tf);
      let range = symbolRanges.get(symbol.toUpperCase());
      if (!range) {
        try {
          const syms = await fetchSymbols();
          setSymbolRanges(syms);
          range = symbolRanges.get(symbol.toUpperCase());
        } catch {
          // Fallback to default bounds below
        }
      }
      if (signal.aborted || reqVer !== requestVersion) return;

      const minTs = range?.min_ts ?? 1577836800;
      const maxTs = range?.max_ts ?? 1794441300;
      const earliest = Math.min(maxTs, minTs + 250 * resSec);
      const latest = Math.max(earliest, maxTs - 600 * resSec);
      const span = Math.max(1, latest - earliest);
      const raw = Math.floor(Math.random() * span) + earliest;
      resolvedCursorTs = raw - (raw % resSec) + resSec - 1;
    }

    try {
      // 201 bars for historical context (left 200 bars + current 201st bar)
      // 500 future bars ready to play immediately
      const [beforeCol, afterCol] = await Promise.all([
        fetchKlines(symbol, tf, resolvedCursorTs, 'before', 201, signal),
        fetchKlines(symbol, tf, resolvedCursorTs, 'after', 500, signal),
      ]);

      if (signal.aborted || reqVer !== requestVersion) {
        return;
      }

      activeSymbol = symbol;
      activeResolution = tf;

      let beforeBars = klinesToBars(beforeCol);
      let afterBars = klinesToBars(afterCol);

      // If beforeBars is empty (e.g. cursor landed before min_ts or on a market holiday/gap),
      // recover automatically so that loadSlice NEVER leaves allBars empty or blank.
      if (beforeBars.length === 0) {
        if (afterBars.length > 0) {
          const sliceCount = Math.min(201, afterBars.length);
          beforeBars = afterBars.slice(0, sliceCount);
          afterBars = afterBars.slice(sliceCount);
        } else {
          // Both are empty: attempt fallback to latest available bars
          try {
            const fallbackCol = await fetchKlines(symbol, tf, undefined, 'before', 201, signal);
            if (!signal.aborted && reqVer === requestVersion) {
              beforeBars = klinesToBars(fallbackCol);
            }
          } catch (fbErr) {
            console.warn('[replayStore] Fallback fetch failed:', fbErr);
          }
        }
      }

      if (beforeBars.length === 0) {
        throw new Error(`[replayStore] No bars available for ${symbol} ${tf}`);
      }

      stopTimer();
      // Deduplicate boundary bar (e.g. bucket-aligned cursorTs overlapping before/after) so lightweight-charts never throws
      const lastBeforeTime = beforeBars.length > 0 ? beforeBars[beforeBars.length - 1].time : -Infinity;
      const dedupedAfterBars = afterBars.filter((b) => b.time > lastBeforeTime);
      const combinedBars = [...beforeBars, ...dedupedAfterBars];
      state = {
        ...state,
        isReplayActive: true,
        isPlaying: false,
        isJumpMode: false,
        allBars: combinedBars,
        cutIndex: beforeBars.length,
        currentIndex: beforeBars.length - 1,
        symbol,
        resolution: tf,
      };
      replayQueue = [];

      notifyStateListeners();
      notifyResetListeners(getVisibleBars());
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal.aborted || reqVer !== requestVersion) return;
      throw err;
    }
  };

  const changeTimeframe = async (newTf: string): Promise<void> => {
    if (!activeSymbol) return;
    const curBar = getCurrentBar();
    let targetTs = curBar ? curBar.time : undefined;
    if (targetTs !== undefined) {
      const prevSec = getTfSeconds(activeResolution);
      const nextSec = getTfSeconds(newTf);
      if (nextSec > prevSec) {
        const bucketStart = targetTs - (targetTs % nextSec);
        const isBucketComplete = targetTs + prevSec >= bucketStart + nextSec;
        if (isBucketComplete) {
          targetTs = bucketStart + nextSec - 1;
        } else {
          // Only show completed higher-TF bars; `after` will start cleanly at `bucketStart`
          targetTs = bucketStart - 1;
        }
      } else if (nextSec < prevSec) {
        targetTs = targetTs + prevSec - 1;
      }
    }
    await loadSlice(activeSymbol, newTf, targetTs);
  };

  const changeSymbol = async (newSymbol: string, tf?: string): Promise<void> => {
    const targetTf = tf || activeResolution || '5m';
    await loadSlice(newSymbol, targetTf, undefined);
  };

  const jumpToTime = async (targetTs: number): Promise<void> => {
    if (activeSymbol && activeResolution) {
      await loadSlice(activeSymbol, activeResolution, targetTs);
    } else {
      jumpToBar(targetTs);
    }
  };

  const getReplayQueue = (): BarData[] => {
    return [...replayQueue];
  };

  const setReplayQueue = (bars: BarData[]): void => {
    replayQueue = [...bars];
    notifyStateListeners();
  };

  const appendReplayQueue = (bars: BarData[]): void => {
    replayQueue.push(...bars);
    notifyStateListeners();
  };

  const setPrefetchHandler = (handler: ((lastTs: number) => Promise<BarData[]>) | null): void => {
    customPrefetchHandler = handler;
  };

  const destroy = () => {
    stopTimer();
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    replayQueue = [];
    activePrefetchPromise = null;
    stateListeners.clear();
    stepListeners.clear();
    resetListeners.clear();
  };

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    onStep: (listener: (bar: BarData) => void) => {
      stepListeners.add(listener);
      return () => {
        stepListeners.delete(listener);
      };
    },
    onReset: (listener: (bars: BarData[]) => void) => {
      resetListeners.add(listener);
      return () => {
        resetListeners.delete(listener);
      };
    },
    initialize,
    startReplay,
    jumpToBar,
    stepTo,
    stepForward,
    setStepInterceptor,
    stepBackward,
    play,
    pause,
    togglePlay,
    setSpeed,
    setJumpMode,
    toggleJumpMode,
    exitReplay,
    getVisibleBars,
    getCurrentBar,
    getNextBar,
    getProgress,
    destroy,

    loadSlice,
    changeTimeframe,
    changeSymbol,
    jumpToTime,
    getReplayQueue,
    setReplayQueue,
    appendReplayQueue,
    triggerSilentPrefetch,
    advanceOneBarSilent,
    commitSilentSync,
    fetchMoreForward,
    setPrefetchHandler,
    setSymbolRanges,
  };
}

export const replayStore = createReplayStore();

export function useReplayStore<T = ReplayState>(
  selector: (state: ReplayState) => T = (s) => s as unknown as T,
  store: ReplayStore = replayStore
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState())
  );
}
