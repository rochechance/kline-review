/**
 * Utilities for symbol-specific financial math, tick sizes, multipliers, and sizing.
 */

export interface SymbolConfig {
  tickSize: number;
  decimals: number;
  priceStep: number;
}

const DEFAULT_SYMBOL_CONFIG: SymbolConfig = {
  tickSize: 0.25,
  decimals: 2,
  priceStep: 0.25,
};

export const SYMBOL_CONFIG_MAP: Record<string, SymbolConfig> = {
  // Forex
  EURUSD: { tickSize: 0.0001, decimals: 5, priceStep: 0.0001 },
  GBPUSD: { tickSize: 0.0001, decimals: 5, priceStep: 0.0001 },
  AUDUSD: { tickSize: 0.0001, decimals: 5, priceStep: 0.0001 },
  USDJPY: { tickSize: 0.01, decimals: 3, priceStep: 0.01 },

  // Commodities
  NG: { tickSize: 0.001, decimals: 3, priceStep: 0.001 },
  CL: { tickSize: 0.01, decimals: 2, priceStep: 0.01 },
  XAUUSD: { tickSize: 0.01, decimals: 2, priceStep: 0.1 },
  XAGUSD: { tickSize: 0.005, decimals: 3, priceStep: 0.01 },

  // Crypto
  BTCUSDT: { tickSize: 0.1, decimals: 2, priceStep: 1.0 },
  BTC: { tickSize: 0.1, decimals: 2, priceStep: 1.0 },
  ETHUSDT: { tickSize: 0.01, decimals: 2, priceStep: 0.1 },
  ETH: { tickSize: 0.01, decimals: 2, priceStep: 0.1 },

  // Equity Index & Futures
  ES: { tickSize: 0.25, decimals: 2, priceStep: 0.25 },
  MES: { tickSize: 0.25, decimals: 2, priceStep: 0.25 },
  NQ: { tickSize: 0.25, decimals: 2, priceStep: 0.25 },
  MNQ: { tickSize: 0.25, decimals: 2, priceStep: 0.25 },
  YM: { tickSize: 1.0, decimals: 0, priceStep: 1.0 },
  MYM: { tickSize: 1.0, decimals: 0, priceStep: 1.0 },
  RTY: { tickSize: 0.1, decimals: 1, priceStep: 0.1 },
  M2K: { tickSize: 0.1, decimals: 1, priceStep: 0.1 },
  DEUIDXEUR: { tickSize: 0.5, decimals: 1, priceStep: 0.5 },
  GER30: { tickSize: 0.5, decimals: 1, priceStep: 0.5 },
  GER40: { tickSize: 0.5, decimals: 1, priceStep: 0.5 },
  SPX500: { tickSize: 0.25, decimals: 2, priceStep: 0.25 },
  SPX: { tickSize: 0.25, decimals: 2, priceStep: 0.25 },
  JP225: { tickSize: 5.0, decimals: 0, priceStep: 5.0 },
  NI225: { tickSize: 5.0, decimals: 0, priceStep: 5.0 },
  EUSIDXEUR: { tickSize: 1.0, decimals: 0, priceStep: 1.0 },
  FDAX: { tickSize: 0.5, decimals: 1, priceStep: 0.5 },
  FESX: { tickSize: 1.0, decimals: 0, priceStep: 1.0 },
};

const FUTURES_ROOTS = [
  'MES', 'ES', 'MNQ', 'NQ', 'MYM', 'YM', 'M2K', 'RTY',
  'CL', 'GC', 'NG', 'SI', 'DEUIDXEUR', 'GER30', 'GER40', 'SPX500', 'SPX', 'JP225', 'NI225', 'EUSIDXEUR', 'FDAX', 'FESX',
];

/**
 * Match a futures root strictly: exact match or followed by a contract suffix
 * (e.g. "ES", "ES1", "ESZ24", "CLF2025"), avoiding false positives on unrelated
 * equities/tokens like "EST", "CLX", "SIA", "NGR".
 */
