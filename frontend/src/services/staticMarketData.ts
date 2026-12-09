import { parquetRead } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import type { BarData, ColumnarKlines, FetchBarsOptions, SymbolInfo } from './api';

const TF_SECONDS: Record<string, number> = {
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '2h': 7200,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

const TF_ALIASES: Record<string, string> = {
  '5': '5m',
  '5min': '5m',
  '15': '15m',
  '15min': '15m',
  '30': '30m',
  '30min': '30m',
  '60': '1h',
  '60m': '1h',
  '60min': '1h',
  '120': '2h',
  '120m': '2h',
  '240': '4h',
  '240m': '4h',
  d: '1d',
  day: '1d',
  w: '1w',
  week: '1w',
};

const SYMBOL_ALIASES: Record<string, string> = {
  BTC: 'BTCUSDT',
  ETH: 'ETHUSDT',
  MES: 'ES',
  MNQ: 'NQ',
  MYM: 'YM',
  GER30: 'DEUIDXEUR',
  GER40: 'DEUIDXEUR',
  DAX: 'DEUIDXEUR',
  SPX500: 'ES',
  SPX: 'ES',
  US500: 'ES',
  NI225: 'JP225',
  N225: 'JP225',
  NKD: 'JP225',
};

const EXCLUDED_SYMBOLS = new Set(['ZN', 'ZB', 'ZF', 'ZT', 'TN', 'UB']);

let cachedSymbols: SymbolInfo[] | null = null;
let cachedSymbolsByName: Map<string, SymbolInfo> | null = null;
let inFlightSymbolsPromise: Promise<SymbolInfo[]> | null = null;

const barsCache = new Map<string, ColumnarKlines>();
const inFlightParquetLoads = new Map<string, Promise<ColumnarKlines>>();

export function resetStaticMarketDataCache(): void {
  cachedSymbols = null;
  cachedSymbolsByName = null;
  inFlightSymbolsPromise = null;
  barsCache.clear();
  inFlightParquetLoads.clear();
}

function getDataBaseUrl(): string {
  const base = (import.meta.env?.BASE_URL as string | undefined) || './';
  return base.endsWith('/') ? base : `${base}/`;
}

export function normalizeStaticTimeframe(rawTf: string): { tf: string; bucketSeconds: number } {
  const trimmed = rawTf.trim().toLowerCase();
  const mapped = TF_ALIASES[trimmed] ?? trimmed;
  const bucketSeconds = TF_SECONDS[mapped];
  if (!bucketSeconds) {
    throw new Error(`Unsupported timeframe '${rawTf}'. Supported: ${Object.keys(TF_SECONDS).join(', ')}`);
  }
  return { tf: mapped, bucketSeconds };
}

function normalizeTimestamp(raw: unknown): number {
  const num = typeof raw === 'bigint' ? Number(raw) : Number(raw);
  if (!Number.isFinite(num)) return NaN;
  if (Math.abs(num) > 1e11) {
    return Math.floor(num / 1000);
  }
  return Math.floor(num);
}

/**
 * Decode an ArrayBuffer of a 5m OHLCV Parquet file into sorted ascending ColumnarKlines.
 */
export async function decodeParquetBuffer(arrayBuffer: ArrayBuffer | Uint8Array): Promise<ColumnarKlines> {
  const fileBuffer: ArrayBuffer =
    arrayBuffer instanceof ArrayBuffer
      ? arrayBuffer
      : new Uint8Array(arrayBuffer).slice().buffer;
  const rawRows: unknown[][] = [];
  await parquetRead({
    file: fileBuffer,
    compressors,
    columns: ['ts', 'open', 'high', 'low', 'close', 'volume'],
    onComplete: (rows) => {
      for (let i = 0; i < rows.length; i++) {
        rawRows.push(rows[i]);
      }
    },
  });

  const n = rawRows.length;
  const t: number[] = [];
  const o: number[] = [];
  const h: number[] = [];
  const l: number[] = [];
  const c: number[] = [];
  const v: number[] = [];

  let prevTs = -Infinity;
  let isStrictlySorted = true;

  for (let i = 0; i < n; i++) {
    const row = rawRows[i];
    const ts = normalizeTimestamp(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5] ?? 0);

    if (
      !Number.isFinite(ts) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(volume)
    ) {
      continue;
    }

    if (ts <= prevTs) {
      isStrictlySorted = false;
    }
    prevTs = ts;

    t.push(ts);
    o.push(open);
    h.push(high);
    l.push(low);
    c.push(close);
    v.push(volume);
  }

  if (isStrictlySorted || t.length <= 1) {
    return { t, o, h, l, c, v };
  }

  // Sort ascending and deduplicate keeping last row per timestamp
  const indices = Array.from({ length: t.length }, (_, idx) => idx);
  indices.sort((a, b) => (t[a] !== t[b] ? t[a] - t[b] : a - b));

  const outT: number[] = [];
  const outO: number[] = [];
  const outH: number[] = [];
  const outL: number[] = [];
  const outC: number[] = [];
  const outV: number[] = [];

  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    const ts = t[idx];
    if (outT.length > 0 && outT[outT.length - 1] === ts) {
      const last = outT.length - 1;
      outO[last] = o[idx];
      outH[last] = h[idx];
      outL[last] = l[idx];
      outC[last] = c[idx];
      outV[last] = v[idx];
    } else {
      outT.push(ts);
      outO.push(o[idx]);
      outH.push(h[idx]);
      outL.push(l[idx]);
      outC.push(c[idx]);
      outV.push(v[idx]);
    }
  }

  return { t: outT, o: outO, h: outH, l: outL, c: outC, v: outV };
}

