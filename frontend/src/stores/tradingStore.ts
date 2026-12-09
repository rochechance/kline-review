import { useRef, useSyncExternalStore } from 'react';
import {
  BarData,
  TradeRecordPayload,
  fetchTrades,
  fetchKlines,
  klinesToBars,
  persistTrade,
  updateTradeNotesApi,
  deleteTradeApi,
  clearAllTrades,
  incrementTradeExportCount as apiIncrementTradeExportCount,
  isStaticMode,
} from '../services/api';
import { generateTradeReviewSvg } from '../utils/tradeReviewSvgGenerator';
import {
  convertQuotePnlToUsd,
  getQuoteToUsdRate,
  getSymbolMultiplier,
  getSymbolTickSize,
  roundToSymbolTick,
  symbolsMatch,
  clampOrderEntryPrice,
} from '../utils/symbolUtils';
import { replayStore } from './replayStore';
import {
  calculateRiskDetails as calculateRiskDetailsEngine,
  POSITION_SIZE_OPTIONS,
  normalizeRiskPercentage,
  findPositionSizeOption,
  type RiskPercentage,
  type RiskCalculationDetails,
} from '../services/riskEngine';
import { matchOrdersAndPositions } from '../services/orderMatching';
import {
  calculateMetrics,
  calculateMaeMfe,
  DEFAULT_INITIAL_BALANCE,
  toMsTimestamp,
  formatOrderNo,
  formatTradeNo,
  parseTradeNoSeq,
  getTradeDisplayNo,
  compareTradeIdDesc,
  reconcileTradeHistoryWithNumbers,
  calculateSetAndForgetR,
  isTradeIntervened,
  type SetAndForgetResult,
  type TradeMetricsSummary,
} from '../utils/tradeMetrics';

export type { RiskPercentage, RiskCalculationDetails, SetAndForgetResult };
export {
  calculateMetrics,
  calculateMaeMfe,
  calculateSetAndForgetR,
  formatOrderNo,
  formatTradeNo,
  parseTradeNoSeq,
  getTradeDisplayNo,
  compareTradeIdDesc,
  reconcileTradeHistoryWithNumbers,
  type TradeMetricsSummary,
};

export type TradeEventAction =
  | 'ENTRY_MARKET'
  | 'ENTRY_LIMIT'
  | 'ENTRY_STOP'
  | 'ADD_ON'
  | 'UPDATE_TP'
  | 'UPDATE_SL'
  | 'UPDATE_TPSL'
  | 'EXIT_TP'
  | 'EXIT_SL'
  | 'EXIT_MANUAL'
  | 'EXIT_REVERSE';

export interface TradeEvent {
  timestamp: number;
  action: TradeEventAction;
  price?: number;
  oldPrice?: number;
  newPrice?: number;
  units?: number;
  riskPercentage?: number;
  note?: string;
}

export interface OrderItem {
  id: string;
  orderNo?: string;
  tradeNo?: string;
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit' | 'stop';
  price: number;
  units: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
  createdAt: number;
  status: 'pending' | 'filled' | 'cancelled';
  riskPercentage?: RiskPercentage;
  maxLossAmount?: number;
  currentMarketPrice?: number;
  targetRR?: number;
}

export interface PositionItem {
  id: string;
  tradeNo?: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  intendedEntryPrice?: number;
  entrySlippageUsd?: number;
  units: number;
  currentPrice: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
  initialTakeProfitPrice?: number;
  initialStopLossPrice?: number;
  unrealizedPnL: number;
  unrealizedPnLPercent: number;
  openTime: number;
  barsSnapshot?: BarData[];
  events: TradeEvent[];
  riskPercentage?: RiskPercentage;
  maxLossAmount?: number;
  startBarNumber?: number;
  barsBeforeEntry?: number;
  maxFavorableR?: number;
  maxAdverseR?: number;
}

export interface ClosedTradeItem {
  id: string;
  tradeNo?: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  units: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
  initialTakeProfitPrice?: number;
  initialStopLossPrice?: number;
  setAndForgetR?: number;
  interventionDeltaR?: number;
  createdAt?: number;
  pnl: number;
  pnlPercent: number;
  commission?: number;
  slippage?: number;
  openTime: number;
  closeTime: number;
  timeframe?: string;
  startBarNumber?: number;
  exitBarNumber?: number;
  barsBeforeEntry?: number;
  barsSnapshot?: BarData[];
  events?: TradeEvent[];
  pattern?: string;
  notesContext?: string;
  notesExecution?: string;
  notesReview?: string;
  tradeType?: string;
  tags?: string[];
  riskPercentage?: RiskPercentage;
  maxLossAmount?: number;
  riskAmount?: number;
  netR?: number;
  maeR?: number;
  mfeR?: number;
  isStarred?: boolean;
  isEarlyExit?: boolean;
  earlyExitCategory?: '避险少亏' | '恐惧卖飞' | '其他' | string;
  hypotheticalNetR?: number;
  interventionNetR?: number;
  tradeSeq?: number;
  batchId?: string;
  executionMode?: 'manual' | 'jump_to_exit';
  svgExportCount?: number;
  pendingSync?: boolean;
}

export interface TradingState {
  orders: OrderItem[];
  positions: PositionItem[];
  tradeHistory: ClosedTradeItem[];
  accountBalance: number;
  initialBalance: number;
  realizedPnL: number;
  commissionPerUnit: number;
  slippageTicks: number;
  isDrawerOpen: boolean;
  riskPercentage: RiskPercentage;
  unclassifiedTradeIds: string[];
  selectedTradeForTag: ClosedTradeItem | null;
  isTagModalOpen: boolean;
  tradeCounter: number;
  barsSinceLastTrade: number;
}

const STORAGE_KEY = 'tv_kline_replay_trading_state_v2';
const TRADE_COUNTER_STORAGE_KEY = 'tv_kline_replay_trade_counter';
export const DEFAULT_BALANCE = DEFAULT_INITIAL_BALANCE;

export function savePersistedCounter(counter: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(TRADE_COUNTER_STORAGE_KEY, String(counter));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function loadPersistedCounter(): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 0;
    const raw = window.localStorage.getItem(TRADE_COUNTER_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function createDefaultState(): TradingState {
  return {
    orders: [],
    positions: [],
    tradeHistory: [],
    accountBalance: DEFAULT_INITIAL_BALANCE,
    initialBalance: DEFAULT_INITIAL_BALANCE,
    realizedPnL: 0.0,
    commissionPerUnit: 0.0,
    slippageTicks: 0,
    isDrawerOpen: false,
    riskPercentage: 1,
    unclassifiedTradeIds: [],
    selectedTradeForTag: null,
    isTagModalOpen: false,
    tradeCounter: 0,
    barsSinceLastTrade: 0,
  };
}

function loadPersistedState(): Partial<TradingState> | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const positions: PositionItem[] = Array.isArray(parsed.positions)
      ? parsed.positions.map((p: PositionItem) => ({
          ...p,
          events: Array.isArray(p.events) ? p.events : [],
        }))
      : [];

    const tradeHistory: ClosedTradeItem[] = Array.isArray(parsed.tradeHistory)
      ? parsed.tradeHistory.map((t: ClosedTradeItem) => ({
          ...t,
          events: Array.isArray(t.events) ? t.events : [],
        })).sort(compareTradeIdDesc)
      : [];

    const persistedCounter = loadPersistedCounter();
    const storedCounter =
      typeof parsed.tradeCounter === 'number' && Number.isFinite(parsed.tradeCounter) && parsed.tradeCounter >= 0
        ? parsed.tradeCounter
        : 0;
    const tradeCounter = Math.max(persistedCounter, storedCounter);

    const riskPercentage: RiskPercentage =
      normalizeRiskPercentage(parsed.riskPercentage) ?? 1;

    const initialBalance =
      typeof parsed.initialBalance === 'number' &&
      Number.isFinite(parsed.initialBalance) &&
      parsed.initialBalance > 0
        ? parsed.initialBalance
        : (typeof parsed.accountBalance === 'number' && Number.isFinite(parsed.accountBalance) && parsed.accountBalance > 0
            ? parsed.accountBalance
            : DEFAULT_INITIAL_BALANCE);

    const accountBalance =
      typeof parsed.accountBalance === 'number' &&
      Number.isFinite(parsed.accountBalance)
        ? parsed.accountBalance
        : initialBalance;

    return {
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      positions,
      tradeHistory,
      tradeCounter,
      accountBalance,
      initialBalance,
      realizedPnL:
        typeof parsed.realizedPnL === 'number' && Number.isFinite(parsed.realizedPnL)
          ? parsed.realizedPnL
          : 0.0,
      commissionPerUnit:
        typeof parsed.commissionPerUnit === 'number' && parsed.commissionPerUnit >= 0
          ? parsed.commissionPerUnit
          : 0.0,
      slippageTicks:
        typeof parsed.slippageTicks === 'number' && parsed.slippageTicks >= 0
          ? parsed.slippageTicks
          : 0,
      riskPercentage,
      barsSinceLastTrade:
        typeof parsed.barsSinceLastTrade === 'number' && Number.isFinite(parsed.barsSinceLastTrade)
          ? parsed.barsSinceLastTrade
          : 0,
    };
  } catch {
    return null;
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingStateToPersist: TradingState | null = null;

export function savePersistedStateDirect(state: TradingState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    // Keep snapshots on the most recent 30 trades to avoid localStorage quota issues while preserving all trade records
    const compactHistory = state.tradeHistory.map((t, idx) =>
      idx < 30 ? t : { ...t, barsSnapshot: undefined }
    );
    const buildPayload = (history: ClosedTradeItem[]) => ({
      orders: state.orders,
      positions: state.positions,
      tradeHistory: history,
      accountBalance: state.accountBalance,
      initialBalance: state.initialBalance,
      realizedPnL: state.realizedPnL,
      commissionPerUnit: state.commissionPerUnit,
      slippageTicks: state.slippageTicks,
      riskPercentage: state.riskPercentage,
      tradeCounter: state.tradeCounter,
    });
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(buildPayload(compactHistory)));
    } catch {
      // Fallback under strict storage quota: strip snapshots completely before truncating
      const ultraSlim = state.tradeHistory.map((t) => ({ ...t, barsSnapshot: undefined }));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(buildPayload(ultraSlim)));
    }
    savePersistedCounter(state.tradeCounter);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function savePersistedState(state: TradingState, immediate = false): void {
  if (immediate) {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    pendingStateToPersist = null;
    savePersistedStateDirect(state);
    return;
  }

  pendingStateToPersist = state;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (pendingStateToPersist) {
      savePersistedStateDirect(pendingStateToPersist);
      pendingStateToPersist = null;
    }
  }, 300);
}