function matchesFuturesRoot(clean: string, root: string): boolean {
  if (clean === root) return true;
  if (!clean.startsWith(root)) return false;
  const rest = clean.slice(root.length);
  // Continuous contract digit (e.g. ES1, MES1) or CME month code + 1-4 digits (e.g. ESH25, CLZ2024)
  return /^[0-9]+$/.test(rest) || /^[FGHJKMNQUVXZ][0-9]{1,4}$/.test(rest);
}

export function isFuturesSymbol(symbol?: string): boolean {
  if (!symbol) return false;
  const upper = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return FUTURES_ROOTS.some((root) => matchesFuturesRoot(upper, root));
}

export function formatOrderContractSymbol(symbol: string): string {
  if (!symbol) return '';
  const upper = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (
    upper.endsWith('USDT') ||
    upper.endsWith('USD') ||
    upper.endsWith('JPY') ||
    upper.endsWith('EUR') ||
    isFuturesSymbol(upper) ||
    upper.includes('XAU') ||
    upper.includes('XAG')
  ) {
    return symbol;
  }
  return `${symbol}USDT`;
}

export function getSymbolConfig(symbol?: string): SymbolConfig {
  if (!symbol) return DEFAULT_SYMBOL_CONFIG;
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Exact match
  if (SYMBOL_CONFIG_MAP[clean]) {
    return SYMBOL_CONFIG_MAP[clean];
  }

  // FX pairs
  if (clean.includes('EURUSD')) return SYMBOL_CONFIG_MAP.EURUSD;
  if (clean.includes('GBPUSD')) return SYMBOL_CONFIG_MAP.GBPUSD;
  if (clean.includes('AUDUSD')) return SYMBOL_CONFIG_MAP.AUDUSD;
  if (clean.includes('USDJPY')) return SYMBOL_CONFIG_MAP.USDJPY;

  // Commodities & Metals
  if (clean.includes('XAU') || matchesFuturesRoot(clean, 'GC')) return SYMBOL_CONFIG_MAP.XAUUSD;
  if (clean.includes('XAG') || matchesFuturesRoot(clean, 'SI')) return SYMBOL_CONFIG_MAP.XAGUSD;
  if (matchesFuturesRoot(clean, 'NG') || clean.includes('NATGAS')) return SYMBOL_CONFIG_MAP.NG;
  if (matchesFuturesRoot(clean, 'CL') || clean.includes('CRUDE')) return SYMBOL_CONFIG_MAP.CL;

  // Crypto
  if (clean.includes('BTC')) return SYMBOL_CONFIG_MAP.BTC;
  if (clean.includes('ETH')) return SYMBOL_CONFIG_MAP.ETH;

  // Indices / Futures (check micro/specific first before base)
  if (matchesFuturesRoot(clean, 'MES')) return SYMBOL_CONFIG_MAP.MES;
  if (matchesFuturesRoot(clean, 'ES')) return SYMBOL_CONFIG_MAP.ES;
  if (matchesFuturesRoot(clean, 'MNQ')) return SYMBOL_CONFIG_MAP.MNQ;
  if (matchesFuturesRoot(clean, 'NQ')) return SYMBOL_CONFIG_MAP.NQ;
  if (matchesFuturesRoot(clean, 'MYM')) return SYMBOL_CONFIG_MAP.MYM;
  if (matchesFuturesRoot(clean, 'YM')) return SYMBOL_CONFIG_MAP.YM;
  if (matchesFuturesRoot(clean, 'M2K')) return SYMBOL_CONFIG_MAP.M2K;
  if (matchesFuturesRoot(clean, 'RTY')) return SYMBOL_CONFIG_MAP.RTY;
  if (clean.includes('DEUIDXEUR') || clean.includes('DAX') || matchesFuturesRoot(clean, 'FDAX')) return SYMBOL_CONFIG_MAP.DEUIDXEUR;
  if (clean.includes('EUSIDXEUR') || clean.includes('STOXX') || matchesFuturesRoot(clean, 'FESX')) return SYMBOL_CONFIG_MAP.EUSIDXEUR;

  return DEFAULT_SYMBOL_CONFIG;
}