/** First index i where arr[i] >= target (arr must be sorted ascending). */
function lowerBound(arr: number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index i where arr[i] > target (arr must be sorted ascending). */
function upperBound(arr: number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function bucketOf(ts: number, bucketSeconds: number): number {
  const rem = ts % bucketSeconds;
  return rem >= 0 ? ts - rem : ts - (rem + bucketSeconds);
}

/**
 * Resample a contiguous slice [startIdx, endIdx) of sorted 5m ColumnarKlines
 * into target bucketSeconds using epoch-aligned OHLCV aggregation.
 */
export function resampleColumnarSlice(
  data: ColumnarKlines,
  bucketSeconds: number,
  startIdx: number = 0,
  endIdx: number = data.t.length
): ColumnarKlines {
  const lo = Math.max(0, startIdx);
  const hi = Math.min(data.t.length, endIdx);
  if (lo >= hi) {
    return { t: [], o: [], h: [], l: [], c: [], v: [] };
  }

  if (bucketSeconds <= 300) {
    return {
      t: data.t.slice(lo, hi),
      o: data.o.slice(lo, hi),
      h: data.h.slice(lo, hi),
      l: data.l.slice(lo, hi),
      c: data.c.slice(lo, hi),
      v: data.v.slice(lo, hi),
    };
  }

  const outT: number[] = [];
  const outO: number[] = [];
  const outH: number[] = [];
  const outL: number[] = [];
  const outC: number[] = [];
  const outV: number[] = [];

  let currentBucket = -1;
  let curO = 0;
  let curH = 0;
  let curL = 0;
  let curC = 0;
  let curV = 0;

  for (let i = lo; i < hi; i++) {
    const ts = data.t[i];
    const b = bucketOf(ts, bucketSeconds);
    if (b !== currentBucket) {
      if (currentBucket !== -1) {
        outT.push(currentBucket);
        outO.push(curO);
        outH.push(curH);
        outL.push(curL);
        outC.push(curC);
        outV.push(curV);
      }
      currentBucket = b;
      curO = data.o[i];
      curH = data.h[i];
      curL = data.l[i];
      curC = data.c[i];
      curV = data.v[i];
    } else {
      if (data.h[i] > curH) curH = data.h[i];
      if (data.l[i] < curL) curL = data.l[i];
      curC = data.c[i];
      curV += data.v[i];
    }
  }

  if (currentBucket !== -1) {
    outT.push(currentBucket);
    outO.push(curO);
    outH.push(curH);
    outL.push(curL);
    outC.push(curC);
    outV.push(curV);
  }

  return { t: outT, o: outO, h: outH, l: outL, c: outC, v: outV };
}

export async function fetchStaticSymbols(signal?: AbortSignal): Promise<SymbolInfo[]> {
  if (cachedSymbols) return cachedSymbols;
  if (inFlightSymbolsPromise) return inFlightSymbolsPromise;

  const base = getDataBaseUrl();
  const url = `${base}data/symbols.json`;

  inFlightSymbolsPromise = (async () => {
    try {
      const res = await fetch(url, signal ? { signal } : undefined);
      if (!res.ok) {
        throw new Error(`Failed to fetch static symbols manifest: ${res.status} ${res.statusText}`);
      }
      const list = (await res.json()) as SymbolInfo[];
      const map = new Map<string, SymbolInfo>();
      for (const item of list) {
        const key = item.symbol.replace(/[^A-Za-z0-9_]/g, '').toUpperCase();
        map.set(key, item);
      }
      cachedSymbols = list;
      cachedSymbolsByName = map;
      return list;
    } finally {
      inFlightSymbolsPromise = null;
    }
  })();

  return inFlightSymbolsPromise;
}

async function resolveStaticSymbol(rawSymbol: string): Promise<SymbolInfo> {
  if (!rawSymbol) {
    throw new Error('Symbol must not be empty');
  }
  const clean = rawSymbol.replace(/[^A-Za-z0-9_]/g, '').toUpperCase();
  if (!clean || EXCLUDED_SYMBOLS.has(clean)) {
    throw new Error(`Symbol '${rawSymbol}' not found in static market repository`);
  }

  await fetchStaticSymbols();
  const map = cachedSymbolsByName!;
  if (map.has(clean)) {
    return map.get(clean)!;
  }
  const aliased = SYMBOL_ALIASES[clean];
  if (aliased && map.has(aliased)) {
    return map.get(aliased)!;
  }
  throw new Error(`Symbol '${rawSymbol}' not found in static market repository`);
}

async function loadSymbolData(rawSymbol: string): Promise<{ meta: SymbolInfo; data: ColumnarKlines }> {
  const meta = await resolveStaticSymbol(rawSymbol);
  const sym = meta.symbol.toUpperCase();

  const cached = barsCache.get(sym);
  if (cached) {
    return { meta, data: cached };
  }

  let promise = inFlightParquetLoads.get(sym);
  if (!promise) {
    const base = getDataBaseUrl();
    const url = `${base}data/parquet/${encodeURIComponent(sym)}.parquet`;
    promise = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Failed to fetch parquet for ${sym}: ${res.status} ${res.statusText}`);
        }
        const ab = await res.arrayBuffer();
        const decoded = await decodeParquetBuffer(ab);
        barsCache.set(sym, decoded);
        return decoded;
      } finally {
        inFlightParquetLoads.delete(sym);
      }
    })();
    inFlightParquetLoads.set(sym, promise);
  }

  const data = await promise;
  return { meta, data };
}

/**
 * Query columnar OHLCV klines from cached Parquet data, matching /api/klines semantics.
 */
export function queryColumnarFromBars(
  data: ColumnarKlines,
  tf: string,
  cursorTs: number | undefined,
  direction: 'before' | 'after',
  limit: number,
  maxLimit: number = 2000,
  meta?: { min_ts?: number; max_ts?: number }
): ColumnarKlines {
  const { bucketSeconds } = normalizeStaticTimeframe(tf);
  const effLimit = Math.max(1, Math.min(Math.floor(limit), maxLimit));

  if (data.t.length === 0) {
    return { t: [], o: [], h: [], l: [], c: [], v: [] };
  }

  let effCursor: number;
  if (cursorTs === undefined || cursorTs === null || !Number.isFinite(cursorTs)) {
    const minT = meta?.min_ts ?? data.t[0];
    const maxT = meta?.max_ts ?? data.t[data.t.length - 1];
    const midpoint = minT + Math.floor((maxT - minT) / 2);
    effCursor = bucketOf(midpoint, bucketSeconds);
  } else {
    effCursor = Math.floor(cursorTs);
  }

  const cursorBucket = bucketOf(effCursor, bucketSeconds);

  if (direction === 'before') {
    // Anti-lookahead: include only base bars with ts <= effCursor
    const endIdx = upperBound(data.t, effCursor);
    if (endIdx <= 0) {
      return { t: [], o: [], h: [], l: [], c: [], v: [] };
    }

    if (bucketSeconds <= 300) {
      const startIdx = Math.max(0, endIdx - effLimit);
      return {
        t: data.t.slice(startIdx, endIdx),
        o: data.o.slice(startIdx, endIdx),
        h: data.h.slice(startIdx, endIdx),
        l: data.l.slice(startIdx, endIdx),
        c: data.c.slice(startIdx, endIdx),
        v: data.v.slice(startIdx, endIdx),
      };
    }

    // Aggregate backwards until `effLimit` distinct buckets are collected
    const revT: number[] = [];
    const revO: number[] = [];
    const revH: number[] = [];
    const revL: number[] = [];
    const revC: number[] = [];
    const revV: number[] = [];

    let currentBucket = -1;
    let curO = 0;
    let curH = 0;
    let curL = 0;
    let curC = 0;
    let curV = 0;

    for (let i = endIdx - 1; i >= 0; i--) {
      const ts = data.t[i];
      const b = bucketOf(ts, bucketSeconds);
      if (b !== currentBucket) {
        if (currentBucket !== -1) {
          revT.push(currentBucket);
          revO.push(curO);
          revH.push(curH);
          revL.push(curL);
          revC.push(curC);
          revV.push(curV);
          if (revT.length >= effLimit) {
            currentBucket = -1;
            break;
          }
        }
        currentBucket = b;
        // Walking backwards: first seen is latest (close), last seen is earliest (open)
        curC = data.c[i];
        curO = data.o[i];
        curH = data.h[i];
        curL = data.l[i];
        curV = data.v[i];
      } else {
        curO = data.o[i];
        if (data.h[i] > curH) curH = data.h[i];
        if (data.l[i] < curL) curL = data.l[i];
        curV += data.v[i];
      }
    }

    if (currentBucket !== -1 && revT.length < effLimit) {
      revT.push(currentBucket);
      revO.push(curO);
      revH.push(curH);
      revL.push(curL);
      revC.push(curC);
      revV.push(curV);
    }

    revT.reverse();
    revO.reverse();
    revH.reverse();
    revL.reverse();
    revC.reverse();
    revV.reverse();

    return { t: revT, o: revO, h: revH, l: revL, c: revC, v: revV };
  }

  // direction === 'after'
  const nextBucketTs = cursorBucket + bucketSeconds;
  let nextStartTs = nextBucketTs;
  if (effCursor < nextBucketTs - 1) {
    const remIdx = upperBound(data.t, effCursor);
    if (remIdx < data.t.length && data.t[remIdx] < nextBucketTs) {
      nextStartTs = cursorBucket;
    }
  }

  const startIdx = lowerBound(data.t, nextStartTs);
  if (startIdx >= data.t.length) {
    return { t: [], o: [], h: [], l: [], c: [], v: [] };
  }

  if (bucketSeconds <= 300) {
    const endIdx = Math.min(data.t.length, startIdx + effLimit);
    return {
      t: data.t.slice(startIdx, endIdx),
      o: data.o.slice(startIdx, endIdx),
      h: data.h.slice(startIdx, endIdx),
      l: data.l.slice(startIdx, endIdx),
      c: data.c.slice(startIdx, endIdx),
      v: data.v.slice(startIdx, endIdx),
    };
  }

  const outT: number[] = [];
  const outO: number[] = [];
  const outH: number[] = [];
  const outL: number[] = [];
  const outC: number[] = [];
  const outV: number[] = [];

  let currentBucket = -1;
  let curO = 0;
  let curH = 0;
  let curL = 0;
  let curC = 0;
  let curV = 0;

  for (let i = startIdx; i < data.t.length; i++) {
    const ts = data.t[i];
    const b = bucketOf(ts, bucketSeconds);
    if (b !== currentBucket) {
      if (currentBucket !== -1) {
        outT.push(currentBucket);
        outO.push(curO);
        outH.push(curH);
        outL.push(curL);
        outC.push(curC);
        outV.push(curV);
        if (outT.length >= effLimit) {
          currentBucket = -1;
          break;
        }
      }
      currentBucket = b;
      curO = data.o[i];
      curH = data.h[i];
      curL = data.l[i];
      curC = data.c[i];
      curV = data.v[i];
    } else {
      if (data.h[i] > curH) curH = data.h[i];
      if (data.l[i] < curL) curL = data.l[i];
      curC = data.c[i];
      curV += data.v[i];
    }
  }

  if (currentBucket !== -1 && outT.length < effLimit) {
    outT.push(currentBucket);
    outO.push(curO);
    outH.push(curH);
    outL.push(curL);
    outC.push(curC);
    outV.push(curV);
  }

  return { t: outT, o: outO, h: outH, l: outL, c: outC, v: outV };
}

export async function fetchStaticKlines(
  symbol: string,
  tf: string = '5m',
  cursorTs?: number,
  direction: 'before' | 'after' = 'before',
  limit: number = 500,
  signal?: AbortSignal
): Promise<ColumnarKlines> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const { meta, data } = await loadSymbolData(symbol);
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  return queryColumnarFromBars(data, tf, cursorTs, direction, limit, 2000, meta);
}

function columnarToBarArray(col: ColumnarKlines): BarData[] {
  const len = col.t.length;
  const bars: BarData[] = new Array(len);
  for (let i = 0; i < len; i++) {
    bars[i] = {
      time: col.t[i],
      open: col.o[i],
      high: col.h[i],
      low: col.l[i],
      close: col.c[i],
      volume: col.v[i],
    };
  }
  return bars;
}

export async function fetchStaticBars(
  symbol: string,
  resolution: string = '5m',
  options?: FetchBarsOptions
): Promise<BarData[]> {
  const { meta, data } = await loadSymbolData(symbol);
  const { bucketSeconds } = normalizeStaticTimeframe(resolution);

  const centerTime = options?.centerTime;
  const before = options?.before;
  const after = options?.after;
  const start = options?.start;
  const end = options?.end;
  const limit = options?.limit;

  if (centerTime !== undefined && Number.isFinite(centerTime)) {
    const bars: BarData[] = [];
    const effBefore = before === undefined && after === undefined ? 500 : Math.max(0, before || 0);
    const effAfter = before === undefined && after === undefined ? 500 : Math.max(0, after || 0);
    const includeAnchor = effBefore > 0 || effAfter === 0;

    if (includeAnchor) {
      const colBefore = queryColumnarFromBars(
        data,
        resolution,
        Math.floor(centerTime),
        'before',
        effBefore + 1,
        5000,
        meta
      );
      bars.push(...columnarToBarArray(colBefore));
    }

    if (effAfter > 0) {
      const colAfter = queryColumnarFromBars(
        data,
        resolution,
        Math.floor(centerTime),
        'after',
        effAfter + (bars.length > 0 ? 1 : 0),
        5000,
        meta
      );
      const afterBars = columnarToBarArray(colAfter);
      if (bars.length > 0 && afterBars.length > 0 && bars[bars.length - 1].time === afterBars[0].time) {
        bars[bars.length - 1] = afterBars[0];
        bars.push(...afterBars.slice(1, 1 + effAfter));
      } else {
        bars.push(...afterBars.slice(0, effAfter));
      }
    }

    if (limit !== undefined && limit > 0 && bars.length > limit) {
      return bars.slice(0, limit);
    }
    return bars;
  }

  const effLimit = Math.max(
    1,
    Math.min(
      Math.floor(limit !== undefined ? limit : start !== undefined && end !== undefined ? 5000 : 500),
      5000
    )
  );

  if (start === undefined && end === undefined) {
    const col = queryColumnarFromBars(data, resolution, meta.max_ts, 'before', effLimit, 5000, meta);
    return columnarToBarArray(col);
  }

  if (end !== undefined && start === undefined) {
    const col = queryColumnarFromBars(data, resolution, Math.floor(end), 'before', effLimit, 5000, meta);
    return columnarToBarArray(col);
  }

  const startBucket = bucketOf(Math.floor(start!), bucketSeconds);
  const startIdx = lowerBound(data.t, startBucket);
  const endIdx = end !== undefined ? upperBound(data.t, Math.floor(end)) : data.t.length;
  const resampled = resampleColumnarSlice(data, bucketSeconds, startIdx, endIdx);

  if (resampled.t.length > effLimit) {
    return columnarToBarArray({
      t: resampled.t.slice(0, effLimit),
      o: resampled.o.slice(0, effLimit),
      h: resampled.h.slice(0, effLimit),
      l: resampled.l.slice(0, effLimit),
      c: resampled.c.slice(0, effLimit),
      v: resampled.v.slice(0, effLimit),
    });
  }

  return columnarToBarArray(resampled);
}
