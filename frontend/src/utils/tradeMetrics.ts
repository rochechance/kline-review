import type { BarData } from '../services/api';
import type { ClosedTradeItem } from '../stores/tradingStore';
import { convertQuotePnlToUsd, getSymbolMultiplier, symbolsMatch } from './symbolUtils';

export const DEFAULT_INITIAL_BALANCE = 100000.0;

export function toMsTimestamp(barTime?: number): number {
  if (!barTime || !Number.isFinite(barTime)) return Date.now();
  return barTime < 1e12 ? Math.round(barTime * 1000) : Math.round(barTime);
}

export function formatOrderNo(seq: number): string {
  const num = Math.max(1, Math.floor(seq));
  return `O${String(num).padStart(6, '0')}`;
}

export function formatTradeNo(seq: number): string {
  const num = Math.max(1, Math.floor(seq));
  return `A${String(num).padStart(6, '0')}`;
}

export function parseTradeNoSeq(tradeNo?: string | null): number | null {
  if (!tradeNo || typeof tradeNo !== 'string') return null;
  const match = tradeNo.trim().match(/^(?:A|#)?0*(\d+)$/i);
  if (!match) return null;
  const num = parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Determine whether a trade had any manual intervention:
 * early exit, modified SL/TP vs initial values, or explicit SL/TP update events.
 */
export function isTradeIntervened(trade: ClosedTradeItem): boolean {
  if (trade.isEarlyExit) return true;
  if (
    trade.initialStopLossPrice !== undefined &&
    trade.stopLossPrice !== trade.initialStopLossPrice
  ) {
    return true;
  }
  if (
    trade.initialTakeProfitPrice !== undefined &&
    trade.takeProfitPrice !== trade.initialTakeProfitPrice
  ) {
    return true;
  }
  if (
    Array.isArray(trade.events) &&
    trade.events.some(
      (e) => e.action === 'UPDATE_SL' || e.action === 'UPDATE_TP' || e.action === 'UPDATE_TPSL'
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Deterministic chronological ascending sort comparator with tradeSeq / tradeNo tie-breaking.
 */
export function compareTradesChronological(a: ClosedTradeItem, b: ClosedTradeItem): number {
  const timeA = a.closeTime || a.openTime || 0;
  const timeB = b.closeTime || b.openTime || 0;
  if (timeA !== timeB) return timeA - timeB;
  const seqA = a.tradeSeq ?? parseTradeNoSeq(a.tradeNo) ?? parseTradeNoSeq(a.id) ?? 0;
  const seqB = b.tradeSeq ?? parseTradeNoSeq(b.tradeNo) ?? parseTradeNoSeq(b.id) ?? 0;
  if (seqA !== seqB) return seqA - seqB;
  const openA = a.openTime || 0;
  const openB = b.openTime || 0;
  if (openA !== openB) return openA - openB;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

export function getTradeDisplayNo(
  trade: { tradeNo?: string | null; id?: string | null },
  fallbackSeq?: number
): string {
  if (trade.tradeNo && /^A\d{6}$/.test(trade.tradeNo)) {
    return trade.tradeNo;
  }
  if (trade.id && /^A\d{6}$/.test(trade.id)) {
    return trade.id;
  }
  if (fallbackSeq !== undefined && fallbackSeq > 0) {
    return formatTradeNo(fallbackSeq);
  }
  return trade.tradeNo || trade.id || 'A000001';
}

export function compareTradeIdDesc(
  a: { tradeNo?: string | null; id?: string | null; closeTime?: number },
  b: { tradeNo?: string | null; id?: string | null; closeTime?: number }
): number {
  const noA = a.tradeNo || getTradeDisplayNo(a) || a.id || '';
  const noB = b.tradeNo || getTradeDisplayNo(b) || b.id || '';

  const seqA = parseTradeNoSeq(noA) ?? parseTradeNoSeq(a.id);
  const seqB = parseTradeNoSeq(noB) ?? parseTradeNoSeq(b.id);

  if (seqA !== null && seqB !== null && seqA !== seqB) {
    return seqB - seqA; // 降序：大序号在前
  }

  // 字符级带数字感知比较 (localeCompare with numeric: true)
  const cmp = noB.localeCompare(noA, undefined, { numeric: true, sensitivity: 'base' });
  if (cmp !== 0) return cmp;

  // 回退平仓时间降序
  return (b.closeTime || 0) - (a.closeTime || 0);
}

export function reconcileTradeHistoryWithNumbers(
  trades: ClosedTradeItem[],
  currentCounter: number
): { trades: ClosedTradeItem[]; maxCounter: number } {
  if (!trades || trades.length === 0) {
    return { trades: [], maxCounter: Math.max(0, currentCounter) };
  }

  // Sort chronologically ascending by openTime, then closeTime
  const sorted = [...trades].sort(
    (a, b) => (a.openTime - b.openTime) || (a.closeTime - b.closeTime)
  );

  let maxSeq = Math.max(0, currentCounter);
  sorted.forEach((t) => {
    const seq = parseTradeNoSeq(t.tradeNo) ?? parseTradeNoSeq(t.id);
    if (seq !== null && seq > maxSeq) {
      maxSeq = seq;
    }
  });

  let assignSeq = 1;
  const updatedSorted = sorted.map((t) => {
    let tNo = t.tradeNo;
    if (!tNo || !/^A\d{6}$/.test(tNo)) {
      if (t.id && /^A\d{6}$/.test(t.id)) {
        tNo = t.id;
      } else {
        while (
          sorted.some(
            (other) =>
              other.tradeNo === formatTradeNo(assignSeq) ||
              other.id === formatTradeNo(assignSeq)
          )
        ) {
          assignSeq++;
        }
        tNo = formatTradeNo(assignSeq);
        if (assignSeq > maxSeq) {
          maxSeq = assignSeq;
        }
        assignSeq++;
      }
    }
    return {
      ...t,
      tradeNo: tNo,
    };
  });

  // Maintain strict descending order by trade ID (largest/newest first)
  const finalTrades = updatedSorted.sort(compareTradeIdDesc);
  return { trades: finalTrades, maxCounter: maxSeq };
}

export function calculateRMultiple(pnl: number, riskAmount: number): number {
  return riskAmount > 0 ? Number((pnl / riskAmount).toFixed(2)) : 0;
}

export function calculateProfitFactor(totalProfit: number, totalLoss: number): number | null {
  if (totalLoss === 0) {
    return totalProfit > 0 ? Infinity : 0;
  }
  return Number((totalProfit / totalLoss).toFixed(2));
}

export function calculateWinRate(winCount: number, totalCount: number): number {
  return totalCount > 0 ? Number(((winCount / totalCount) * 100).toFixed(2)) : 0;
}

export function calculateExpectancy(totalNetR: number, totalCount: number): number {
  return totalCount > 0 ? Number((totalNetR / totalCount).toFixed(2)) : 0;
}

export function calculateDrawdown(runningEquity: number, peakEquity: number): number {
  return peakEquity > 0 ? ((peakEquity - runningEquity) / peakEquity) * 100 : 0;
}

export interface MaeMfeParams {
  side: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  riskAmount: number;
  multiplier: number;
  units: number;
  bars?: BarData[];
  openTime: number;
  closeTime: number;
  isMarketEntry?: boolean;
  quoteToUsdRate?: number;
}

export function calculateMaeMfe(params: MaeMfeParams): { maeR: number; mfeR: number } {
  const {
    side,
    entryPrice,
    exitPrice,
    riskAmount,
    multiplier,
    units,
    bars,
    openTime,
    closeTime,
    isMarketEntry = false,
    quoteToUsdRate = 1,
  } = params;

  const openTimeMs = toMsTimestamp(openTime);
  const closeTimeMs = toMsTimestamp(closeTime);

  const tradeBars = (bars ?? []).filter((b) => {
    const bt = toMsTimestamp(b.time);
    return isMarketEntry
      ? bt > openTimeMs && bt <= closeTimeMs
      : bt >= openTimeMs && bt <= closeTimeMs;
  });

  // Always clamp against entryPrice and exitPrice so exit slippage never leaves netR outside [maeR, mfeR]
  let minLow = Math.min(entryPrice, exitPrice);
  let maxHigh = Math.max(entryPrice, exitPrice);
  if (tradeBars.length > 0) {
    minLow = Math.min(minLow, ...tradeBars.map((b) => b.low));
    maxHigh = Math.max(maxHigh, ...tradeBars.map((b) => b.high));
  }

  let maeR = 0;
  let mfeR = 0;
  if (side === 'long') {
    maeR =
      riskAmount > 0
        ? -Math.max(0, ((entryPrice - minLow) * multiplier * units * quoteToUsdRate) / riskAmount)
        : 0;
    mfeR =
      riskAmount > 0
        ? Math.max(0, ((maxHigh - entryPrice) * multiplier * units * quoteToUsdRate) / riskAmount)
        : 0;
  } else {
    maeR =
      riskAmount > 0
        ? -Math.max(0, ((maxHigh - entryPrice) * multiplier * units * quoteToUsdRate) / riskAmount)
        : 0;
    mfeR =
      riskAmount > 0
        ? Math.max(0, ((entryPrice - minLow) * multiplier * units * quoteToUsdRate) / riskAmount)
        : 0;
  }

  return {
    maeR: Number(maeR.toFixed(2)),
    mfeR: Number(mfeR.toFixed(2)),
  };
}

export interface TradeMetricsSummary {
  totalTrades: number;
  winTrades: number;
  lossTrades: number;
  scratchTrades: number;
  winRate: number;
  profitFactor: number | null;
  avgWinLossRatio: number | null;
  winLossRatio: number | null;
  totalNetR: number;
  expectancyR: number;
  maxConsecutiveLosses: number;
  maxLossStreakNetR: number;
  maxDrawdownPct: number;
  maxDrawdownR: number;
  winMfe: number;
  winMae: number;
  lossMfe: number;
  lossMae: number;
  earlyExitCount: number;
  earlyExitPct: number;
  avoidLossCount: number;
  avoidLossR: number;
  fearExitCount: number;
  fearExitR: number;
  totalInterventionR: number;
}

export function calculateMetrics(
  trades: ClosedTradeItem[],
  customInitialBalance?: number,
  evalBars?: BarData[],
  evalOptions?: SetAndForgetOptions
): TradeMetricsSummary {
  if (!trades || trades.length === 0) {
    return {
      totalTrades: 0,
      winTrades: 0,
      lossTrades: 0,
      scratchTrades: 0,
      winRate: 0,
      profitFactor: 0,
      avgWinLossRatio: 0,
      winLossRatio: 0,
      totalNetR: 0,
      expectancyR: 0,
      maxConsecutiveLosses: 0,
      maxLossStreakNetR: 0,
      maxDrawdownPct: 0,
      maxDrawdownR: 0,
      winMfe: 0,
      winMae: 0,
      lossMfe: 0,
      lossMae: 0,
      earlyExitCount: 0,
      earlyExitPct: 0,
      avoidLossCount: 0,
      avoidLossR: 0,
      fearExitCount: 0,
      fearExitR: 0,
      totalInterventionR: 0,
    };
  }

  const sorted = [...trades].sort(compareTradesChronological);
  const totalTrades = sorted.length;
  const winList: ClosedTradeItem[] = [];
  const lossList: ClosedTradeItem[] = [];
  const scratchList: ClosedTradeItem[] = [];

  let totalProfit = 0;
  let totalLoss = 0;
  const rValues: number[] = [];

  let maxConsecLosses = 0;
  let maxLossStreakR = 0;
  let curConsecLosses = 0;
  let curLossStreakR = 0;

  const initialBalance =
    customInitialBalance !== undefined && Number.isFinite(customInitialBalance) && customInitialBalance > 0
      ? customInitialBalance
      : DEFAULT_INITIAL_BALANCE;
  let runningEquity = initialBalance;
  let peakEquity = initialBalance;
  let maxDrawdownPct = 0;

  let cumR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;

  let earlyExitCount = 0;
  let avoidLossCount = 0;
  let avoidLossR = 0;
  let fearExitCount = 0;
  let fearExitR = 0;
  let totalInterventionR = 0;

  const winMfeList: number[] = [];
  const winMaeList: number[] = [];
  const lossMfeList: number[] = [];
  const lossMaeList: number[] = [];

  for (const t of sorted) {
    const pnl = t.pnl || 0;
    const netR =
      typeof t.netR === 'number'
        ? t.netR
        : t.riskAmount && t.riskAmount > 0
        ? Number((pnl / t.riskAmount).toFixed(2))
        : 0;
    rValues.push(netR);

    cumR += netR;
    if (cumR > peakR) {
      peakR = cumR;
    }
    const ddR = peakR - cumR;
    if (ddR > maxDrawdownR) {
      maxDrawdownR = ddR;
    }

    if (t.isEarlyExit) {
      earlyExitCount += 1;
      const intervR =
        typeof t.interventionNetR === 'number'
          ? t.interventionNetR
          : typeof t.interventionDeltaR === 'number'
          ? t.interventionDeltaR
          : calculateSetAndForgetR(t, evalBars, evalOptions).interventionDeltaR;
      totalInterventionR += intervR;
      if (t.earlyExitCategory === '避险少亏') {
        avoidLossCount += 1;
        avoidLossR += intervR;
      } else if (t.earlyExitCategory === '恐惧卖飞') {
        fearExitCount += 1;
        fearExitR += intervR;
      }
    }

    if (pnl > 0) {
      winList.push(t);
      totalProfit += pnl;
      if (typeof t.mfeR === 'number') winMfeList.push(t.mfeR);
      if (typeof t.maeR === 'number') winMaeList.push(t.maeR);

      curConsecLosses = 0;
      curLossStreakR = 0;
    } else if (pnl < 0) {
      lossList.push(t);
      totalLoss += Math.abs(pnl);
      if (typeof t.mfeR === 'number') lossMfeList.push(t.mfeR);
      if (typeof t.maeR === 'number') lossMaeList.push(t.maeR);

      curConsecLosses += 1;
      curLossStreakR += netR;
      if (curConsecLosses > maxConsecLosses) {
        maxConsecLosses = curConsecLosses;
        maxLossStreakR = curLossStreakR;
      } else if (curConsecLosses === maxConsecLosses && curLossStreakR < maxLossStreakR) {
        maxLossStreakR = curLossStreakR;
      }
    } else {
      scratchList.push(t);
      curConsecLosses = 0;
      curLossStreakR = 0;
    }

    runningEquity += pnl;
    if (runningEquity > peakEquity) peakEquity = runningEquity;
    const dd = calculateDrawdown(runningEquity, peakEquity);
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }

  const winRate = calculateWinRate(winList.length, totalTrades);
  const profitFactor = calculateProfitFactor(totalProfit, totalLoss);

  // Avg Win / Loss Ratio = (Total Gross Profit / Win Count) / (Total Gross Loss / Loss Count)
  const avgWin = winList.length > 0 ? totalProfit / winList.length : 0;
  const avgLoss = lossList.length > 0 ? totalLoss / lossList.length : 0;
  let avgWinLossRatio: number | null = null;
  if (avgLoss === 0) {
    avgWinLossRatio = avgWin > 0 ? Infinity : 0;
  } else {
    avgWinLossRatio = Number((avgWin / avgLoss).toFixed(2));
  }

  const winLossRatio = avgWinLossRatio;
  const totalNetR = Number(rValues.reduce((a, b) => a + b, 0).toFixed(2));
  const expectancyR = calculateExpectancy(totalNetR, totalTrades);
  const earlyExitPct = totalTrades > 0 ? Number(((earlyExitCount / totalTrades) * 100).toFixed(2)) : 0;

  const avg = (arr: number[]) => (arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0);

  return {
    totalTrades,
    winTrades: winList.length,
    lossTrades: lossList.length,
    scratchTrades: scratchList.length,
    winRate,
    profitFactor,
    avgWinLossRatio,
    winLossRatio,
    totalNetR,
    expectancyR,
    maxConsecutiveLosses: maxConsecLosses,
    maxLossStreakNetR: Number(maxLossStreakR.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
    maxDrawdownR: Number(maxDrawdownR.toFixed(2)),
    winMfe: avg(winMfeList),
    winMae: avg(winMaeList),
    lossMfe: avg(lossMfeList),
    lossMae: avg(lossMaeList),
    earlyExitCount,
    earlyExitPct,
    avoidLossCount,
    avoidLossR: Number(avoidLossR.toFixed(2)),
    fearExitCount,
    fearExitR: Number(fearExitR.toFixed(2)),
    totalInterventionR: Number(totalInterventionR.toFixed(2)),
  };
}

export interface SetAndForgetResult {
  setAndForgetR: number;
  interventionDeltaR: number;
  isResolved: boolean;
}

export interface SetAndForgetOptions {
  chartSymbol?: string;
  chartTimeframe?: string;
}

/**
 * Resolve effective bar series for Set & Forget evaluation without allowing
 * cross-symbol, mismatched-timeframe, or non-overlapping chart bars to override trade.barsSnapshot.
 */
function resolveEffectiveBarsForSetAndForget(
  trade: ClosedTradeItem,
  allBars?: BarData[],
  options?: SetAndForgetOptions
): BarData[] {
  const snapshotBars = trade.barsSnapshot && trade.barsSnapshot.length > 0 ? trade.barsSnapshot : [];
  const fullBars = allBars && allBars.length > 0 ? allBars : [];
  if (fullBars.length === 0) return snapshotBars;

  if (options?.chartSymbol && trade.symbol && !symbolsMatch(options.chartSymbol, trade.symbol)) {
    return snapshotBars;
  }
  if (
    options?.chartTimeframe &&
    trade.timeframe &&
    options.chartTimeframe.trim().toLowerCase() !== trade.timeframe.trim().toLowerCase()
  ) {
    return snapshotBars;
  }

  const firstFullTs = toMsTimestamp(fullBars[0].time);
  const lastFullTs = toMsTimestamp(fullBars[fullBars.length - 1].time);
  const tradeOpenMs = toMsTimestamp(trade.openTime);
  const tradeCloseMs = toMsTimestamp(trade.closeTime || trade.openTime);

  if (snapshotBars.length > 0) {
    const firstSnapTs = toMsTimestamp(snapshotBars[0].time);
    const lastSnapTs = toMsTimestamp(snapshotBars[snapshotBars.length - 1].time);
    const overlaps = firstFullTs <= lastSnapTs && lastFullTs >= firstSnapTs;
    if (!overlaps) return snapshotBars;
    if (lastFullTs > lastSnapTs || (lastFullTs === lastSnapTs && fullBars.length >= snapshotBars.length)) {
      return fullBars;
    }
    return snapshotBars;
  }

  const coversTrade = firstFullTs <= tradeCloseMs && lastFullTs >= tradeOpenMs;
  return coversTrade ? fullBars : snapshotBars;
}

/**
 * 挂机不动（Set & Forget）结算 R 值计算
 * 规则：
 * 1. 若未提前平仓且初始硬止损/止盈未被移动，则挂机 R = 实际 netR，干预差值 = 0
 * 2. 若有干预（提前平仓或 SL/TP 被修改）：
 *    - 优先依据初始硬止损 initSL 与初始硬止盈 initTP 扫描 effectiveBars 中持仓后的 K 线
 *    - 若触碰 TP 则设为 plannedTpR；若触碰 SL 则设为 -1.0R
 *    - 若实盘 K 线尚未触碰，再根据 earlyExitCategory 回退（避险少亏 -> -1.0R；恐惧卖飞 -> plannedTpR）
 *    - 兜底回退为已有预设值或 trade.netR (isResolved: false)
 */
export function calculateSetAndForgetR(
  trade: ClosedTradeItem,
  allBars?: BarData[],
  options?: SetAndForgetOptions
): SetAndForgetResult {
  const intervened = isTradeIntervened(trade);
  const actualNetR =
    typeof trade.netR === 'number'
      ? trade.netR
      : trade.riskAmount && trade.riskAmount > 0
      ? Number(((trade.pnl || 0) / trade.riskAmount).toFixed(2))
      : 0;

  // 1. Non-intervened trades: return resolved value or actualNetR with 0 delta
  if (!intervened) {
    if (typeof trade.setAndForgetR === 'number') {
      const delta =
        typeof trade.interventionDeltaR === 'number'
          ? trade.interventionDeltaR
          : Number((actualNetR - trade.setAndForgetR).toFixed(2));
      return {
        setAndForgetR: trade.setAndForgetR,
        interventionDeltaR: delta,
        isResolved: true,
      };
    }
    if (typeof trade.hypotheticalNetR === 'number') {
      const delta =
        typeof trade.interventionNetR === 'number'
          ? trade.interventionNetR
          : Number((actualNetR - trade.hypotheticalNetR).toFixed(2));
      return {
        setAndForgetR: trade.hypotheticalNetR,
        interventionDeltaR: delta,
        isResolved: true,
      };
    }
    return {
      setAndForgetR: actualNetR,
      interventionDeltaR: 0,
      isResolved: true,
    };
  }

  // 2. Intervened trades: always scan real bars for initSL / initTP hits FIRST
  const initSL = trade.initialStopLossPrice ?? trade.stopLossPrice;
  const initTP = trade.initialTakeProfitPrice ?? trade.takeProfitPrice;
  const riskDist = initSL ? Math.abs(trade.entryPrice - initSL) : 0;
  const isLong = trade.side === 'long';
  const hasRiskAmount = typeof trade.riskAmount === 'number' && trade.riskAmount > 0;
  const hasUnits = typeof trade.units === 'number' && trade.units > 0;

  const computeExitR = (exitPx: number): number => {
    if (hasRiskAmount && hasUnits) {
      const multiplier = getSymbolMultiplier(trade.symbol);
      const quotePnl =
        (isLong ? exitPx - trade.entryPrice : trade.entryPrice - exitPx) * multiplier * trade.units;
      const netPnl =
        convertQuotePnlToUsd(quotePnl, trade.symbol, exitPx) - (trade.commission || 0);
      return Number((netPnl / trade.riskAmount!).toFixed(2));
    }
    if (riskDist > 0) {
      return Number(
        (((isLong ? exitPx - trade.entryPrice : trade.entryPrice - exitPx)) / riskDist).toFixed(2)
      );
    }
    return actualNetR;
  };

  const plannedTpR = initTP ? computeExitR(initTP) : 2.0;

  let setAndForgetR: number | null = null;
  let isResolved = false;

  if ((initSL && riskDist > 0) || (initTP && hasRiskAmount && hasUnits)) {
    const effectiveBars = resolveEffectiveBarsForSetAndForget(trade, allBars, options);
    const openTimeMs = toMsTimestamp(trade.openTime);
    const scanBars = effectiveBars.filter((b) => toMsTimestamp(b.time) >= openTimeMs);
    const isMarketEntry =
      Array.isArray(trade.events) && trade.events.some((e) => e.action === 'ENTRY_MARKET');
    const isStopEntry =
      Array.isArray(trade.events) && trade.events.some((e) => e.action === 'ENTRY_STOP');

    for (const bar of scanBars) {
      const isEntryBar = toMsTimestamp(bar.time) === openTimeMs;
      // Market entries execute at bar close in replay, so skip entry-bar pre-fill wicks
      if (isEntryBar && isMarketEntry) {
        continue;
      }

      const isGapFill = isEntryBar
        ? isStopEntry
          ? (isLong ? bar.open >= trade.entryPrice : bar.open <= trade.entryPrice)
          : (isLong ? bar.open <= trade.entryPrice : bar.open >= trade.entryPrice)
        : false;
      const canTriggerTpOnBar = (() => {
        if (!isEntryBar) return true;
        if (isStopEntry || isGapFill) return true;
        if (!initTP) return false;
        return isLong ? bar.close >= initTP : bar.close <= initTP;
      })();
      const canGapExitTp = !isEntryBar || isGapFill;

      if (isLong) {
        // Conservative ordering: check SL before TP, apply gap-through open fill
        if (initSL) {
          if (!isEntryBar && bar.open <= initSL) {
            setAndForgetR = computeExitR(bar.open);
            isResolved = true;
            break;
          }
          if (bar.low <= initSL) {
            const exitPx = isEntryBar ? Math.min(bar.open, initSL) : initSL;
            setAndForgetR = computeExitR(exitPx);
            isResolved = true;
            break;
          }
        }
        if (canTriggerTpOnBar && initTP) {
          if (canGapExitTp && bar.open >= initTP) {
            setAndForgetR = computeExitR(bar.open);
            isResolved = true;
            break;
          }
          if (bar.high >= initTP) {
            setAndForgetR = computeExitR(initTP);
            isResolved = true;
            break;
          }
        }
      } else {
        if (initSL) {
          if (!isEntryBar && bar.open >= initSL) {
            setAndForgetR = computeExitR(bar.open);
            isResolved = true;
            break;
          }
          if (bar.high >= initSL) {
            const exitPx = isEntryBar ? Math.max(bar.open, initSL) : initSL;
            setAndForgetR = computeExitR(exitPx);
            isResolved = true;
            break;
          }
        }
        if (canTriggerTpOnBar && initTP) {
          if (canGapExitTp && bar.open <= initTP) {
            setAndForgetR = computeExitR(bar.open);
            isResolved = true;
            break;
          }
          if (bar.low <= initTP) {
            setAndForgetR = computeExitR(initTP);
            isResolved = true;
            break;
          }
        }
      }
    }
  }

  // 3. Fall back to persisted resolved value or earlyExitCategory only when real bars haven't hit SL/TP yet
  if (setAndForgetR === null) {
    if (typeof trade.setAndForgetR === 'number') {
      setAndForgetR = trade.setAndForgetR;
      isResolved = true;
    } else if (typeof trade.hypotheticalNetR === 'number') {
      setAndForgetR = trade.hypotheticalNetR;
      isResolved = true;
    } else if (trade.earlyExitCategory === '避险少亏') {
      setAndForgetR = -1.0;
      isResolved = true;
    } else if (trade.earlyExitCategory === '恐惧卖飞') {
      setAndForgetR = plannedTpR;
      isResolved = true;
    } else {
      setAndForgetR = actualNetR;
      isResolved = false;
    }
  }

  const interventionDeltaR = Number((actualNetR - setAndForgetR).toFixed(2));
  return {
    setAndForgetR,
    interventionDeltaR,
    isResolved,
  };
}