export function getSymbolMultiplier(symbol?: string): number {
  if (!symbol) return 1;
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (matchesFuturesRoot(clean, 'MES')) return 5;
  if (matchesFuturesRoot(clean, 'ES')) return 50;
  if (matchesFuturesRoot(clean, 'MNQ')) return 2;
  if (matchesFuturesRoot(clean, 'NQ')) return 20;
  if (matchesFuturesRoot(clean, 'MYM')) return 0.5;
  if (matchesFuturesRoot(clean, 'YM')) return 5;
  if (matchesFuturesRoot(clean, 'M2K')) return 5; // CME Micro E-mini Russell 2000 = $5/pt (1/10 of RTY $50)
  if (matchesFuturesRoot(clean, 'RTY')) return 50;
  if (matchesFuturesRoot(clean, 'CL')) return 1000;
  if (matchesFuturesRoot(clean, 'NG')) return 10000;
  if (matchesFuturesRoot(clean, 'GC') || clean.includes('XAU')) return 100;
  if (matchesFuturesRoot(clean, 'SI') || clean.includes('XAG')) return 5000;
  if (matchesFuturesRoot(clean, 'FDAX') || clean.includes('DEUIDXEUR')) return 25;
  if (matchesFuturesRoot(clean, 'FESX') || clean.includes('EUSIDXEUR')) return 10;
  // Crypto or default spot/perpetual
  return 1.0;
}

export type QuoteCurrency = 'USD' | 'JPY' | 'EUR';

export type SymbolGapCategory = 'continuous' | 'session_gap';
export type SymbolGapFilter = 'all' | SymbolGapCategory;

const CONTINUOUS_SYMBOLS = new Set([
  'BTC',
  'BTCUSDT',
  'ETH',
  'ETHUSDT',
  'EURUSD',
  'GBPUSD',
  'AUDUSD',
  'USDJPY',
]);

const SESSION_GAP_SYMBOLS = new Set([
  'CL',
  'ES',
  'MES',
  'JP225',
  'NI225',
  'NG',
  'NQ',
  'MNQ',
  'RTY',
  'M2K',
  'SPX500',
  'SPX',
  'XAGUSD',
  'XAUUSD',
  'GC',
  'SI',
  'YM',
  'MYM',
  'DEUIDXEUR',
  'EUSIDXEUR',
  'GER30',
  'GER40',
  'FDAX',
  'FESX',
]);

/**
 * Classify a trading symbol by its intraday session continuity based on Parquet 5m bar structure:
 * - 'continuous': 24h trading without regular weekday intraday gaps (Crypto 24/7, Major FX 24h).
 * - 'session_gap': Daily maintenance/settlement break creating regular intraday gaps (Futures, Indices, Metals, Energy).
 */