export function flushPersistedState(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (pendingStateToPersist) {
    savePersistedStateDirect(pendingStateToPersist);
    pendingStateToPersist = null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPersistedState);
}

function toTradePayload(trade: ClosedTradeItem): TradeRecordPayload {
  const tradeNo = trade.tradeNo || getTradeDisplayNo(trade);
  return {
    id: trade.id,
    trade_no: tradeNo,
    symbol: trade.symbol,
    side: trade.side,
    entry_price: trade.entryPrice,
    exit_price: trade.exitPrice,
    units: trade.units,
    take_profit_price: trade.takeProfitPrice,
    stop_loss_price: trade.stopLossPrice,
    initial_take_profit_price: trade.initialTakeProfitPrice ?? trade.takeProfitPrice,
    initial_stop_loss_price: trade.initialStopLossPrice ?? trade.stopLossPrice,
    set_and_forget_r: trade.setAndForgetR,
    intervention_delta_r: trade.interventionDeltaR,
    pnl: trade.pnl,
    pnl_percent: trade.pnlPercent,
    commission: trade.commission ?? 0,
    slippage: trade.slippage ?? 0,
    open_time: trade.openTime,
    close_time: trade.closeTime,
    pattern: trade.pattern,
    tags: trade.tags ?? [],
    notes_context: trade.notesContext,
    notes_execution: trade.notesExecution,
    notes_review: trade.notesReview,
    timeframe: trade.timeframe,
    start_bar_number: trade.startBarNumber,
    exit_bar_number: trade.exitBarNumber,
    bars_before_entry: trade.barsBeforeEntry,
    trade_type: trade.tradeType || '模拟交易',
    risk_percentage: trade.riskPercentage,
    risk_amount: trade.riskAmount,
    net_r: trade.netR,
    mae_r: trade.maeR,
    mfe_r: trade.mfeR,
    is_starred: trade.isStarred ?? false,
    is_early_exit: trade.isEarlyExit,
    early_exit_category: trade.earlyExitCategory,
    hypothetical_net_r: trade.hypotheticalNetR,
    intervention_net_r: trade.interventionNetR,
    trade_seq: trade.tradeSeq ?? (parseTradeNoSeq(tradeNo) ?? undefined),
    batch_id: trade.batchId,
    execution_mode: trade.executionMode || 'manual',
    svg_export_count: trade.svgExportCount ?? 0,
    created_at:
      typeof trade.createdAt === 'number' && Number.isFinite(trade.createdAt)
        ? new Date(trade.createdAt).toISOString()
        : undefined,
    events: (trade.events ?? []).map((ev) => ({
      timestamp: ev.timestamp,
      action: ev.action,
      price: ev.price,
      old_price: ev.oldPrice,
      new_price: ev.newPrice,
      units: ev.units,
      note: ev.note,
    })),
    bars_snapshot: trade.barsSnapshot ?? [],
  };
}

function fromTradePayload(item: TradeRecordPayload): ClosedTradeItem {
  const tradeNo = item.trade_no || (item.id && /^A\d{6}$/.test(item.id) ? item.id : undefined);
  const parsedCreatedAt = item.created_at ? Date.parse(item.created_at) : NaN;
  const createdAt = Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : undefined;
  const riskPctRaw = (item as { risk_percentage?: number }).risk_percentage;
  const riskPercentage: RiskPercentage | undefined =
    normalizeRiskPercentage(riskPctRaw);
  return {
    id: item.id,
    tradeNo,
    symbol: item.symbol,
    side: item.side,
    entryPrice: item.entry_price,
    exitPrice: item.exit_price,
    units: item.units,
    takeProfitPrice: item.take_profit_price,
    stopLossPrice: item.stop_loss_price,
    initialTakeProfitPrice: item.initial_take_profit_price ?? item.take_profit_price,
    initialStopLossPrice: item.initial_stop_loss_price ?? item.stop_loss_price,
    setAndForgetR: item.set_and_forget_r,
    interventionDeltaR: item.intervention_delta_r,
    createdAt,
    pnl: item.pnl,
    pnlPercent: item.pnl_percent,
    commission: item.commission ?? 0,
    slippage: item.slippage ?? 0,
    openTime: item.open_time,
    closeTime: item.close_time,
    pattern: item.pattern,
    tags: item.tags ?? [],
    notesContext: item.notes_context,
    notesExecution: item.notes_execution,
    notesReview: item.notes_review,
    timeframe: item.timeframe,
    startBarNumber: item.start_bar_number,
    exitBarNumber: item.exit_bar_number,
    barsBeforeEntry:
      typeof (item as any).bars_before_entry === 'number'
        ? (item as any).bars_before_entry
        : typeof (item as any).barsBeforeEntry === 'number'
        ? (item as any).barsBeforeEntry
        : undefined,
    tradeType: item.trade_type || '模拟交易',
    riskPercentage,
    riskAmount: item.risk_amount,
    netR: item.net_r,
    maeR: item.mae_r,
    mfeR: item.mfe_r,
    isStarred: Boolean(item.is_starred),
    isEarlyExit: item.is_early_exit,
    earlyExitCategory: item.early_exit_category,
    hypotheticalNetR: item.hypothetical_net_r,
    interventionNetR: item.intervention_net_r,
    tradeSeq: item.trade_seq ?? (parseTradeNoSeq(tradeNo) ?? undefined),
    batchId: item.batch_id,
    executionMode: (item.execution_mode === 'jump_to_exit' ? 'jump_to_exit' : 'manual'),
    svgExportCount: item.svg_export_count ?? 0,
    events: (item.events ?? []).map((ev) => ({
      timestamp: ev.timestamp,
      action: ev.action as TradeEventAction,
      price: ev.price,
      oldPrice: ev.old_price,
      newPrice: ev.new_price,
      units: ev.units,
      note: ev.note,
    })),
    barsSnapshot: item.bars_snapshot ?? [],
  };
}

export interface PriceTickOutcome {
  filledOrderCount: number;
  survivingEnteredCount: number;
  newClosedTrades: ClosedTradeItem[];
}

class TradingStore {
  private state: TradingState;
  private listeners: Set<() => void> = new Set();
  private tradeClosedListeners: Set<(trades: ClosedTradeItem[]) => void> = new Set();
  private idCounter = 0;
  private currentTradeCounter = 0;
  private currentOrderCounter = 0;
  private pendingStepForwardProceed: (() => void) | null = null;
  private pendingSyncTradeIds: Set<string> = new Set();
  private resolvingSetAndForgetIds: Set<string> = new Set();
  private unresolvableSetAndForgetIds: Set<string> = new Set();
  private hydrateInFlight: Promise<void> | null = null;
  private hydratePendingRerun = false;

  constructor() {
    const base = createDefaultState();
    const restored = loadPersistedState();
    const persistedCounter = loadPersistedCounter();

    let initialTrades = restored?.tradeHistory ?? base.tradeHistory;
    let counter = Math.max(persistedCounter, restored?.tradeCounter ?? 0);

    const reconciled = reconcileTradeHistoryWithNumbers(initialTrades, counter);
    initialTrades = reconciled.trades;
    counter = reconciled.maxCounter;

    this.currentTradeCounter = counter;
    savePersistedCounter(counter);

    this.state = {
      ...(restored ? { ...base, ...restored } : base),
      tradeHistory: initialTrades,
      tradeCounter: counter,
    };
  }

  nextTradeNo = (): string => {
    this.currentTradeCounter += 1;
    savePersistedCounter(this.currentTradeCounter);
    return formatTradeNo(this.currentTradeCounter);
  };

  nextOrderNo = (): string => {
    this.currentOrderCounter += 1;
    return formatOrderNo(this.currentOrderCounter);
  };

  private nextId(prefix: string): string {
    this.idCounter += 1;
    const suffix =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
        : Math.random().toString(36).slice(2, 10);
    return `${prefix}_${Date.now()}_${this.idCounter}_${suffix}`;
  }

  getState = (): TradingState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  onTradeClosed = (listener: (trades: ClosedTradeItem[]) => void): (() => void) => {
    this.tradeClosedListeners.add(listener);
    return () => {
      this.tradeClosedListeners.delete(listener);
    };
  };

