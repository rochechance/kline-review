import { fetchStaticBars, fetchStaticKlines, fetchStaticSymbols } from './staticMarketData';

export interface SymbolInfo {
  symbol: string;
  resolutions: string[];
  min_ts?: number;
  max_ts?: number;
  total_bars?: number;
}

export interface BarData {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ColumnarKlines {
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
}

export interface FetchBarsOptions {
  start?: number;
  end?: number;
  limit?: number;
  centerTime?: number;
  before?: number;
  after?: number;
}

export interface TradeEventPayload {
  timestamp: number;
  action: string;
  price?: number;
  old_price?: number;
  new_price?: number;
  units?: number;
  note?: string;
}

export interface TradeRecordPayload {
  id: string;
  trade_no?: string;
  symbol: string;
  side: 'long' | 'short';
  entry_price: number;
  exit_price: number;
  units: number;
  take_profit_price?: number;
  stop_loss_price?: number;
  initial_take_profit_price?: number;
  initial_stop_loss_price?: number;
  set_and_forget_r?: number;
  intervention_delta_r?: number;
  pnl: number;
  pnl_percent: number;
  commission?: number;
  slippage?: number;
  open_time: number;
  close_time: number;
  pattern?: string;
  notes_context?: string;
  notes_execution?: string;
  notes_review?: string;
  events?: TradeEventPayload[];
  bars_snapshot?: BarData[];
  timeframe?: string;
  start_bar_number?: number;
  exit_bar_number?: number;
  trade_type?: string;
  tags?: string[];
  svg_content?: string;
  risk_percentage?: number;
  risk_amount?: number;
  net_r?: number;
  mae_r?: number;
  mfe_r?: number;
  is_starred?: boolean;
  is_early_exit?: boolean;
  early_exit_category?: string;
  hypothetical_net_r?: number;
  intervention_net_r?: number;
  trade_seq?: number;
  batch_id?: string;
  execution_mode?: 'manual' | 'jump_to_exit' | string;
  svg_export_count?: number;
  bars_before_entry?: number;
  barsBeforeEntry?: number;
  created_at?: string;
  updated_at?: string;
}

export interface TradeRecordPatch {
  trade_no?: string;
  pattern?: string;
  tags?: string[];
  timeframe?: string;
  start_bar_number?: number;
  exit_bar_number?: number;
  bars_before_entry?: number;
  barsBeforeEntry?: number;
  trade_type?: string;
  notes_context?: string;
  notes_execution?: string;
  notes_review?: string;
  risk_percentage?: number;
  risk_amount?: number;
  net_r?: number;
  mae_r?: number;
  mfe_r?: number;
  is_starred?: boolean;
  is_early_exit?: boolean;
  early_exit_category?: string;
  hypothetical_net_r?: number;
  intervention_net_r?: number;
  initial_take_profit_price?: number;
  initial_stop_loss_price?: number;
  set_and_forget_r?: number;
  intervention_delta_r?: number;
  trade_seq?: number;
  batch_id?: string;
  execution_mode?: 'manual' | 'jump_to_exit' | string;
  svg_export_count?: number;
}

export function isStaticMode(): boolean {
  const flag = import.meta.env?.VITE_STATIC_MODE;
  if (flag === 'true' || flag === true) return true;
  if (flag === 'false' || flag === false) return false;

  const apiBase = import.meta.env?.VITE_API_BASE_URL;
  if (!apiBase && typeof window !== 'undefined') {
    const host = window.location?.hostname || '';
    const proto = window.location?.protocol || '';
    if (host.endsWith('.github.io') || proto === 'file:') {
      return true;
    }
  }
  return false;
}

const getApiBase = (override?: string): string => {
  if (override !== undefined) return override;
  // If Vite env VITE_API_BASE_URL is provided, use it, otherwise default to empty string (relative)
  return (import.meta.env?.VITE_API_BASE_URL as string) || '';
};

export async function healthCheck(baseUrl?: string): Promise<{ status: string }> {
  if (baseUrl === undefined && isStaticMode()) {
    return { status: 'ok' };
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/health`);
  if (!res.ok) {
    throw new Error(`Health check failed: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchSymbols(baseUrl?: string): Promise<SymbolInfo[]> {
  if (baseUrl === undefined && isStaticMode()) {
    return fetchStaticSymbols();
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/symbols`);
  if (!res.ok) {
    throw new Error(`Failed to fetch symbols: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchKlines(
  symbol: string,
  tf: string = '5m',
  cursorTs?: number,
  direction: 'before' | 'after' = 'before',
  limit: number = 500,
  signal?: AbortSignal,
  baseUrl?: string
): Promise<ColumnarKlines> {
  if (baseUrl === undefined && isStaticMode()) {
    return fetchStaticKlines(symbol, tf, cursorTs, direction, limit, signal);
  }
  const base = getApiBase(baseUrl);
  const params = new URLSearchParams({
    symbol,
    tf,
    direction,
    limit: String(limit),
  });
  if (cursorTs !== undefined && cursorTs !== null && Number.isFinite(cursorTs)) {
    params.set('cursor_ts', String(Math.floor(cursorTs)));
  }

  const url = `${base}/api/klines?${params.toString()}`;
  const init: RequestInit = signal ? { signal } : {};
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err: any) {
    if (signal?.aborted) {
      throw err;
    }
    if (err?.name === 'TypeError' && String(err?.message).includes('AbortSignal')) {
      res = await fetch(url);
    } else {
      throw err;
    }
  }
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to fetch klines for ${symbol} (${tf}): ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.json();
}

export function klinesToBars(data: ColumnarKlines): BarData[] {
  if (!data || !data.t) return [];
  const count = data.t.length;
  const bars: BarData[] = new Array(count);
  for (let i = 0; i < count; i++) {
    bars[i] = {
      time: data.t[i],
      open: data.o[i],
      high: data.h[i],
      low: data.l[i],
      close: data.c[i],
      volume: data.v ? data.v[i] : 0,
    };
  }
  return bars;
}

export async function fetchBars(
  symbol: string,
  resolution: string = '5m',
  baseUrl?: string,
  options?: FetchBarsOptions
): Promise<BarData[]> {
  if (baseUrl === undefined && isStaticMode()) {
    return fetchStaticBars(symbol, resolution, options);
  }
  const base = getApiBase(baseUrl);
  const params = new URLSearchParams({
    symbol,
    resolution,
  });
  if (options?.start !== undefined && Number.isFinite(options.start)) params.set('start', String(Math.floor(options.start)));
  if (options?.end !== undefined && Number.isFinite(options.end)) params.set('end', String(Math.floor(options.end)));
  if (options?.limit !== undefined && Number.isFinite(options.limit)) params.set('limit', String(Math.floor(options.limit)));
  if (options?.centerTime !== undefined && Number.isFinite(options.centerTime)) params.set('center_time', String(Math.floor(options.centerTime)));
  if (options?.before !== undefined && Number.isFinite(options.before)) params.set('before', String(Math.floor(options.before)));
  if (options?.after !== undefined && Number.isFinite(options.after)) params.set('after', String(Math.floor(options.after)));

  const url = `${base}/api/bars?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to fetch bars for ${symbol} (${resolution}): ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.json();
}

export async function fetchTrades(
  symbol?: string,
  baseUrl?: string
): Promise<TradeRecordPayload[]> {
  if (baseUrl === undefined && isStaticMode()) {
    return [];
  }
  const base = getApiBase(baseUrl);
  const url = symbol
    ? `${base}/api/trades?symbol=${encodeURIComponent(symbol)}`
    : `${base}/api/trades`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch trades: ${res.statusText}`);
  }
  return res.json();
}

export async function persistTrade(
  payload: TradeRecordPayload,
  baseUrl?: string
): Promise<TradeRecordPayload> {
  if (baseUrl === undefined && isStaticMode()) {
    return payload;
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/trades`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to persist trade: ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.json();
}

export async function updateTradeNotesApi(
  tradeId: string,
  patch: TradeRecordPatch,
  baseUrl?: string
): Promise<TradeRecordPayload> {
  if (baseUrl === undefined && isStaticMode()) {
    return {
      id: tradeId,
      symbol: '',
      side: 'long',
      entry_price: 0,
      exit_price: 0,
      units: 0,
      pnl: 0,
      pnl_percent: 0,
      open_time: 0,
      close_time: 0,
      ...patch,
    };
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/trades/${encodeURIComponent(tradeId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to update trade notes: ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.json();
}

export async function fetchTradeById(
  tradeId: string,
  baseUrl?: string
): Promise<TradeRecordPayload> {
  if (baseUrl === undefined && isStaticMode()) {
    throw new Error(`Static mode: trade ${tradeId} is only stored locally`);
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/trades/${encodeURIComponent(tradeId)}`);
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to fetch trade ${tradeId}: ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.json();
}

export async function fetchTradeSvg(
  tradeId: string,
  baseUrl?: string
): Promise<string> {
  if (baseUrl === undefined && isStaticMode()) {
    return '';
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/trades/${encodeURIComponent(tradeId)}/svg`);
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to fetch trade SVG ${tradeId}: ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.text();
}

export async function deleteTradeApi(tradeId: string, baseUrl?: string): Promise<{ deleted: boolean; id: string }> {
  if (baseUrl === undefined && isStaticMode()) {
    return { deleted: true, id: tradeId };
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/trades/${encodeURIComponent(tradeId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to delete trade: ${res.statusText}`);
  }
  return res.json();
}

export async function clearAllTrades(
  initialBalance?: number,
  baseUrl?: string
): Promise<{ deleted: boolean; count: number; reset_timestamp?: number }> {
  if (baseUrl === undefined && isStaticMode()) {
    return { deleted: true, count: 0 };
  }
  const base = getApiBase(baseUrl);
  const query =
    typeof initialBalance === 'number' && Number.isFinite(initialBalance) && initialBalance > 0
      ? `?initial_balance=${encodeURIComponent(String(initialBalance))}`
      : '';
  const res = await fetch(`${base}/api/trades${query}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to clear all trades: ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.json();
}

export async function incrementTradeExportCount(
  tradeId: string,
  baseUrl?: string
): Promise<{ trade_id: string; svg_export_count: number }> {
  if (baseUrl === undefined && isStaticMode()) {
    return { trade_id: tradeId, svg_export_count: 1 };
  }
  const base = getApiBase(baseUrl);
  const res = await fetch(`${base}/api/trades/${encodeURIComponent(tradeId)}/export-count`, {
    method: 'POST',
  });
  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`Failed to increment trade export count: ${res.status} ${res.statusText} ${errorBody}`.trim());
  }
  return res.json();
}