export function getSymbolGapCategory(symbol?: string): SymbolGapCategory {
  if (!symbol) return 'continuous';
  const clean = symbol
    .replace('1!', '')
    .replace(/Z\d+$/i, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  if (CONTINUOUS_SYMBOLS.has(clean)) return 'continuous';
  if (SESSION_GAP_SYMBOLS.has(clean)) return 'session_gap';

  if (clean.includes('BTC') || clean.includes('ETH')) return 'continuous';
  if (
    clean.includes('EURUSD') ||
    clean.includes('GBPUSD') ||
    clean.includes('AUDUSD') ||
    clean.includes('USDJPY')
  ) {
    return 'continuous';
  }

  if (clean.includes('XAU') || clean.includes('XAG') || isFuturesSymbol(clean)) {
    return 'session_gap';
  }

  return 'continuous';
}

export function matchesSymbolGapFilter(symbol: string, filter: SymbolGapFilter): boolean {
  if (filter === 'all') return true;
  return getSymbolGapCategory(symbol) === filter;
}

export const DEFAULT_EUR_USD_RATE = 1.08;

/**
 * Determine the quote currency of an instrument so PnL and risk amounts can be converted to USD.
 */
export function getSymbolQuoteCurrency(symbol?: string): QuoteCurrency {
  if (!symbol) return 'USD';
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return 'USD';
  if (clean.includes('USDJPY') || clean.endsWith('JPY')) return 'JPY';
  if (
    clean.includes('DEUIDXEUR') ||
    clean.includes('EUSIDXEUR') ||
    clean.includes('DAX') ||
    clean.includes('STOXX') ||
    matchesFuturesRoot(clean, 'FDAX') ||
    matchesFuturesRoot(clean, 'FESX') ||
    (clean.endsWith('EUR') && !clean.includes('EURUSD'))
  ) {
    return 'EUR';
  }
  return 'USD';
}

/**
 * Return the multiplicative conversion rate from quote currency to account USD.
 * For USDJPY, JPY PnL/risk divides by current/exit JPY price (1 / price).
 * For EUR-quoted index futures, converts EUR to USD at DEFAULT_EUR_USD_RATE (or explicit override).
 */
export function getQuoteToUsdRate(
  symbol?: string,
  price?: number,
  fxRateOverride?: number
): number {
  if (fxRateOverride !== undefined && Number.isFinite(fxRateOverride) && fxRateOverride > 0) {
    return fxRateOverride;
  }
  const quote = getSymbolQuoteCurrency(symbol);
  if (quote === 'USD') return 1;
  if (quote === 'JPY') {
    const effectivePrice =
      price !== undefined && Number.isFinite(price) && price > 0
        ? price
        : getSymbolFallbackPrice(symbol);
    return effectivePrice > 0 ? 1 / effectivePrice : 1 / 150.0;
  }
  return DEFAULT_EUR_USD_RATE;
}

/**
 * Convert a PnL or risk amount denominated in the symbol's quote currency into account USD.
 */
export function convertQuotePnlToUsd(
  quoteAmount: number,
  symbol?: string,
  price?: number,
  fxRateOverride?: number
): number {
  if (!Number.isFinite(quoteAmount)) return 0;
  return quoteAmount * getQuoteToUsdRate(symbol, price, fxRateOverride);
}

export function getSymbolTickSize(symbol?: string): number {
  return getSymbolConfig(symbol).tickSize;
}

export function getSymbolDecimals(symbol?: string): number {
  return getSymbolConfig(symbol).decimals;
}

export function roundToSymbolTick(price: number, symbol?: string): number {
  if (isNaN(price) || !isFinite(price)) return price;
  const config = getSymbolConfig(symbol);
  const tick = config.tickSize;
  const decimals = config.decimals;

  // Add small directional epsilon to defeat binary floating-point division round-down anomalies
  const rawSteps = price / tick;
  const eps = 1e-9 * (rawSteps >= 0 ? 1 : -1);
  const steps = Math.round(rawSteps + eps);
  const rounded = steps * tick;
  return Number(rounded.toFixed(decimals));
}

export function formatSymbolPrice(price: number, symbol?: string): string {
  if (isNaN(price) || !isFinite(price)) return '';
  const decimals = getSymbolDecimals(symbol);
  return price.toFixed(decimals);
}

export function getDefaultTpSlOffsets(
  symbol: string,
  price: number,
  isBuy: boolean
): { tpPrice: number; slPrice: number; tpDiff: number; slDiff: number; rr: number } {
  const upper = symbol.toUpperCase();
  const clean = upper.replace(/[^A-Z0-9]/g, '');
  const config = getSymbolConfig(symbol);
  let slOffset: number;
  let tpOffset: number;

  if (matchesFuturesRoot(clean, 'MES') || matchesFuturesRoot(clean, 'ES')) {
    slOffset = 6.25;
    tpOffset = 12.5;
  } else if (matchesFuturesRoot(clean, 'MNQ') || matchesFuturesRoot(clean, 'NQ')) {
    slOffset = 20.0;
    tpOffset = 40.0;
  } else if (upper.includes('BTC')) {
    slOffset = Math.max(config.tickSize * 10, roundToSymbolTick(price * 0.005, symbol));
    tpOffset = roundToSymbolTick(slOffset * 2, symbol);
  } else if (upper.includes('ETH')) {
    slOffset = Math.max(config.tickSize * 10, roundToSymbolTick(price * 0.0075, symbol));
    tpOffset = roundToSymbolTick(slOffset * 2, symbol);
  } else {
    slOffset = Math.max(config.tickSize * 10, roundToSymbolTick(price * 0.005, symbol));
    tpOffset = roundToSymbolTick(slOffset * 2, symbol);
  }

  const tpPrice = isBuy
    ? roundToSymbolTick(price + tpOffset, symbol)
    : roundToSymbolTick(price - tpOffset, symbol);
  const slPrice = isBuy
    ? roundToSymbolTick(price - slOffset, symbol)
    : roundToSymbolTick(price + slOffset, symbol);

  const tpDiff = Number(Math.abs(tpPrice - price).toFixed(config.decimals));
  const slDiff = Number(Math.abs(price - slPrice).toFixed(config.decimals));
  const rr = slDiff > 0 ? Number((tpDiff / slDiff).toFixed(2)) : 2.0;

  return { tpPrice, slPrice, tpDiff, slDiff, rr };
}

/**
 * Robust symbol matcher handling standard spot/futures suffixes (e.g. "ETH" vs "ETHUSDT", "BTC" vs "BTCUSDT").
 */
export function symbolsMatch(a?: string, b?: string): boolean {
  if (!a || !b) return true;
  const ca = a.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cb = b.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (ca === cb) return true;
  const stripA = ca.replace(/(USDT|USD|PERP)$/, '');
  const stripB = cb.replace(/(USDT|USD|PERP)$/, '');
  if (stripA && stripB && stripA === stripB) return true;
  return false;
}

/**
 * Clamp a pending order's entry price strictly inside its fixed SL and TP boundaries.
 */
export function clampOrderEntryPrice(
  entryPrice: number,
  side: 'buy' | 'sell',
  symbol?: string,
  stopLossPrice?: number,
  takeProfitPrice?: number
): number {
  let clamped = roundToSymbolTick(entryPrice, symbol);
  const tick = getSymbolTickSize(symbol);

  if (side === 'buy') {
    if (typeof takeProfitPrice === 'number' && clamped >= takeProfitPrice) {
      clamped = roundToSymbolTick(takeProfitPrice - tick, symbol);
    }
    if (typeof stopLossPrice === 'number' && clamped <= stopLossPrice) {
      clamped = roundToSymbolTick(stopLossPrice + tick, symbol);
    }
  } else {
    if (typeof takeProfitPrice === 'number' && clamped <= takeProfitPrice) {
      clamped = roundToSymbolTick(takeProfitPrice + tick, symbol);
    }
    if (typeof stopLossPrice === 'number' && clamped >= stopLossPrice) {
      clamped = roundToSymbolTick(stopLossPrice - tick, symbol);
    }
  }

  return clamped;
}

const FALLBACK_PRICE_MAP: Record<string, number> = {
  BTC: 61800.0,
  BTCUSDT: 61800.0,
  ETH: 1750.0,
  ETHUSDT: 1750.0,
  EURUSD: 1.085,
  GBPUSD: 1.27,
  AUDUSD: 0.66,
  USDJPY: 150.0,
  XAUUSD: 2650.0,
  XAGUSD: 31.0,
  DEUIDXEUR: 19000.0,
  EUSIDXEUR: 4900.0,
};

export function getSymbolFallbackPrice(symbol?: string): number {
  if (!symbol) return 61800.0;
  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (FALLBACK_PRICE_MAP[clean] !== undefined) {
    return FALLBACK_PRICE_MAP[clean];
  }
  const base = clean.replace(/(USDT|USD|PERP)$/, '');
  if (FALLBACK_PRICE_MAP[base] !== undefined) {
    return FALLBACK_PRICE_MAP[base];
  }
  if (matchesFuturesRoot(clean, 'ES') || matchesFuturesRoot(clean, 'MES')) return 5900.0;
  if (matchesFuturesRoot(clean, 'NQ') || matchesFuturesRoot(clean, 'MNQ')) return 20500.0;
  if (matchesFuturesRoot(clean, 'YM') || matchesFuturesRoot(clean, 'MYM')) return 43000.0;
  if (matchesFuturesRoot(clean, 'RTY') || matchesFuturesRoot(clean, 'M2K')) return 2200.0;
  if (matchesFuturesRoot(clean, 'GC')) return 2650.0;
  if (matchesFuturesRoot(clean, 'SI')) return 31.0;
  if (matchesFuturesRoot(clean, 'CL')) return 70.0;
  if (matchesFuturesRoot(clean, 'NG')) return 3.0;
  if (matchesFuturesRoot(clean, 'FDAX')) return 19000.0;
  if (matchesFuturesRoot(clean, 'FESX')) return 4900.0;
  return 100.0;
}