  private notifyTradeClosed(trades: ClosedTradeItem[]) {
    if (trades.length === 0) return;
    this.tradeClosedListeners.forEach((listener) => {
      try {
        listener(trades);
      } catch (err) {
        console.error('Error in tradeClosed listener:', err);
      }
    });
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  setState = (
    updater: Partial<TradingState> | ((prev: TradingState) => Partial<TradingState>),
    persist = true,
    immediatePersist = false
  ): void => {
    const patch = typeof updater === 'function' ? updater(this.state) : updater;
    this.state = {
      ...this.state,
      ...patch,
    };
    if (persist) {
      savePersistedState(this.state, immediatePersist);
    }
    this.notify();
  };

  private syncTradeToBackend(trade: ClosedTradeItem): void {
    this.pendingSyncTradeIds.add(trade.id);
    const payload = toTradePayload(trade);
    try {
      const svg = generateTradeReviewSvg({
        trade,
        bars: trade.barsSnapshot,
        timeframe: trade.timeframe,
        startBarNumber: trade.startBarNumber,
      });
      if (svg) {
        payload.svg_content = svg;
      }
    } catch {
      // Ignore SVG generation failure in offline or non-standard environments
    }

    persistTrade(payload)
      .then(() => {
        this.pendingSyncTradeIds.delete(trade.id);
        if (this.state.tradeHistory.some((t) => t.id === trade.id && t.pendingSync)) {
          this.setState((state) => ({
            tradeHistory: state.tradeHistory.map((t) =>
              t.id === trade.id ? { ...t, pendingSync: undefined } : t
            ),
          }));
        }
      })
      .catch(() => {
        this.pendingSyncTradeIds.delete(trade.id);
        if (this.state.tradeHistory.some((t) => t.id === trade.id && !t.pendingSync)) {
          this.setState((state) => ({
            tradeHistory: state.tradeHistory.map((t) =>
              t.id === trade.id ? { ...t, pendingSync: true } : t
            ),
          }));
        }
      });
  }

  hydrateFromBackend = async (): Promise<void> => {
    if (isStaticMode()) {
      return;
    }
    if (this.hydrateInFlight) {
      this.hydratePendingRerun = true;
      return this.hydrateInFlight;
    }

    const run = async (): Promise<void> => {
      try {
        const serverTrades = await fetchTrades();
        if (!Array.isArray(serverTrades)) return;

        const serverTradesList = serverTrades.map(fromTradePayload);
        const serverIds = new Set(serverTradesList.map((t) => t.id));
        const localTradesMap = new Map(this.state.tradeHistory.map((t) => [t.id, t]));

        // Server is the single source of truth; only retain local barsSnapshot cache if server omitted heavy payload
        const mergedServerTrades: ClosedTradeItem[] = serverTradesList.map((st) => {
          const local = localTradesMap.get(st.id);
          if (!local) return st;
          return {
            ...st,
            barsSnapshot:
              st.barsSnapshot && st.barsSnapshot.length > 0
                ? st.barsSnapshot
                : local.barsSnapshot,
          };
        });

        // Only keep local-only trades that are actively pending sync (created in-flight or failed offline upload).
        // Never resurrect stale localStorage trades that were deleted or reset on the server.
        const localOnlyTrades = this.state.tradeHistory.filter(
          (t) => !serverIds.has(t.id) && (this.pendingSyncTradeIds.has(t.id) || t.pendingSync === true)
        );

        const combinedTrades = [...mergedServerTrades, ...localOnlyTrades];

        if (combinedTrades.length === 0) {
          this.currentTradeCounter = 0;
          savePersistedCounter(0);
          if (this.state.tradeHistory.length > 0 || this.state.realizedPnL !== 0) {
            this.setState((state) => ({
              tradeHistory: [],
              tradeCounter: 0,
              unclassifiedTradeIds: [],
              realizedPnL: 0,
              accountBalance: state.initialBalance,
            }));
            savePersistedState(this.state, true);
          }
          return;
        }

        const reconciled = reconcileTradeHistoryWithNumbers(combinedTrades, 0);
        this.currentTradeCounter = reconciled.maxCounter;
        savePersistedCounter(this.currentTradeCounter);
        this.setState((state) => {
          const totalRealized = reconciled.trades.reduce(
            (sum, tr) => sum + (Number.isFinite(tr.pnl) ? tr.pnl : 0),
            0
          );
          return {
            tradeHistory: reconciled.trades,
            tradeCounter: reconciled.maxCounter,
            realizedPnL: totalRealized,
            accountBalance: state.initialBalance + totalRealized,
          };
        });
        savePersistedState(this.state, true);

        // Retry any genuinely pending local-only trades
        if (localOnlyTrades.length > 0) {
          localOnlyTrades.forEach((tr) => this.syncTradeToBackend(tr));
        }

        // Resolve any historical intervened trades whose Set & Forget outcome is not yet persisted
        void this.resolvePendingSetAndForgetTrades();
      } catch {
        // Silently ignore when backend /api/trades is offline
      }
    };

    this.hydrateInFlight = (async () => {
      try {
        await run();
        while (this.hydratePendingRerun) {
          this.hydratePendingRerun = false;
          await run();
        }
      } finally {
        this.hydrateInFlight = null;
      }
    })();

    return this.hydrateInFlight;
  };

  setRiskPercentage = (pct: RiskPercentage): void => {
    const normalized = normalizeRiskPercentage(pct) ?? pct;
    if (!Number.isFinite(normalized) || normalized <= 0) return;
    this.setState(() => ({ riskPercentage: normalized }));
  };

  setInitialBalance = (amount: number, options?: { skipBroadcast?: boolean }): void => {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.setState((state) => ({
      initialBalance: amount,
      accountBalance: amount + state.realizedPnL,
    }));
    if (!options?.skipBroadcast && !isStaticMode() && typeof fetch === 'function') {
      fetch('/api/sync/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_SETTINGS',
          initial_balance: amount,
          risk_percentage: this.state.riskPercentage,
        }),
      }).catch(() => {
        // Ignore offline/unit-test environments
      });
    }
  };

  calculateRiskDetails = (
    entryPrice: number,
    stopLossPrice: number,
    symbol = 'BTC',
    riskPctOverride?: RiskPercentage
  ): RiskCalculationDetails => {
    const riskPct = riskPctOverride ?? this.state.riskPercentage ?? 1;
    return calculateRiskDetailsEngine(entryPrice, stopLossPrice, symbol, riskPct, this.state.accountBalance);
  };

  calculateRiskUnits = (
    entryPrice: number,
    stopLossPrice: number,
    symbol = 'BTC',
    riskPctOverride?: RiskPercentage
  ): number => {
    return this.calculateRiskDetails(entryPrice, stopLossPrice, symbol, riskPctOverride).units;
  };

  setOrderRiskPercentage = (orderId: string, pct: RiskPercentage): RiskPercentage => {
    const nextPct = normalizeRiskPercentage(pct) ?? pct;
    if (!Number.isFinite(nextPct) || nextPct <= 0) {
      return this.state.riskPercentage ?? 1;
    }
    this.setState((state) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return { riskPercentage: nextPct };

      const maxLoss = Math.max(0, state.accountBalance) * (nextPct / 100);
      const effectiveSL =
        order.stopLossPrice ??
        (order.side === 'buy' ? order.price * 0.99 : order.price * 1.01);
      const newUnits = this.calculateRiskUnits(order.price, effectiveSL, order.symbol, nextPct);

      return {
        riskPercentage: nextPct,
        orders: state.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                riskPercentage: nextPct,
                maxLossAmount: maxLoss,
                units: newUnits,
              }
            : o
        ),
      };
    });
    return nextPct;
  };

  cycleOrderRiskPercentage = (orderId: string): RiskPercentage => {
    let nextPct: RiskPercentage = 1;
    this.setState((state) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return state;

      const current = order.riskPercentage ?? state.riskPercentage ?? 1;
      const currentOpt = findPositionSizeOption(current);
      const currentIdx = currentOpt
        ? POSITION_SIZE_OPTIONS.findIndex((opt) => opt.label === currentOpt.label)
        : -1;
      const nextIdx = (currentIdx + 1) % POSITION_SIZE_OPTIONS.length;
      nextPct = POSITION_SIZE_OPTIONS[nextIdx].value;

      const maxLoss = Math.max(0, state.accountBalance) * (nextPct / 100);

      const effectiveSL =
        order.stopLossPrice ??
        (order.side === 'buy' ? order.price * 0.99 : order.price * 1.01);
      const newUnits = this.calculateRiskUnits(order.price, effectiveSL, order.symbol, nextPct);

      return {
        riskPercentage: nextPct,
        orders: state.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                riskPercentage: nextPct,
                maxLossAmount: maxLoss,
                units: newUnits,
              }
            : o
        ),
      };
    });
    return nextPct;
  };

  incrementBarsWatched = (): void => {
    this.setState((state) => ({
      barsSinceLastTrade: (state.barsSinceLastTrade ?? 0) + 1,
    }));
  };

  resetBarsWatched = (): void => {
    this.setState({ barsSinceLastTrade: 0 });
  };

  placeOrder = (params: {
    symbol: string;
    side: 'buy' | 'sell';
    type: 'market' | 'limit' | 'stop';
    price: number;
    units?: number;
    takeProfitPrice?: number;
    stopLossPrice?: number;
    currentMarketPrice: number;
    barTime?: number;
    barsSnapshot?: BarData[];
    riskPercentage?: RiskPercentage;
    maxLossAmount?: number;
    startBarNumber?: number;
  }): void => {
    const {
      symbol,
      side,
      type,
      price,
      takeProfitPrice,
      stopLossPrice,
      currentMarketPrice,
      barTime,
      barsSnapshot,
    } = params;

    let initialStartBar = params.startBarNumber;
    if (!initialStartBar && barsSnapshot && barsSnapshot.length > 0) {
      try {
        const replayState = replayStore?.getState?.();
        if (replayState && replayState.allBars && replayState.allBars.length > 0) {
          const firstTime = barsSnapshot[0].time;
          const found = replayState.allBars.findIndex((b) => b.time === firstTime);
          if (found >= 0) {
            initialStartBar = found + 1;
          }
        }
      } catch {
        // ignore
      }
    }

    const activeRiskPct: RiskPercentage = params.riskPercentage ?? this.state.riskPercentage ?? 1;
    const activeMaxLoss =
      params.maxLossAmount ?? Math.max(0, this.state.accountBalance) * (activeRiskPct / 100);

    const fillMarketPrice = currentMarketPrice ?? price;
    const units =
      params.units && Number.isFinite(params.units) && params.units > 0
        ? params.units
        : this.calculateRiskUnits(
            type === 'market' ? fillMarketPrice : price,
            stopLossPrice ?? (side === 'buy' ? (type === 'market' ? fillMarketPrice : price) * 0.99 : (type === 'market' ? fillMarketPrice : price) * 1.01),
            symbol,
            activeRiskPct
          );

    if (!Number.isFinite(units) || units <= 0) return;
    const effectivePrice = type === 'market' ? fillMarketPrice : price;
    if (!Number.isFinite(effectivePrice) || effectivePrice <= 0) return;

    const orderId = this.nextId('ord');
    const eventTimeMs = toMsTimestamp(barTime);

    if (type === 'market') {
      const tickSize = getSymbolTickSize(symbol);
      const slippageDelta = this.state.slippageTicks * tickSize;
      const fillPrice =
        slippageDelta > 0
          ? roundToSymbolTick(
              side === 'buy' ? fillMarketPrice + slippageDelta : fillMarketPrice - slippageDelta,
              symbol
            )
          : fillMarketPrice;

      const entryMultiplier = getSymbolMultiplier(symbol);
      const entryQuoteSlip =
        side === 'buy'
          ? Math.max(0, fillPrice - fillMarketPrice) * entryMultiplier * units
          : Math.max(0, fillMarketPrice - fillPrice) * entryMultiplier * units;
      const entrySlippageUsd = convertQuotePnlToUsd(entryQuoteSlip, symbol, fillPrice);

      const posId = this.nextId('pos');
      const tradeNo = this.nextTradeNo();
      const newPos: PositionItem = {
        id: posId,
        tradeNo,
        symbol,
        side: side === 'buy' ? 'long' : 'short',
        entryPrice: fillPrice,
        intendedEntryPrice: fillMarketPrice,
        entrySlippageUsd,
        units,
        currentPrice: fillPrice,
        takeProfitPrice,
        stopLossPrice,
        initialTakeProfitPrice: takeProfitPrice,
        initialStopLossPrice: stopLossPrice,
        unrealizedPnL: 0,
        unrealizedPnLPercent: 0,
        openTime: eventTimeMs,
        barsSnapshot,
        startBarNumber: initialStartBar,
        barsBeforeEntry: this.state.barsSinceLastTrade ?? 0,
        riskPercentage: activeRiskPct,
        maxLossAmount: activeMaxLoss,
        maxFavorableR: 0,
        maxAdverseR: 0,
        events: [
          {
            timestamp: eventTimeMs,
            action: 'ENTRY_MARKET',
            price: fillPrice,
            units,
            riskPercentage: activeRiskPct,
            note: slippageDelta > 0 ? `Market fill incl. ${this.state.slippageTicks}t slippage` : undefined,
          },
        ],
      };

      this.setState((state) => ({
        positions: [...state.positions, newPos],
      }));
      return;
    }

    const targetRR =
      takeProfitPrice !== undefined && stopLossPrice !== undefined && Math.abs(price - stopLossPrice) > 0
        ? Number((Math.abs(takeProfitPrice - price) / Math.abs(price - stopLossPrice)).toFixed(2))
        : 2.0;

    const orderNo = this.nextOrderNo();
    const newOrder: OrderItem = {
      id: orderId,
      orderNo,
      symbol,
      side,
      type,
      price,
      units,
      takeProfitPrice,
      stopLossPrice,
      targetRR,
      createdAt: eventTimeMs,
      status: 'pending',
      riskPercentage: activeRiskPct,
      maxLossAmount: activeMaxLoss,
      currentMarketPrice,
    };

    this.setState((state) => ({
      orders: [...state.orders, newOrder],
    }));
  };

  cancelOrder = (orderId: string): void => {
    this.setState((state) => ({
      orders: state.orders.filter((o) => o.id !== orderId),
    }));
  };

  updateOrderPrice = (orderId: string, newPrice: number, currentMarketPrice?: number): void => {
    if (!Number.isFinite(newPrice) || newPrice <= 0) return;
    this.setState((state) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return state;

      // 以损定仓且固定结构位：拖动入场价时，止损（SL）与止盈（TP）均严格保持原价不动，仅更新仓位与盈亏比
      const newSL = order.stopLossPrice;
      const newTP = order.takeProfitPrice;
      const roundedPrice = clampOrderEntryPrice(
        newPrice,
        order.side,
        order.symbol,
        newSL,
        newTP
      );

      let newTargetRR = order.targetRR;
      if (newSL !== undefined && newTP !== undefined) {
        const stopDist = Math.abs(roundedPrice - newSL);
        const rewardDist = Math.abs(newTP - roundedPrice);
        if (stopDist > 0) {
          newTargetRR = Number((rewardDist / stopDist).toFixed(2));
        }
      }

      // Automatically determine stop vs limit order based on current market price
      const hasLiveMarketPrice =
        currentMarketPrice !== undefined &&
        Number.isFinite(currentMarketPrice) &&
        currentMarketPrice > 0;
      const marketPrice = hasLiveMarketPrice
        ? currentMarketPrice
        : (order.currentMarketPrice ?? roundedPrice);
      let newType = order.type;
      if (order.side === 'buy') {
        newType = roundedPrice > marketPrice ? 'stop' : 'limit';
      } else {
        newType = roundedPrice < marketPrice ? 'stop' : 'limit';
      }

      const effectiveSL =
        newSL ?? (order.side === 'buy' ? roundedPrice * 0.99 : roundedPrice * 1.01);
      const effectiveRiskPct = order.riskPercentage ?? state.riskPercentage ?? 1;
      const newUnits = this.calculateRiskUnits(
        roundedPrice,
        effectiveSL,
        order.symbol,
        order.riskPercentage
      );
      const syncedMaxLoss = Math.max(0, state.accountBalance) * (effectiveRiskPct / 100);
      return {
        orders: state.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                price: roundedPrice,
                type: newType,
                stopLossPrice: newSL,
                takeProfitPrice: newTP,
                targetRR: newTargetRR,
                units: newUnits,
                maxLossAmount: syncedMaxLoss,
                ...(hasLiveMarketPrice ? { currentMarketPrice } : {}),
              }
            : o
        ),
      };
    });
  };

  toggleOrderSide = (orderId: string): void => {
    this.setState((state) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return state;

      const newSide: 'buy' | 'sell' = order.side === 'buy' ? 'sell' : 'buy';

      // Invert Stop Loss and Take Profit across order.price symmetrically
      const currentSL = order.stopLossPrice;
      const currentTP = order.takeProfitPrice;
      let newSL: number | undefined;
      let newTP: number | undefined;

      if (currentSL !== undefined) {
        const slDist = Math.abs(order.price - currentSL);
        newSL = roundToSymbolTick(
          order.side === 'buy' ? order.price + slDist : order.price - slDist,
          order.symbol
        );
      }

      if (currentTP !== undefined) {
        const tpDist = Math.abs(currentTP - order.price);
        newTP = roundToSymbolTick(
          order.side === 'buy' ? order.price - tpDist : order.price + tpDist,
          order.symbol
        );
      }

      // Automatically determine stop vs limit order based on current market price
      const marketPrice = order.currentMarketPrice ?? order.price;
      let newType = order.type;
      if (newSide === 'buy') {
        newType = order.price > marketPrice ? 'stop' : 'limit';
      } else {
        newType = order.price < marketPrice ? 'stop' : 'limit';
      }

      const effectiveSL =
        newSL ?? (newSide === 'buy' ? order.price * 0.99 : order.price * 1.01);
      const effectiveRiskPct = order.riskPercentage ?? state.riskPercentage ?? 1;
      const newUnits = this.calculateRiskUnits(
        order.price,
        effectiveSL,
        order.symbol,
        order.riskPercentage
      );
      const syncedMaxLoss = Math.max(0, state.accountBalance) * (effectiveRiskPct / 100);

      return {
        orders: state.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                side: newSide,
                type: newType,
                stopLossPrice: newSL,
                takeProfitPrice: newTP,
                units: newUnits,
                maxLossAmount: syncedMaxLoss,
              }
            : o
        ),
      };
    });
  };

  updateOrderTPSL = (
    orderId: string,
    takeProfitPrice?: number | null,
    stopLossPrice?: number | null,
    currentMarketPrice?: number
  ): void => {
    this.setState((state) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return state;

      let newTargetRR = order.targetRR;
      const tick = getSymbolTickSize(order.symbol);

      const effectiveRR =
        order.targetRR ??
        (order.takeProfitPrice !== undefined &&
        order.stopLossPrice !== undefined &&
        Math.abs(order.price - order.stopLossPrice) > 0
          ? Number(
              (
                Math.abs(order.takeProfitPrice - order.price) /
                Math.abs(order.price - order.stopLossPrice)
              ).toFixed(2)
            )
          : 2.0);

      let newSide: 'buy' | 'sell' = order.side;
      let newTP: number | undefined =
        takeProfitPrice === null
          ? undefined
          : typeof takeProfitPrice === 'number'
          ? roundToSymbolTick(takeProfitPrice, order.symbol)
          : order.takeProfitPrice;
      let newSL: number | undefined =
        stopLossPrice === null
          ? undefined
          : typeof stopLossPrice === 'number'
          ? roundToSymbolTick(stopLossPrice, order.symbol)
          : order.stopLossPrice;

      // Enable Auto-Flip Direction when dragging across Entry
      if (order.side === 'buy') {
        const safeRR = effectiveRR > 0 ? effectiveRR : 2.0;
        if (typeof takeProfitPrice === 'number' && takeProfitPrice < order.price) {
          // Auto-flip to 'sell'!
          newSide = 'sell';
          newTP = roundToSymbolTick(takeProfitPrice, order.symbol);
          const dist = Math.abs(order.price - newTP) / safeRR;
          newSL = roundToSymbolTick(order.price + (dist > 0 ? dist : 50 * tick), order.symbol);
          newTargetRR = safeRR;
        } else if (typeof stopLossPrice === 'number' && stopLossPrice > order.price) {
          // Auto-flip to 'sell'!
          newSide = 'sell';
          newSL = roundToSymbolTick(stopLossPrice, order.symbol);
          const dist = Math.abs(newSL - order.price) * safeRR;
          newTP = roundToSymbolTick(order.price - dist, order.symbol);
          newTargetRR = safeRR;
        }
      } else {
        // order.side === 'sell'
        const safeRR = effectiveRR > 0 ? effectiveRR : 2.0;
        if (typeof takeProfitPrice === 'number' && takeProfitPrice > order.price) {
          // Auto-flip to 'buy'!
          newSide = 'buy';
          newTP = roundToSymbolTick(takeProfitPrice, order.symbol);
          const dist = Math.abs(newTP - order.price) / safeRR;
          newSL = roundToSymbolTick(order.price - (dist > 0 ? dist : 50 * tick), order.symbol);
          newTargetRR = safeRR;
        } else if (typeof stopLossPrice === 'number' && stopLossPrice < order.price) {
          // Auto-flip to 'buy'!
          newSide = 'buy';
          newSL = roundToSymbolTick(stopLossPrice, order.symbol);
          const dist = Math.abs(order.price - newSL) * safeRR;
          newTP = roundToSymbolTick(order.price + dist, order.symbol);
          newTargetRR = safeRR;
        }
      }

      // If no side flip occurred, perform standard adjustments
      if (newSide === order.side) {
        // Prevent setting TP/SL exactly equal to entry price
        if (newTP !== undefined && newTP === order.price) {
          newTP = roundToSymbolTick(newSide === 'buy' ? order.price + tick : order.price - tick, order.symbol);
        }
        if (newSL !== undefined && newSL === order.price) {
          newSL = roundToSymbolTick(newSide === 'buy' ? order.price - tick : order.price + tick, order.symbol);
        }

        // If user drags TP: update targetRR
        if (typeof takeProfitPrice === 'number' && newSL !== undefined) {
          const stopDist = Math.abs(order.price - newSL);
          const rewardDist = Math.abs(newTP! - order.price);
          if (stopDist > 0) {
            const ratio = rewardDist / stopDist;
            newTargetRR = Number(ratio.toFixed(2));
          }
        } else if (
          typeof stopLossPrice === 'number' &&
          order.takeProfitPrice !== undefined &&
          newSL !== undefined
        ) {
          // 关掉止盈跟随止损移动：TP 严格保持原价不变，更新 targetRR 为当前最新盈亏比
          const stopDist = Math.abs(order.price - newSL);
          const rewardDist = Math.abs(order.takeProfitPrice - order.price);
          if (stopDist > 0) {
            newTargetRR = Number((rewardDist / stopDist).toFixed(2));
          }
        }
      }

      // Automatically determine stop vs limit order based on current market price
      const marketPrice =
        typeof currentMarketPrice === 'number' && Number.isFinite(currentMarketPrice)
          ? currentMarketPrice
          : (order.currentMarketPrice ?? order.price);
      let newType = order.type;
      if (newSide === 'buy') {
        newType = order.price > marketPrice ? 'stop' : 'limit';
      } else {
        newType = order.price < marketPrice ? 'stop' : 'limit';
      }

      const effectiveSL =
        newSL ?? (newSide === 'buy' ? order.price * 0.99 : order.price * 1.01);
      const effectiveRiskPct = order.riskPercentage ?? state.riskPercentage ?? 1;
      const newUnits = this.calculateRiskUnits(
        order.price,
        effectiveSL,
        order.symbol,
        order.riskPercentage
      );
      const syncedMaxLoss = Math.max(0, state.accountBalance) * (effectiveRiskPct / 100);

      return {
        orders: state.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                side: newSide,
                type: newType,
                takeProfitPrice: newTP,
                stopLossPrice: newSL,
                units: newUnits,
                maxLossAmount: syncedMaxLoss,
                targetRR: newTargetRR,
              }
            : o
        ),
      };
    });
  };

  updatePositionTPSL = (
    positionId: string,
    takeProfitPrice?: number | null,
    stopLossPrice?: number | null,
    barTime?: number,
    currentMarketPrice?: number
  ): void => {
    this.setState((state) => {
      const pos = state.positions.find((p) => p.id === positionId);
      if (!pos) return state;
      const tick = getSymbolTickSize(pos.symbol);
      const refPrice =
        currentMarketPrice !== undefined &&
        Number.isFinite(currentMarketPrice) &&
        currentMarketPrice > 0
          ? currentMarketPrice
          : Number.isFinite(pos.currentPrice) && pos.currentPrice > 0
          ? pos.currentPrice
          : pos.entryPrice;

      let newTP =
        takeProfitPrice === null
          ? undefined
          : takeProfitPrice !== undefined
          ? roundToSymbolTick(takeProfitPrice, pos.symbol)
          : pos.takeProfitPrice;
      let newSL =
        stopLossPrice === null
          ? undefined
          : stopLossPrice !== undefined
          ? roundToSymbolTick(stopLossPrice, pos.symbol)
          : pos.stopLossPrice;

      if (Number.isFinite(refPrice) && refPrice > 0) {
        if (newSL !== undefined && stopLossPrice !== undefined && stopLossPrice !== null) {
          if (pos.side === 'long' && newSL >= refPrice) {
            newSL = roundToSymbolTick(refPrice - tick, pos.symbol);
          } else if (pos.side === 'short' && newSL <= refPrice) {
            newSL = roundToSymbolTick(refPrice + tick, pos.symbol);
          }
        }
        if (newTP !== undefined && takeProfitPrice !== undefined && takeProfitPrice !== null) {
          if (pos.side === 'long' && newTP <= refPrice) {
            newTP = roundToSymbolTick(refPrice + tick, pos.symbol);
          } else if (pos.side === 'short' && newTP >= refPrice) {
            newTP = roundToSymbolTick(refPrice - tick, pos.symbol);
          }
        }
      }

      const ts = toMsTimestamp(barTime);
      const addedEvents: TradeEvent[] = [];
      const tpChanged = takeProfitPrice !== undefined && newTP !== pos.takeProfitPrice;
      const slChanged = stopLossPrice !== undefined && newSL !== pos.stopLossPrice;

      if (tpChanged) {
        addedEvents.push({
          timestamp: ts,
          action: 'UPDATE_TP',
          oldPrice: pos.takeProfitPrice,
          newPrice: newTP,
          price: newTP,
        });
      }
      if (slChanged) {
        addedEvents.push({
          timestamp: ts,
          action: 'UPDATE_SL',
          oldPrice: pos.stopLossPrice,
          newPrice: newSL,
          price: newSL,
        });
      }

      return {
        positions: state.positions.map((p) =>
          p.id === positionId
            ? {
                ...p,
                takeProfitPrice: newTP,
                stopLossPrice: newSL,
                events: [...(p.events ?? []), ...addedEvents],
              }
            : p
        ),
      };
    });
  };

  cancelAllOrders = (symbol?: string): void => {
    const matching = symbol
      ? this.state.orders.filter((o) => symbolsMatch(o.symbol, symbol))
      : this.state.orders;
    if (matching.length === 0) return;
    this.setState((state) => ({
      orders: symbol ? state.orders.filter((o) => !symbolsMatch(o.symbol, symbol)) : [],
    }));
  };

  closePosition = (
    positionId: string,
    exitPrice?: number,
    barsSnapshot?: BarData[],
    barTime?: number,
    exitAction: 'EXIT_MANUAL' | 'EXIT_REVERSE' = 'EXIT_MANUAL',
    timeframe?: string,
    startBarNumber?: number,
    exitBarNumber?: number,
    allVisibleBars?: BarData[],
    executionMode: 'manual' | 'jump_to_exit' = 'manual'
  ): void => {
    const pos = this.state.positions.find((p) => p.id === positionId);
    if (!pos) return;

    const rawExit = exitPrice ?? pos.currentPrice;
    const tickSize = getSymbolTickSize(pos.symbol);
    const slippageDelta = this.state.slippageTicks * tickSize;
    const actualExit =
      slippageDelta > 0
        ? roundToSymbolTick(
            pos.side === 'long' ? rawExit - slippageDelta : rawExit + slippageDelta,
            pos.symbol
          )
        : rawExit;

    const diff = pos.side === 'long' ? actualExit - pos.entryPrice : pos.entryPrice - actualExit;
    const multiplier = getSymbolMultiplier(pos.symbol);
    const roundTripCommission = this.state.commissionPerUnit * pos.units * 2;
    const quotePnl = diff * multiplier * pos.units;
    const pnl = convertQuotePnlToUsd(quotePnl, pos.symbol, actualExit) - roundTripCommission;
    const notionalUsd = convertQuotePnlToUsd(
      pos.entryPrice * multiplier * pos.units,
      pos.symbol,
      pos.entryPrice
    );
    const pnlPercent = notionalUsd > 0 ? (pnl / notionalUsd) * 100 : 0;

    const tradeNo = pos.tradeNo || this.nextTradeNo();
    const tradeId = this.nextId('tr');

    const effectiveBars = barsSnapshot && barsSnapshot.length > 0 ? barsSnapshot : pos.barsSnapshot ?? [];
    const maeMfeBars = allVisibleBars && allVisibleBars.length > 0 ? allVisibleBars : effectiveBars;
    const closeTimeMs =
      barTime !== undefined
        ? toMsTimestamp(barTime)
        : effectiveBars.length > 0
        ? toMsTimestamp(effectiveBars[effectiveBars.length - 1].time)
        : pos.openTime;

    let resolvedStartBar = startBarNumber ?? pos.startBarNumber;
    let resolvedExitBar = exitBarNumber;

    if (!resolvedStartBar && effectiveBars.length > 0) {
      try {
        const replayState = replayStore?.getState?.();
        if (replayState && replayState.allBars && replayState.allBars.length > 0) {
          const firstTime = effectiveBars[0].time;
          const found = replayState.allBars.findIndex((b) => b.time === firstTime);
          if (found >= 0) {
            resolvedStartBar = found + 1;
          }
          if (!resolvedExitBar) {
            resolvedExitBar = (replayState.isReplayActive ? replayState.currentIndex : replayState.allBars.length - 1) + 1;
          }
        }
      } catch {
        // ignore
      }
    }
    if (!resolvedStartBar && resolvedExitBar && effectiveBars.length > 0) {
      resolvedStartBar = Math.max(1, resolvedExitBar - effectiveBars.length + 1);
    }
    if (!resolvedExitBar && resolvedStartBar && effectiveBars.length > 0) {
      resolvedExitBar = resolvedStartBar + effectiveBars.length - 1;
    }

    const exitEvent: TradeEvent = {
      timestamp: closeTimeMs,
      action: exitAction,
      price: actualExit,
      units: pos.units,
    };
    const mergedEvents = [...(pos.events ?? []), exitEvent];

    // Calculate risk metrics using intended entry price and initial hard SL so entry slippage and moving SL never distort R-multiples
    const initialSLForRisk = pos.initialStopLossPrice ?? pos.stopLossPrice;
    const riskEntryPrice = pos.intendedEntryPrice ?? pos.entryPrice;
    const riskDistance = initialSLForRisk ? Math.abs(riskEntryPrice - initialSLForRisk) : 0;
    const riskAmount =
      riskDistance > 0
        ? convertQuotePnlToUsd(riskDistance * multiplier * pos.units, pos.symbol, riskEntryPrice)
        : (pos.maxLossAmount ?? 0);
    const netR = riskAmount > 0 ? Number((pnl / riskAmount).toFixed(2)) : 0;

    const isMarketEntry = mergedEvents.some((e) => e.action === 'ENTRY_MARKET');
    const { maeR: calculatedMaeR, mfeR: calculatedMfeR } = calculateMaeMfe({
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice: actualExit,
      riskAmount,
      multiplier,
      units: pos.units,
      bars: maeMfeBars,
      openTime: pos.openTime,
      closeTime: closeTimeMs,
      isMarketEntry,
      quoteToUsdRate: getQuoteToUsdRate(pos.symbol, actualExit),
    });

    const maeR = pos.maxAdverseR !== undefined
      ? Number(Math.min(calculatedMaeR, pos.maxAdverseR).toFixed(2))
      : calculatedMaeR;
    const mfeR = pos.maxFavorableR !== undefined
      ? Number(Math.max(calculatedMfeR, pos.maxFavorableR).toFixed(2))
      : calculatedMfeR;

    const hasPlannedTPSL = Boolean(
      pos.takeProfitPrice ||
        pos.stopLossPrice ||
        pos.initialTakeProfitPrice ||
        pos.initialStopLossPrice
    );
    const isEarlyExit = (exitAction === 'EXIT_MANUAL' || exitAction === 'EXIT_REVERSE') && hasPlannedTPSL;
    const tradeSeq = parseTradeNoSeq(tradeNo) ?? undefined;
    const initialTakeProfitPrice = pos.initialTakeProfitPrice ?? pos.takeProfitPrice;
    const initialStopLossPrice = pos.initialStopLossPrice ?? pos.stopLossPrice;

    let replayAllBars: BarData[] = [];
    let replaySymbol: string | undefined;
    let replayTimeframe: string | undefined;
    try {
      const rs = replayStore?.getState?.();
      if (rs && rs.allBars && rs.allBars.length > 0) {
        replayAllBars = rs.allBars;
        replaySymbol = rs.symbol || undefined;
        replayTimeframe = rs.resolution || undefined;
      }
    } catch {
      // ignore
    }

    const sfEvalBars = replayAllBars.length > 0 ? replayAllBars : maeMfeBars;
    const sfEvalOptions = {
      chartSymbol: replaySymbol || pos.symbol,
      chartTimeframe: replayTimeframe || timeframe,
    };

    const sfResult = calculateSetAndForgetR(
      {
        id: tradeId,
        tradeNo,
        symbol: pos.symbol,
        side: pos.side,
        entryPrice: pos.entryPrice,
        exitPrice: actualExit,
        units: pos.units,
        takeProfitPrice: pos.takeProfitPrice,
        stopLossPrice: pos.stopLossPrice,
        initialTakeProfitPrice,
        initialStopLossPrice,
        riskAmount,
        commission: roundTripCommission,
        netR,
        isEarlyExit,
        earlyExitCategory: undefined,
        pnl,
        pnlPercent,
        openTime: pos.openTime,
        closeTime: closeTimeMs,
        timeframe,
        events: mergedEvents,
        barsSnapshot: effectiveBars,
      },
      sfEvalBars,
      sfEvalOptions
    );

    const setAndForgetR = sfResult.isResolved ? sfResult.setAndForgetR : undefined;
    const interventionDeltaR = sfResult.isResolved ? sfResult.interventionDeltaR : undefined;
    const hypotheticalNetR = sfResult.isResolved ? sfResult.setAndForgetR : undefined;
    const interventionNetR = sfResult.isResolved ? sfResult.interventionDeltaR : undefined;

    const exitSlippageUsd = convertQuotePnlToUsd(slippageDelta * multiplier * pos.units, pos.symbol, actualExit);
    const totalSlippageUsd = Number(((pos.entrySlippageUsd ?? 0) + exitSlippageUsd).toFixed(4));

    const closedTrade: ClosedTradeItem = {
      id: tradeId,
      tradeNo,
      symbol: pos.symbol,
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice: actualExit,
      units: pos.units,
      takeProfitPrice: pos.takeProfitPrice,
      stopLossPrice: pos.stopLossPrice,
      initialTakeProfitPrice,
      initialStopLossPrice,
      setAndForgetR,
      interventionDeltaR,
      riskPercentage: pos.riskPercentage,
      maxLossAmount: pos.maxLossAmount,
      riskAmount,
      netR,
      maeR,
      mfeR,
      isEarlyExit,
      earlyExitCategory: undefined,
      executionMode,
      hypotheticalNetR,
      interventionNetR,
      tradeSeq,
      createdAt: Date.now(),
      pnl,
      pnlPercent,
      commission: roundTripCommission,
      slippage: totalSlippageUsd,
      openTime: pos.openTime,
      closeTime: closeTimeMs,
      timeframe,
      startBarNumber: resolvedStartBar,
      exitBarNumber: resolvedExitBar,
      barsBeforeEntry: pos.barsBeforeEntry ?? this.state.barsSinceLastTrade,
      barsSnapshot: effectiveBars,
      events: mergedEvents,
      pattern: '',
      tags: [],
      svgExportCount: 0,
    };

    this.setState((state) => ({
      positions: state.positions.filter((p) => p.id !== positionId),
      tradeHistory: [closedTrade, ...state.tradeHistory].sort(compareTradeIdDesc),
      accountBalance: state.accountBalance + pnl,
      realizedPnL: state.realizedPnL + pnl,
      unclassifiedTradeIds: [...state.unclassifiedTradeIds, tradeId],
      barsSinceLastTrade: 0,
    }));

    this.syncTradeToBackend(closedTrade);
    this.notifyTradeClosed([closedTrade]);

    if (!sfResult.isResolved && isTradeIntervened(closedTrade)) {
      void this.resolveSetAndForgetAsync(closedTrade);
    }
  };

  onPriceTick = (
    newPrice: number,
    currentBarsSnapshot?: BarData[],
    currentBar?: BarData | null,
    symbol?: string,
    timeframe?: string,
    startBarNumber?: number,
    exitBarNumber?: number,
    allVisibleBars?: BarData[],
    executionMode: 'manual' | 'jump_to_exit' = 'manual'
  ): PriceTickOutcome => {
    const { orders, positions, commissionPerUnit, slippageTicks } = this.state;
    if (orders.length === 0 && positions.length === 0) {
      return {
        filledOrderCount: 0,
        survivingEnteredCount: 0,
        newClosedTrades: [],
      };
    }

    const prevMatchingOrdersCount = symbol
      ? orders.filter((o) => symbolsMatch(o.symbol, symbol)).length
      : orders.length;
    const prevPositionsEventCounts = new Map<string, number>();
    for (const p of positions) {
      prevPositionsEventCounts.set(p.id, p.events?.length ?? 0);
    }

    const result = matchOrdersAndPositions({
      orders,
      positions,
      newPrice,
      currentBarsSnapshot,
      allVisibleBars,
      currentBar,
      symbol,
      timeframe,
      startBarNumber,
      exitBarNumber,
      barsSinceLastTrade: this.state.barsSinceLastTrade,
      commissionPerUnit,
      slippageTicks,
      nextPosId: () => this.nextId('pos'),
      nextTradeNo: () => this.nextTradeNo(),
      nextTradeId: () => this.nextId('tr'),
      executionMode,
    });

    const remainingMatchingOrdersCount = symbol
      ? result.remainingOrders.filter((o) => symbolsMatch(o.symbol, symbol)).length
      : result.remainingOrders.length;
    const filledOrderCount = Math.max(0, prevMatchingOrdersCount - remainingMatchingOrdersCount);

    let survivingEnteredCount = 0;
    for (const pos of result.survivingPositions) {
      if (symbol && !symbolsMatch(pos.symbol, symbol)) continue;
      const prevLen = prevPositionsEventCounts.get(pos.id);
      if (prevLen === undefined) {
        survivingEnteredCount += 1;
      } else if (pos.events && pos.events.length > prevLen) {
        const addedEvents = pos.events.slice(prevLen);
        if (addedEvents.some((ev) => ev.action === 'ADD_ON' || ev.action === 'ENTRY_LIMIT' || ev.action === 'ENTRY_STOP')) {
          survivingEnteredCount += 1;
        }
      }
    }

    this.setState((state) => ({
      orders: result.remainingOrders,
      positions: result.survivingPositions,
      tradeHistory: [...result.newClosedTrades, ...state.tradeHistory].sort(compareTradeIdDesc),
      accountBalance: state.accountBalance + result.balanceDelta,
      realizedPnL: state.realizedPnL + result.balanceDelta,
      unclassifiedTradeIds:
        result.newClosedTrades.length > 0
          ? [...state.unclassifiedTradeIds, ...result.newClosedTrades.map((t) => t.id)]
          : state.unclassifiedTradeIds,
      barsSinceLastTrade:
        result.newClosedTrades.length > 0 ? 0 : state.barsSinceLastTrade,
    }));

    result.newClosedTrades.forEach((tr) => {
      this.syncTradeToBackend(tr);
      if (isTradeIntervened(tr) && typeof tr.setAndForgetR !== 'number') {
        void this.resolveSetAndForgetAsync(tr);
      }
    });
    if (result.newClosedTrades.length > 0) {
      this.notifyTradeClosed(result.newClosedTrades);
    }

    return {
      filledOrderCount,
      survivingEnteredCount,
      newClosedTrades: result.newClosedTrades,
    };
  };

  updateTradeJournal = (
    tradeId: string,
    patch: {
      pattern?: string;
      tags?: string[];
      notesContext?: string;
      notesExecution?: string;
      notesReview?: string;
    }
  ): void => {
    let updatedTrade: ClosedTradeItem | undefined;
    this.setState((state) => {
      const nextHistory = state.tradeHistory.map((t) => {
        if (t.id === tradeId) {
          updatedTrade = { ...t, ...patch };
          return updatedTrade;
        }
        return t;
      });
      return {
        tradeHistory: nextHistory,
      };
    });

    updateTradeNotesApi(tradeId, {
      pattern: patch.pattern,
      tags: patch.tags,
      notes_context: patch.notesContext,
      notes_execution: patch.notesExecution,
      notes_review: patch.notesReview,
    }).catch(() => {
      if (updatedTrade) {
        this.syncTradeToBackend(updatedTrade);
      }
    });
  };

  importTrade = (trade: ClosedTradeItem): void => {
    const importedSeq = parseTradeNoSeq(trade.tradeNo ?? trade.id);
    const nextCounter = Math.max(
      this.currentTradeCounter,
      this.state.tradeCounter,
      importedSeq ?? 0
    );
    if (nextCounter > this.currentTradeCounter) {
      this.currentTradeCounter = nextCounter;
      savePersistedCounter(this.currentTradeCounter);
    }

    let resolvedTrade: ClosedTradeItem = trade;
    this.setState((state) => {
      const existingById = state.tradeHistory.find((t) => t.id === trade.id);
      const isDifferentTradeWithSameId =
        Boolean(existingById) &&
        (existingById!.symbol !== trade.symbol ||
          existingById!.openTime !== trade.openTime ||
          existingById!.closeTime !== trade.closeTime ||
          existingById!.entryPrice !== trade.entryPrice ||
          existingById!.exitPrice !== trade.exitPrice);

      const finalId = isDifferentTradeWithSameId ? this.nextId('tr') : trade.id;
      const candidateTradeNo = trade.tradeNo;
      const tradeNoCollides =
        Boolean(candidateTradeNo) &&
        state.tradeHistory.some(
          (t) =>
            t.id !== finalId &&
            t.tradeNo === candidateTradeNo &&
            (t.openTime !== trade.openTime || t.symbol !== trade.symbol)
        );
      const finalTradeNo = tradeNoCollides ? this.nextTradeNo() : candidateTradeNo;
      const finalSeq = parseTradeNoSeq(finalTradeNo ?? finalId) ?? trade.tradeSeq;
      const syncedCounter = Math.max(
        this.currentTradeCounter,
        state.tradeCounter,
        finalSeq ?? 0
      );
      if (syncedCounter > this.currentTradeCounter) {
        this.currentTradeCounter = syncedCounter;
        savePersistedCounter(this.currentTradeCounter);
      }

      resolvedTrade = {
        ...trade,
        id: finalId,
        ...(finalTradeNo ? { tradeNo: finalTradeNo } : {}),
        ...(finalSeq !== undefined ? { tradeSeq: finalSeq } : {}),
      };

      const existsSameId = state.tradeHistory.some((t) => t.id === resolvedTrade.id);
      const nextHistory = existsSameId
        ? state.tradeHistory.map((t) => (t.id === resolvedTrade.id ? { ...t, ...resolvedTrade } : t))
        : [resolvedTrade, ...state.tradeHistory];
      const nextRealizedPnL = Number(
        nextHistory.reduce((sum, t) => sum + (Number.isFinite(t.pnl) ? t.pnl : 0), 0).toFixed(2)
      );
      return {
        tradeHistory: nextHistory.sort(compareTradeIdDesc),
        tradeCounter: syncedCounter,
        realizedPnL: nextRealizedPnL,
        accountBalance: Number((state.initialBalance + nextRealizedPnL).toFixed(2)),
      };
    });
    this.syncTradeToBackend(resolvedTrade);
  };

  hasUnclassifiedTrade = (): boolean => {
    return this.state.unclassifiedTradeIds.length > 0;
  };

  peekNextUnclassifiedTrade = (): ClosedTradeItem | null => {
    if (this.state.unclassifiedTradeIds.length === 0) return null;
    const nextId = this.state.unclassifiedTradeIds[0];
    return this.state.tradeHistory.find((t) => t.id === nextId) ?? null;
  };

  openTagModalForTrade = (trade: ClosedTradeItem, onProceed?: () => void): void => {
    this.pendingStepForwardProceed = onProceed ?? null;
    this.setState(
      () => ({
        selectedTradeForTag: trade,
        isTagModalOpen: true,
      }),
      false
    );
  };

  closeTagModal = (): void => {
    const proceed = this.pendingStepForwardProceed;
    this.pendingStepForwardProceed = null;
    this.setState(
      (state) => ({
        unclassifiedTradeIds: state.selectedTradeForTag
          ? state.unclassifiedTradeIds.filter((id) => id !== state.selectedTradeForTag!.id)
          : state.unclassifiedTradeIds,
        selectedTradeForTag: null,
        isTagModalOpen: false,
      }),
      false
    );
    if (proceed) {
      proceed();
    }
  };

  saveTradeTags = (
    tradeId: string,
    tags: string[],
    earlyExitCategoryOrProceed?: string | (() => void),
    onProceed?: () => void
  ): void => {
    let earlyExitCategory: string | undefined;
    let actualProceed = onProceed;
    if (typeof earlyExitCategoryOrProceed === 'function') {
      actualProceed = earlyExitCategoryOrProceed;
    } else {
      earlyExitCategory = earlyExitCategoryOrProceed;
    }
    const proceed = actualProceed ?? this.pendingStepForwardProceed;
    this.pendingStepForwardProceed = null;

    let updatedTrade: ClosedTradeItem | undefined;
    this.setState((state) => {
      const nextUnclassified = state.unclassifiedTradeIds.filter((id) => id !== tradeId);
      const updatedHistory = state.tradeHistory.map((t) => {
        if (t.id === tradeId) {
          const newPattern = tags.length > 0 ? tags.join(' + ') : t.pattern;
          // Record earlyExitCategory without freezing hardcoded setAndForgetR / hypotheticalNetR
          // so calculateSetAndForgetR always checks real bar hits (initSL/initTP) FIRST.
          updatedTrade = {
            ...t,
            tags,
            pattern: newPattern,
            earlyExitCategory: earlyExitCategory ?? t.earlyExitCategory,
          };
          return updatedTrade;
        }
        return t;
      });

      return {
        tradeHistory: updatedHistory,
        unclassifiedTradeIds: nextUnclassified,
        selectedTradeForTag: null,
        isTagModalOpen: false,
      };
    });

    if (updatedTrade) {
      updateTradeNotesApi(tradeId, {
        tags,
        pattern: updatedTrade.pattern,
        early_exit_category: updatedTrade.earlyExitCategory,
      }).catch(() => {
        // Fallback to full upsert if trade was not yet persisted on backend
        if (updatedTrade) {
          this.syncTradeToBackend(updatedTrade);
        }
      });
    }

    if (proceed) {
      proceed();
    }
  };

  skipTradeTag = (tradeId: string, onProceed?: () => void): void => {
    const proceed = onProceed ?? this.pendingStepForwardProceed;
    this.pendingStepForwardProceed = null;

    this.setState((state) => ({
      unclassifiedTradeIds: state.unclassifiedTradeIds.filter((id) => id !== tradeId),
      selectedTradeForTag: null,
      isTagModalOpen: false,
    }));

    if (proceed) {
      proceed();
    }
  };

  toggleDrawer = (open?: boolean | unknown): void => {
    const forced = typeof open === 'boolean' ? open : undefined;
    this.setState(
      (state) => ({
        isDrawerOpen: forced !== undefined ? forced : !state.isDrawerOpen,
      }),
      false
    );
  };

  resetAccount = async (
    customBalance?: number,
    options?: { skipBroadcast?: boolean }
  ): Promise<void> => {
    this.pendingStepForwardProceed = null;
    this.pendingSyncTradeIds.clear();
    this.resolvingSetAndForgetIds.clear();
    this.unresolvableSetAndForgetIds.clear();
    this.currentTradeCounter = 0;
    savePersistedCounter(0);
    const now = Date.now();
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('tv_kline_replay_last_reset', String(now));
      }
    } catch {
      // ignore
    }
    const wasOpen = this.state.isDrawerOpen;
    const targetBalance =
      customBalance !== undefined && Number.isFinite(customBalance) && customBalance > 0
        ? customBalance
        : (this.state.initialBalance || DEFAULT_INITIAL_BALANCE);
    this.state = {
      ...createDefaultState(),
      accountBalance: targetBalance,
      initialBalance: targetBalance,
      isDrawerOpen: wasOpen,
    };
    savePersistedState(this.state, true);
    this.notify();

    if (!options?.skipBroadcast) {
      try {
        await clearAllTrades(targetBalance);
      } catch (err) {
        console.warn('Failed to clear backend trades during account reset:', err);
      }
    }
  };

  private applyResolvedSetAndForget = (tradeId: string, sfResult: SetAndForgetResult): void => {
    let found = false;
    this.setState((state) => {
      const updated = state.tradeHistory.map((t) => {
        if (t.id === tradeId) {
          found = true;
          return {
            ...t,
            setAndForgetR: sfResult.setAndForgetR,
            interventionDeltaR: sfResult.interventionDeltaR,
            hypotheticalNetR: sfResult.setAndForgetR,
            interventionNetR: sfResult.interventionDeltaR,
          };
        }
        return t;
      });
      return found ? { tradeHistory: updated } : {};
    });

    if (found) {
      updateTradeNotesApi(tradeId, {
        set_and_forget_r: sfResult.setAndForgetR,
        intervention_delta_r: sfResult.interventionDeltaR,
        hypothetical_net_r: sfResult.setAndForgetR,
        intervention_net_r: sfResult.interventionDeltaR,
      }).catch(() => {
        // Ignore if backend is offline or trade not yet persisted
      });
    }
  };

  resolveSetAndForgetAsync = async (trade: ClosedTradeItem): Promise<void> => {
    if (!trade || !trade.id) return;
    if (!isTradeIntervened(trade)) return;
    if (typeof trade.setAndForgetR === 'number') return;

    const initSL = trade.initialStopLossPrice ?? trade.stopLossPrice;
    const initTP = trade.initialTakeProfitPrice ?? trade.takeProfitPrice;
    if (!initSL && !initTP) return;

    const riskDist = initSL ? Math.abs(trade.entryPrice - initSL) : 0;
    const hasRiskAmount = typeof trade.riskAmount === 'number' && trade.riskAmount > 0;
    if (!(initSL && riskDist > 0) && !(initTP && hasRiskAmount && trade.units > 0)) return;

    if (
      this.resolvingSetAndForgetIds.has(trade.id) ||
      this.unresolvableSetAndForgetIds.has(trade.id)
    ) {
      return;
    }

    this.resolvingSetAndForgetIds.add(trade.id);
    try {
      // 1. Check replayStore.allBars first (read-only; never alter currentIndex or chart state)
      try {
        const rs = replayStore?.getState?.();
        if (rs && rs.allBars && rs.allBars.length > 0) {
          const sfLocal = calculateSetAndForgetR(trade, rs.allBars, {
            chartSymbol: rs.symbol || trade.symbol,
            chartTimeframe: rs.resolution || trade.timeframe,
          });
          if (sfLocal.isResolved) {
            this.applyResolvedSetAndForget(trade.id, sfLocal);
            return;
          }
        }
      } catch {
        // ignore replayStore access errors
      }

      // 2. Fetch forward K-lines from /api/klines without altering replayStore
      const tf = trade.timeframe || '5m';
      const closeSec = Math.floor(toMsTimestamp(trade.closeTime || trade.openTime) / 1000);
      if (typeof fetchKlines !== 'function') return;

      const col = await fetchKlines(trade.symbol, tf, closeSec, 'after', 2000);
      const futureBars = klinesToBars(col);
      if (!futureBars || futureBars.length === 0) {
        this.unresolvableSetAndForgetIds.add(trade.id);
        return;
      }

      const combinedMap = new Map<number, BarData>();
      for (const b of trade.barsSnapshot || []) {
        combinedMap.set(toMsTimestamp(b.time), b);
      }
      for (const b of futureBars) {
        combinedMap.set(toMsTimestamp(b.time), b);
      }
      const combinedBars = Array.from(combinedMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, b]) => b);

      const sfFetched = calculateSetAndForgetR(trade, combinedBars, {
        chartSymbol: trade.symbol,
        chartTimeframe: tf,
      });

      if (sfFetched.isResolved) {
        this.applyResolvedSetAndForget(trade.id, sfFetched);
      } else {
        this.unresolvableSetAndForgetIds.add(trade.id);
      }
    } catch {
      // Ignore network/offline errors gracefully
    } finally {
      this.resolvingSetAndForgetIds.delete(trade.id);
    }
  };

  resolvePendingSetAndForgetTrades = async (): Promise<void> => {
    const pending = this.state.tradeHistory.filter(
      (t) =>
        isTradeIntervened(t) &&
        typeof t.setAndForgetR !== 'number' &&
        typeof t.hypotheticalNetR !== 'number' &&
        (t.initialStopLossPrice || t.stopLossPrice || t.initialTakeProfitPrice || t.takeProfitPrice) &&
        !this.resolvingSetAndForgetIds.has(t.id) &&
        !this.unresolvableSetAndForgetIds.has(t.id)
    );
    if (pending.length === 0) return;

    const concurrency = 3;
    for (let i = 0; i < pending.length; i += concurrency) {
      const batch = pending.slice(i, i + concurrency);
      await Promise.all(batch.map((tr) => this.resolveSetAndForgetAsync(tr)));
    }
  };

  incrementTradeSvgExportCount = (tradeId: string): number => {
    let newCount = 0;
    this.setState((state) => {
      let found = false;
      const updatedHistory = state.tradeHistory.map((tr) => {
        if (tr.id === tradeId) {
          found = true;
          newCount = (tr.svgExportCount || 0) + 1;
          return {
            ...tr,
            svgExportCount: newCount,
          };
        }
        return tr;
      });
      if (!found) {
        return state;
      }
      return {
        tradeHistory: updatedHistory,
      };
    });

    apiIncrementTradeExportCount(tradeId).catch(() => {
      // silent failure does not block UI interaction
    });

    return newCount;
  };

  deleteTrade = async (
    tradeId: string,
    options?: { skipBackend?: boolean }
  ): Promise<void> => {
    this.pendingSyncTradeIds.delete(tradeId);
    this.setState((state) => {
      const targetTrade = state.tradeHistory.find((t) => t.id === tradeId);
      if (!targetTrade) return state;

      const updatedHistory = state.tradeHistory.filter((t) => t.id !== tradeId);
      const newRealizedPnL = updatedHistory.reduce((acc, t) => acc + (t.pnl || 0), 0);
      const newAccountBalance = (state.initialBalance ?? DEFAULT_INITIAL_BALANCE) + newRealizedPnL;

      return {
        tradeHistory: updatedHistory,
        realizedPnL: newRealizedPnL,
        accountBalance: newAccountBalance,
        unclassifiedTradeIds: state.unclassifiedTradeIds.filter((id) => id !== tradeId),
      };
    });

    if (!options?.skipBackend) {
      try {
        await deleteTradeApi(tradeId);
      } catch (err) {
        console.warn('Failed to delete trade from backend:', err);
      }
    }
  };

  toggleTradeStar = async (tradeId: string): Promise<boolean> => {
    let nextStarred = false;
    this.setState((state) => {
      const target = state.tradeHistory.find((t) => t.id === tradeId);
      if (!target) return state;
      nextStarred = !target.isStarred;
      return {
        tradeHistory: state.tradeHistory.map((t) =>
          t.id === tradeId ? { ...t, isStarred: nextStarred } : t
        ),
      };
    });

    try {
      await updateTradeNotesApi(tradeId, { is_starred: nextStarred });
    } catch (err) {
      console.warn('Failed to update is_starred on backend:', err);
    }
    return nextStarred;
  };
}

