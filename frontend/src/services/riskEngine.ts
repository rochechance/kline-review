import { getQuoteToUsdRate, getSymbolMultiplier, isFuturesSymbol } from '../utils/symbolUtils';
import { DEFAULT_INITIAL_BALANCE } from '../utils/tradeMetrics';

export type RiskPercentage = number;

export interface PositionSizeOption {
  label: '1/4' | '1/3' | '1/2' | '2/3' | '3/4' | '1';
  value: number;
}

export const POSITION_SIZE_OPTIONS: readonly PositionSizeOption[] = [
  { label: '1/4', value: 0.25 },
  { label: '1/3', value: 1 / 3 },
  { label: '1/2', value: 0.5 },
  { label: '2/3', value: 2 / 3 },
  { label: '3/4', value: 0.75 },
  { label: '1', value: 1 },
];

const RISK_MATCH_EPSILON = 0.01;

/**
 * Matches a numeric risk percentage (including persisted/serialized floats like 0.3333)
 * to one of the 6 canonical position size options.
 */
export function findPositionSizeOption(raw: unknown): PositionSizeOption | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return undefined;
  }
  let best: PositionSizeOption | undefined;
  let bestDiff = Infinity;
  for (const opt of POSITION_SIZE_OPTIONS) {
    const diff = Math.abs(raw - opt.value);
    if (diff < RISK_MATCH_EPSILON && diff < bestDiff) {
      best = opt;
      bestDiff = diff;
    }
  }
  return best;
}

export function normalizeRiskPercentage(raw: unknown): RiskPercentage | undefined {
  return findPositionSizeOption(raw)?.value;
}

export function isSameRiskOption(a: number | undefined, b: number): boolean {
  if (typeof a !== 'number' || !Number.isFinite(a)) return false;
  return Math.abs(a - b) < RISK_MATCH_EPSILON;
}

export function formatRiskLabel(riskPct?: number): string {
  const effective = riskPct ?? 1;
  const opt = findPositionSizeOption(effective);
  if (opt) return opt.label;
  return `${Number(effective.toFixed(2))}%`;
}

export function formatRiskPercentText(riskPct?: number): string {
  const effective = riskPct ?? 1;
  const opt = findPositionSizeOption(effective);
  if (opt) {
    if (opt.label === '1/3') return '0.33%';
    if (opt.label === '2/3') return '0.67%';
    return `${opt.value}%`;
  }
  return `${Number(effective.toFixed(2))}%`;
}

export interface RiskCalculationDetails {
  units: number;
  rawUnits: number;
  riskDollars: number;
  actualRiskDollars: number;
  riskPercentage: RiskPercentage;
  actualRiskPercentage: number;
  isOverRisk: boolean;
}

/**
 * Calculates position sizing and risk details based on account balance, stop loss distance,
 * quote-to-USD FX conversion, and symbol specifications (futures integer vs spot fractional sizing).
 */
export function calculateRiskDetails(
  entryPrice: number,
  stopLossPrice: number,
  symbol = 'BTC',
  riskPct: RiskPercentage = 1,
  balance?: number
): RiskCalculationDetails {
  const effectiveBalance = balance === undefined ? DEFAULT_INITIAL_BALANCE : balance;
  if (!Number.isFinite(effectiveBalance) || effectiveBalance <= 0) {
    return {
      units: 0,
      rawUnits: 0,
      riskDollars: 0,
      actualRiskDollars: 0,
      riskPercentage: riskPct,
      actualRiskPercentage: 0,
      isOverRisk: false,
    };
  }

  const maxRiskDollars = effectiveBalance * (riskPct / 100);
  const stopDistance = Math.abs(entryPrice - stopLossPrice);
  if (
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    !Number.isFinite(stopLossPrice) ||
    stopLossPrice <= 0 ||
    !Number.isFinite(stopDistance) ||
    stopDistance <= 0
  ) {
    return {
      units: 0,
      rawUnits: 0,
      riskDollars: maxRiskDollars,
      actualRiskDollars: 0,
      riskPercentage: riskPct,
      actualRiskPercentage: 0,
      isOverRisk: false,
    };
  }

  const multiplier = getSymbolMultiplier(symbol);
  const quoteToUsd = getQuoteToUsdRate(symbol, entryPrice);
  const riskPerUnit = stopDistance * multiplier * quoteToUsd;
  const rawUnits = riskPerUnit > 0 ? maxRiskDollars / riskPerUnit : 0;

  let units: number;
  let isOverRisk = false;
  let actualRiskDollars = maxRiskDollars;
  let actualRiskPct: number = riskPct;

  if (isFuturesSymbol(symbol)) {
    units = Math.max(1, Math.floor(rawUnits + 1e-9));
    actualRiskDollars = units * riskPerUnit;
    actualRiskPct = effectiveBalance > 0 ? Number(((actualRiskDollars / effectiveBalance) * 100).toFixed(2)) : riskPct;
    if (rawUnits < 1 && actualRiskDollars > maxRiskDollars + 1e-9) {
      isOverRisk = true;
    }
  } else {
    const floored = Math.floor(rawUnits * 100 + 1e-9) / 100;
    units = Number(Math.max(0.01, floored).toFixed(2));
    actualRiskDollars = units * riskPerUnit;
    actualRiskPct = effectiveBalance > 0 ? Number(((actualRiskDollars / effectiveBalance) * 100).toFixed(2)) : riskPct;
    if (rawUnits < 0.01 && actualRiskDollars > maxRiskDollars + 1e-9) {
      isOverRisk = true;
    }
  }

  return {
    units,
    rawUnits,
    riskDollars: maxRiskDollars,
    actualRiskDollars,
    riskPercentage: riskPct,
    actualRiskPercentage: actualRiskPct,
    isOverRisk,
  };
}