export const tradingStore = new TradingStore();

export type TradingStoreCombined = TradingState & {
  placeOrder: typeof tradingStore.placeOrder;
  cancelOrder: typeof tradingStore.cancelOrder;
  closePosition: typeof tradingStore.closePosition;
  updateOrderPrice: typeof tradingStore.updateOrderPrice;
  updateOrderTPSL: typeof tradingStore.updateOrderTPSL;
  toggleOrderSide: typeof tradingStore.toggleOrderSide;
  updatePositionTPSL: typeof tradingStore.updatePositionTPSL;
  cancelAllOrders: typeof tradingStore.cancelAllOrders;
  onPriceTick: typeof tradingStore.onPriceTick;
  updateTradeJournal: typeof tradingStore.updateTradeJournal;
  importTrade: typeof tradingStore.importTrade;
  incrementTradeSvgExportCount: typeof tradingStore.incrementTradeSvgExportCount;
  setRiskPercentage: typeof tradingStore.setRiskPercentage;
  setInitialBalance: typeof tradingStore.setInitialBalance;
  setOrderRiskPercentage: typeof tradingStore.setOrderRiskPercentage;
  cycleOrderRiskPercentage: typeof tradingStore.cycleOrderRiskPercentage;
  calculateRiskUnits: typeof tradingStore.calculateRiskUnits;
  calculateRiskDetails: typeof tradingStore.calculateRiskDetails;
  flushPersistedState: typeof flushPersistedState;
  hydrateFromBackend: typeof tradingStore.hydrateFromBackend;
  toggleDrawer: typeof tradingStore.toggleDrawer;
  resetAccount: typeof tradingStore.resetAccount;
  deleteTrade: typeof tradingStore.deleteTrade;
  toggleTradeStar: typeof tradingStore.toggleTradeStar;
  hasUnclassifiedTrade: typeof tradingStore.hasUnclassifiedTrade;
  peekNextUnclassifiedTrade: typeof tradingStore.peekNextUnclassifiedTrade;
  openTagModalForTrade: typeof tradingStore.openTagModalForTrade;
  closeTagModal: typeof tradingStore.closeTagModal;
  saveTradeTags: typeof tradingStore.saveTradeTags;
  skipTradeTag: typeof tradingStore.skipTradeTag;
  nextTradeNo: typeof tradingStore.nextTradeNo;
  nextOrderNo: typeof tradingStore.nextOrderNo;
  incrementBarsWatched: typeof tradingStore.incrementBarsWatched;
  resetBarsWatched: typeof tradingStore.resetBarsWatched;
  getState: typeof tradingStore.getState;
  subscribe: typeof tradingStore.subscribe;
  onTradeClosed: typeof tradingStore.onTradeClosed;
};

const TRADING_ACTIONS: Omit<TradingStoreCombined, keyof TradingState> = {
  incrementBarsWatched: (...args) => tradingStore.incrementBarsWatched(...args),
  resetBarsWatched: (...args) => tradingStore.resetBarsWatched(...args),
  placeOrder: (...args) => tradingStore.placeOrder(...args),
  cancelOrder: (...args) => tradingStore.cancelOrder(...args),
  closePosition: (...args) => tradingStore.closePosition(...args),
  updateOrderPrice: (...args) => tradingStore.updateOrderPrice(...args),
  updateOrderTPSL: (...args) => tradingStore.updateOrderTPSL(...args),
  toggleOrderSide: (...args) => tradingStore.toggleOrderSide(...args),
  updatePositionTPSL: (...args) => tradingStore.updatePositionTPSL(...args),
  cancelAllOrders: (...args) => tradingStore.cancelAllOrders(...args),
  onPriceTick: (...args) => tradingStore.onPriceTick(...args),
  updateTradeJournal: (...args) => tradingStore.updateTradeJournal(...args),
  importTrade: (...args) => tradingStore.importTrade(...args),
  incrementTradeSvgExportCount: (...args) => tradingStore.incrementTradeSvgExportCount(...args),
  setRiskPercentage: (...args) => tradingStore.setRiskPercentage(...args),
  setInitialBalance: (...args) => tradingStore.setInitialBalance(...args),
  setOrderRiskPercentage: (...args) => tradingStore.setOrderRiskPercentage(...args),
  cycleOrderRiskPercentage: (...args) => tradingStore.cycleOrderRiskPercentage(...args),
  calculateRiskUnits: (...args) => tradingStore.calculateRiskUnits(...args),
  calculateRiskDetails: (...args) => tradingStore.calculateRiskDetails(...args),
  flushPersistedState,
  hydrateFromBackend: (...args) => tradingStore.hydrateFromBackend(...args),
  toggleDrawer: (...args) => tradingStore.toggleDrawer(...args),
  resetAccount: (...args) => tradingStore.resetAccount(...args),
  deleteTrade: (...args) => tradingStore.deleteTrade(...args),
  toggleTradeStar: (...args) => tradingStore.toggleTradeStar(...args),
  hasUnclassifiedTrade: (...args) => tradingStore.hasUnclassifiedTrade(...args),
  peekNextUnclassifiedTrade: (...args) => tradingStore.peekNextUnclassifiedTrade(...args),
  openTagModalForTrade: (...args) => tradingStore.openTagModalForTrade(...args),
  closeTagModal: (...args) => tradingStore.closeTagModal(...args),
  saveTradeTags: (...args) => tradingStore.saveTradeTags(...args),
  skipTradeTag: (...args) => tradingStore.skipTradeTag(...args),
  nextTradeNo: (...args) => tradingStore.nextTradeNo(...args),
  nextOrderNo: (...args) => tradingStore.nextOrderNo(...args),
  getState: (...args) => tradingStore.getState(...args),
  subscribe: (...args) => tradingStore.subscribe(...args),
  onTradeClosed: (...args) => tradingStore.onTradeClosed(...args),
};

let _cachedRawState: TradingState | null = null;
let _cachedCombined: TradingStoreCombined | null = null;

function getCombinedSnapshot(): TradingStoreCombined {
  const raw = tradingStore.getState();
  if (raw !== _cachedRawState || _cachedCombined === null) {
    _cachedRawState = raw;
    _cachedCombined = { ...raw, ...TRADING_ACTIONS };
  }
  return _cachedCombined;
}

export function useTradingStore<T = TradingStoreCombined>(
  selector?: (state: TradingStoreCombined) => T
): T {
  const selectorRef = useRef(selector);
  selectorRef.current = selector;

  const getSelected = () => {
    const combined = getCombinedSnapshot();
    return selectorRef.current
      ? selectorRef.current(combined)
      : (combined as unknown as T);
  };

  return useSyncExternalStore(tradingStore.subscribe, getSelected, getSelected);
}
