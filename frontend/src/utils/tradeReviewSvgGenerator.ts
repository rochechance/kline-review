import type { BarData } from '../services/api';
import { getTradeDisplayNo, type ClosedTradeItem, type TradeEvent } from '../stores/tradingStore';
import { DrawingItem, escapeXml, normalizeDrawingType } from './vectorSerializer';
import { getSymbolDecimals } from './symbolUtils';

export interface TradeReviewSvgOptions {
  trade: ClosedTradeItem;
  bars?: BarData[];
  allBars?: BarData[];
  beforeBars?: BarData[];
  afterBars?: BarData[];
  startBarNumber?: number;
  timeframe?: string;
  pattern?: string;
  contextNotes?: string;
  executionNotes?: string;
  reviewNotes?: string;
  decisionStartBarIndex?: number;
  drawings?: DrawingItem[];
}

function mergeUniqueSortedBars(barLists: Array<BarData[] | undefined>): BarData[] {
  const byTime = new Map<number, BarData>();
  for (const list of barLists) {
    if (!list || list.length === 0) continue;
    for (const bar of list) {
      if (
        bar &&
        Number.isFinite(bar.time) &&
        Number.isFinite(bar.open) &&
        Number.isFinite(bar.high) &&
        Number.isFinite(bar.low) &&
        Number.isFinite(bar.close)
      ) {
        byTime.set(bar.time, bar);
      }
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/**
 * Resolves the 100-bar visible trade window for SVG rendering.
 * Never includes bars after the trade exit/close time.
 */
export function resolveTradeDisplayBars(
  trade: ClosedTradeItem,
  allBars: BarData[] = [],
  visibleBars: BarData[] = []
): BarData[] {
  let bars: BarData[] = [];
  if (allBars && allBars.length > 0) {
    const exitSec = trade.closeTime ? toEpochSec(trade.closeTime) : 0;
    let targetIdx = -1;
    if (exitSec > 0) {
      for (let i = allBars.length - 1; i >= 0; i--) {
        if (allBars[i].time <= exitSec) {
          targetIdx = i;
          break;
        }
      }
    }
    if (targetIdx === -1 && trade.barsSnapshot && trade.barsSnapshot.length > 0) {
      const lastSnapTime = trade.barsSnapshot[trade.barsSnapshot.length - 1].time;
      targetIdx = allBars.findIndex((b) => b.time === lastSnapTime);
    }
    if (targetIdx === -1 && visibleBars.length > 0) {
      const lastVisibleTime = visibleBars[visibleBars.length - 1].time;
      targetIdx = allBars.findIndex((b) => b.time === lastVisibleTime);
    }
    if (targetIdx === -1) {
      targetIdx = allBars.length - 1;
    }
    const start = Math.max(0, targetIdx - 99);
    const slice = allBars.slice(start, targetIdx + 1);
    if (slice.length > 0) {
      bars = slice;
    }
  }

  if (bars.length === 0) {
    if (trade.barsSnapshot && trade.barsSnapshot.length > 0) {
      bars = [...trade.barsSnapshot];
    } else if (visibleBars && visibleBars.length > 0) {
      bars = [...visibleBars];
    }
  }

  return bars.length > 100 ? bars.slice(-100) : bars;
}

function toEpochSec(ts: number): number {
  return ts > 1e11 ? Math.floor(ts / 1000) : Math.floor(ts);
}

function formatTime(ts: number): string {
  if (!ts) return '-';
  try {
    const sec = toEpochSec(ts);
    const d = new Date(sec * 1000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}`;
  } catch {
    return '-';
  }
}

function resolveBarIndex(bars: BarData[], ts: number, fallbackIdx: number): number {
  if (!bars.length || !Number.isFinite(ts)) return fallbackIdx;
  const sec = toEpochSec(ts);
  const found = bars.findIndex((b) => b.time >= sec);
  if (found >= 0) return Math.min(bars.length - 1, found);
  return bars.length - 1;
}

export function formatSvgPrice(price: number, symbol?: string): string {
  if (isNaN(price) || !isFinite(price)) return '';
  const decimals = getSymbolDecimals(symbol);
  return price.toFixed(decimals);
}

/**
 * Generates an authentic pure-white monochrome TradingView-style Trade Review SVG.
 * Dimensions: 1200 x 800 (generous height, full vertical candle stretching).
 * - Pure white background (#ffffff) with subtle faint neutral gray grid lines (#e5e5e5).
 * - Strict Monochrome: hollow bull candles (white body, black border), solid bear candles (black fill), black wicks.
 * - Order line labels (EP, iSL, iTP) positioned on the leftmost side (x = chartX1 + 4, text-anchor="start").
 * - Clean directional monochrome arrows for entry and exit (no H0/L0 text or bubbles).
 * - Completely removed diagonal connecting line between entry and exit/SL.
 * - EMA 20, order lines, arrows, buttons, and HUD text in pure black (#000000).
 * - Single-line concise plain English text header:
 *   e.g. BTCUSDT 5m | LONG | PnL: +40.00 (+0.40%) | RR: 1:2.0 | EP: 61200.0 | Exit: 61800.0 | 2026-03-15
 */
export function generateTradeReviewSvg(options: TradeReviewSvgOptions): string {
  const { trade, timeframe = '5m' } = options;
  const rawSide = String(trade.side || 'long').trim().toLowerCase();
  const isLong = rawSide === 'long' || rawSide === 'buy' || rawSide === '做多' || rawSide === '多';
  const directionLabel = isLong ? 'LONG' : 'SHORT';

  const stopLossPrice =
    trade.initialStopLossPrice ??
    trade.stopLossPrice;
  const takeProfitPrice =
    trade.initialTakeProfitPrice ??
    trade.takeProfitPrice;

  const rawPat = options.pattern ?? trade.pattern;
  const cleanRawPat = typeof rawPat === 'string' ? rawPat.trim() : '';
  let pattern: string;
  if (trade.tags && trade.tags.length > 0) {
    const tagsStr = trade.tags.join(' + ');
    if (!cleanRawPat || cleanRawPat === 'BO+PB (H2)' || cleanRawPat === 'BO+PB (L2)') {
      pattern = tagsStr;
    } else if (!cleanRawPat.includes(tagsStr)) {
      pattern = `${cleanRawPat} (${tagsStr})`;
    } else {
      pattern = cleanRawPat;
    }
  } else {
    pattern = cleanRawPat;
  }
  const pnl = trade.pnl ?? 0;
  const pnlPercent = trade.pnlPercent ?? 0;
  const pnlText = pnl >= 0 ? `+${pnl.toFixed(2)}` : `-${Math.abs(pnl).toFixed(2)}`;
  const pctText = pnlPercent >= 0 ? `+${pnlPercent.toFixed(2)}%` : `${pnlPercent.toFixed(2)}%`;
  const outcome = pnl >= 0 ? 'Win' : 'Loss';

  // Calculate signed realized R-multiple by direction
  const risk = stopLossPrice !== undefined ? Math.abs(trade.entryPrice - stopLossPrice) : NaN;
  const signedReward = isLong
    ? trade.exitPrice - trade.entryPrice
    : trade.entryPrice - trade.exitPrice;
  const rrText =
    Number.isFinite(risk) && risk > 1e-12 && Number.isFinite(signedReward)
      ? `${signedReward >= 0 ? '+' : ''}${(signedReward / risk).toFixed(2)}R`
      : typeof trade.netR === 'number' && Number.isFinite(trade.netR)
      ? `${trade.netR >= 0 ? '+' : ''}${trade.netR.toFixed(2)}R`
      : 'N/A';

  const slNote =
    stopLossPrice !== undefined && Number.isFinite(stopLossPrice)
      ? `, Stop Loss (SL ${formatSvgPrice(stopLossPrice, trade.symbol)})`
      : '';
  const tpNote =
    takeProfitPrice !== undefined && Number.isFinite(takeProfitPrice)
      ? `, Target (TP ${formatSvgPrice(takeProfitPrice, trade.symbol)})`
      : '';

  const contextNotes =
    options.contextNotes ??
    trade.notesContext ??
    (isLong
      ? 'Breakout from narrow range consolidation, EMA 20 sloping upward.'
      : 'Breakdown from narrow range consolidation, EMA 20 sloping downward.');
  const executionNotes =
    options.executionNotes ??
    trade.notesExecution ??
    (isLong
      ? `Pullback to EMA 20 confirmed entry (EP ${formatSvgPrice(trade.entryPrice, trade.symbol)})${slNote}${tpNote}.`
      : `Rally to EMA 20 confirmed entry (EP ${formatSvgPrice(trade.entryPrice, trade.symbol)})${slNote}${tpNote}.`);
  const reviewNotes =
    options.reviewNotes ??
    trade.notesReview ??
    'Trade executed strictly according to plan. Maintained discipline and risk-reward ratio.';

  // Bars processing: strictly guarantee exactly 100 bars
  let bars: BarData[] = options.bars && options.bars.length > 0
    ? [...options.bars]
    : trade.barsSnapshot && trade.barsSnapshot.length > 0
    ? [...trade.barsSnapshot]
    : [];

  // Look backwards in beforeBars/allBars if fewer than 100 bars (strictly capped at targetIdx + 1 to prevent future bar leakage)
  if (bars.length < 100 && ((options.allBars && options.allBars.length > 0) || (options.beforeBars && options.beforeBars.length > 0))) {
    const backwardPool = mergeUniqueSortedBars([options.beforeBars, options.allBars, bars]);
    if (backwardPool.length > 0) {
      const refTime =
        bars.length > 0
          ? bars[bars.length - 1].time
          : trade.closeTime
          ? toEpochSec(trade.closeTime)
          : 0;
      let targetIdx = -1;
      if (refTime > 0) {
        for (let i = backwardPool.length - 1; i >= 0; i--) {
          if (backwardPool[i].time <= refTime) {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx === -1) {
        targetIdx = backwardPool.length - 1;
      }
      const start = Math.max(0, targetIdx - 99);
      const slice = backwardPool.slice(start, targetIdx + 1);
      if (slice.length > bars.length) {
        bars = slice;
      }
    }
  }

  // Strictly guarantee exactly 100 bars
  if (bars.length === 0) {
    const basePrice = trade.entryPrice > 0 ? trade.entryPrice : 5000;
    const baseTimeSec = trade.openTime
      ? toEpochSec(trade.openTime)
      : Math.floor(Date.now() / 1000);
    bars = Array.from({ length: 100 }, (_, i) => {
      const time = baseTimeSec - (100 - i) * 300;
      const trend = (i - 50) * 0.25;
      const open = Number((basePrice + trend + Math.sin(i / 6) * 6).toFixed(2));
      const high = Number((open + Math.random() * 4 + 1).toFixed(2));
      const low = Number((open - Math.random() * 4 - 1).toFixed(2));
      const close = Number(((open + high + low) / 3).toFixed(2));
      return { time, open, high, low, close, volume: 100 + (i % 7) * 25 };
    });
  } else if (bars.length < 100) {
    const needed = 100 - bars.length;
    const firstBar = bars[0];
    const rawStep = bars.length > 1 ? bars[1].time - bars[0].time : 300;
    const timeStep = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 300;
    const syntheticLeading: BarData[] = [];
    for (let i = needed; i >= 1; i--) {
      const t = firstBar.time - i * timeStep;
      syntheticLeading.push({
        time: t,
        open: firstBar.open,
        high: Math.max(firstBar.open, firstBar.close),
        low: Math.min(firstBar.open, firstBar.close),
        close: firstBar.open,
        volume: firstBar.volume || 100,
      });
    }
    bars = [...syntheticLeading, ...bars];
  } else if (bars.length > 100) {
    bars = bars.slice(-100);
  }

  const N = bars.length;

  // Calculate startBarNumber
  let startBarNumber = options.startBarNumber ?? trade.startBarNumber;
  if (!startBarNumber && options.allBars && options.allBars.length > 0 && bars.length > 0) {
    const firstFound = options.allBars.findIndex((b) => b.time === bars[0].time);
    if (firstFound >= 0) {
      startBarNumber = firstFound + 1;
    } else {
      for (let i = 0; i < bars.length; i++) {
        const idx = options.allBars.findIndex((b) => b.time === bars[i].time);
        if (idx >= 0) {
          startBarNumber = idx + 1 - i;
          break;
        }
      }
    }
  }
  if (!startBarNumber && trade.exitBarNumber && bars.length > 0) {
    startBarNumber = Math.max(1, trade.exitBarNumber - bars.length + 1);
  }
  if (!startBarNumber) {
    startBarNumber = 1;
  }

  // Generous Canvas Dimensions: 1200 x 800 (prevents flat squished view)
  const W = 1200;
  const H = 800;
  const chartX1 = 30.0;
  const chartX2 = 1170.0;
  const chartW = chartX2 - chartX1;
  const xStep = N > 1 ? chartW / (N - 1) : 11.515;
  const candleW = Math.max(4.0, Math.min(8.5, xStep * 0.68));

  // Generous vertical span: 700px for candlesticks (chartYTop=50, chartYBottom=750)
  const chartYTop = 50.0;
  const chartYBottom = 750.0;
  const chartH = chartYBottom - chartYTop;

  // Determine price bounds including trade levels with tight padding to maximize candle vertical height
  const candleMin = Math.min(...bars.map((b) => b.low));
  const candleMax = Math.max(...bars.map((b) => b.high));
  const candleSpan = Math.max(candleMax - candleMin, 0.00001);

  // Allow levels to extend at most 40% outside the candle range so candles are never squashed
  const clampMin = candleMin - candleSpan * 0.4;
  const clampMax = candleMax + candleSpan * 0.4;
  const clampPrice = (p: number) => Math.max(clampMin, Math.min(clampMax, p));

  const allPrices: number[] = [candleMin, candleMax];
  if (trade.entryPrice > 0) allPrices.push(clampPrice(trade.entryPrice));
  if (trade.exitPrice > 0) allPrices.push(clampPrice(trade.exitPrice));
  if (stopLossPrice !== undefined && Number.isFinite(stopLossPrice)) allPrices.push(clampPrice(stopLossPrice));
  if (takeProfitPrice !== undefined && Number.isFinite(takeProfitPrice)) allPrices.push(clampPrice(takeProfitPrice));

  const minPrice = Math.min(...allPrices);
  const maxPrice = Math.max(...allPrices);
  const priceSpan = maxPrice - minPrice;
  const pricePad = Math.max(priceSpan * 0.05, Math.abs(maxPrice) * 0.0005, 0.00001);
  const pMin = minPrice - pricePad;
  const pMax = maxPrice + pricePad;

  const priceToY = (price: number): number => {
    if (pMax <= pMin) return chartYTop + chartH / 2;
    const ratio = (price - pMin) / (pMax - pMin);
    return chartYBottom - ratio * chartH;
  };

  // EMA 20 computation
  const emaPeriod = 20;
  const kEma = 2 / (emaPeriod + 1);
  const emaValues: number[] = [];
  let prevEma = bars[0].close;
  for (let i = 0; i < N; i++) {
    if (i === 0) {
      emaValues.push(prevEma);
    } else {
      const cur = bars[i].close * kEma + prevEma * (1 - kEma);
      emaValues.push(cur);
      prevEma = cur;
    }
  }

  // Construct EMA Path
  let emaPath = `M ${chartX1.toFixed(1)},${priceToY(emaValues[0]).toFixed(1)}`;
  for (let i = 1; i < N; i++) {
    const x = chartX1 + i * xStep;
    const y = priceToY(emaValues[i]);
    emaPath += ` L ${x.toFixed(1)},${y.toFixed(1)}`;
  }

  // Candlesticks SVG (Classic Monochrome: Hollow Bull #ffffff with #000000 border, Solid Bear #000000)
  let candlesSvg = '';
  for (let i = 0; i < N; i++) {
    const b = bars[i];
    const x = chartX1 + i * xStep;
    const hy = priceToY(b.high);
    const ly = priceToY(b.low);
    const oy = priceToY(b.open);
    const cy = priceToY(b.close);
    const isBull = b.close >= b.open;
    const bodyTop = Math.min(oy, cy);
    const bodyH = Math.max(1.0, Math.abs(oy - cy));
    const bodyFill = isBull ? '#ffffff' : '#000000';
    const realBar = startBarNumber + i;

    // Candle group: wick is black line, body is hollow white or solid black
    candlesSvg += `      <g class="candle-step" data-bar="${realBar}"><line x1="${x.toFixed(1)}" y1="${hy.toFixed(1)}" x2="${x.toFixed(1)}" y2="${ly.toFixed(1)}" stroke="#000000" stroke-width="1.0"/><rect x="${(x - candleW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${candleW.toFixed(1)}" height="${bodyH.toFixed(1)}" fill="${bodyFill}" stroke="#000000" stroke-width="1.0"/></g>\n`;
  }

  // Determine entry and exit bar indices
  let entryBarIndex = Math.min(N - 2, Math.max(1, Math.floor(N * 0.53)));
  let exitBarIndex = Math.min(N - 1, Math.max(entryBarIndex + 1, Math.floor(N * 0.75)));
  let decisionStartBarIndex = options.decisionStartBarIndex ?? Math.max(0, entryBarIndex - 15);

  if (trade.openTime && bars[0]?.time) {
    const openSec = toEpochSec(trade.openTime);
    const foundEntry = bars.findIndex((b) => b.time >= openSec);
    if (foundEntry >= 0) {
      entryBarIndex = Math.min(N - 1, foundEntry);
      decisionStartBarIndex = options.decisionStartBarIndex ?? Math.max(0, entryBarIndex - 15);
    }
  }
  if (trade.closeTime && bars[0]?.time) {
    const closeSec = toEpochSec(trade.closeTime);
    const foundExit = bars.findIndex((b) => b.time >= closeSec);
    if (foundExit >= 0) {
      exitBarIndex = Math.min(N - 1, Math.max(entryBarIndex, foundExit));
    }
  }

  const realEntryBar = startBarNumber + entryBarIndex;
  const realExitBar = startBarNumber + exitBarIndex;
  const realDecisionStartBar = startBarNumber + decisionStartBarIndex;

  // Time Scale numbers (Monochrome neutral text, dense scale: every 4 bars, guaranteed last bar)
  let timeAxisSvg = '';
  const renderedBarIndices = new Set<number>();
  for (let i = 0; i < N; i += 4) {
    renderedBarIndices.add(i);
  }
  if (N > 0) {
    renderedBarIndices.add(N - 1);
  }
  const sortedIndices = Array.from(renderedBarIndices).sort((a, b) => a - b);
  if (sortedIndices.length >= 2) {
    const last = sortedIndices[sortedIndices.length - 1];
    const prev = sortedIndices[sortedIndices.length - 2];
    if (last - prev < 2) {
      sortedIndices.splice(sortedIndices.length - 2, 1);
    }
  }
  for (const i of sortedIndices) {
    const x = chartX1 + i * xStep;
    const barNum = startBarNumber + i;
    timeAxisSvg += `      <text class="candle-step-time" data-bar="${barNum}" x="${x.toFixed(1)}" y="${(chartYBottom + 22).toFixed(1)}" fill="#000000" font-size="9" text-anchor="middle" font-family="monospace">${barNum}</text>\n`;
  }

  // Order Level Lines & Clean Minimal Plain Text Labels on the FAR LEFT (subtle sparse dashes for 1-bit B&W + 0.5 opacity)
  let orderLevelsSvg = '';
  const entryY = Math.max(chartYTop, Math.min(chartYBottom, priceToY(trade.entryPrice)));

  const entryX = chartX1 + entryBarIndex * xStep;
  const rawExitX =
    exitBarIndex === entryBarIndex
      ? entryX
      : Math.max(entryX + 15, chartX1 + exitBarIndex * xStep);
  const exitX = Math.max(chartX1, Math.min(chartX2, rawExitX));
  const labelLeftX = (chartX1 + 4).toFixed(1);

  // Entry Price line & text (sparse 2,6 dash, 0.6px width, 0.5 opacity; text crisp on leftmost side)
  orderLevelsSvg += `      <g class="trade-overlay-lines" data-entry-bar="${realEntryBar}">
        <line x1="${chartX1.toFixed(1)}" y1="${entryY.toFixed(1)}" x2="${chartX2.toFixed(1)}" y2="${entryY.toFixed(1)}" stroke="#000000" stroke-width="0.6" stroke-opacity="0.5" stroke-dasharray="2,6"/>
        <text x="${labelLeftX}" y="${(entryY - 3).toFixed(1)}" text-anchor="start" fill="#000000" font-size="10" font-weight="600" font-family="monospace">EP ${formatSvgPrice(trade.entryPrice, trade.symbol)}</text>
      </g>\n`;

  // Stop Loss line & text (sparse 2,6 dash, 0.6px width, 0.5 opacity; text crisp on leftmost side)
  if (stopLossPrice !== undefined && Number.isFinite(stopLossPrice)) {
    const slY = Math.max(chartYTop, Math.min(chartYBottom, priceToY(stopLossPrice)));
    orderLevelsSvg += `      <g class="trade-overlay-lines" data-entry-bar="${realEntryBar}">
        <line x1="${chartX1.toFixed(1)}" y1="${slY.toFixed(1)}" x2="${chartX2.toFixed(1)}" y2="${slY.toFixed(1)}" stroke="#000000" stroke-width="0.6" stroke-opacity="0.5" stroke-dasharray="2,6"/>
        <text x="${labelLeftX}" y="${(slY - 3).toFixed(1)}" text-anchor="start" fill="#000000" font-size="10" font-weight="600" font-family="monospace">iSL ${formatSvgPrice(stopLossPrice, trade.symbol)}</text>
      </g>\n`;
  }

  // Take Profit line & text (sparse 2,6 dash, 0.6px width, 0.5 opacity; text crisp on leftmost side)
  if (takeProfitPrice !== undefined && Number.isFinite(takeProfitPrice)) {
    const tpY = Math.max(chartYTop, Math.min(chartYBottom, priceToY(takeProfitPrice)));
    orderLevelsSvg += `      <g class="trade-overlay-lines" data-entry-bar="${realEntryBar}">
        <line x1="${chartX1.toFixed(1)}" y1="${tpY.toFixed(1)}" x2="${chartX2.toFixed(1)}" y2="${tpY.toFixed(1)}" stroke="#000000" stroke-width="0.6" stroke-opacity="0.5" stroke-dasharray="2,6"/>
        <text x="${labelLeftX}" y="${(tpY - 3).toFixed(1)}" text-anchor="start" fill="#000000" font-size="10" font-weight="600" font-family="monospace">iTP ${formatSvgPrice(takeProfitPrice, trade.symbol)}</text>
      </g>\n`;
  }

  // Note: Diagonal trajectory line between entry and exit/SL has been completely removed per requirements.

  // Entry, Add-on and Exit Markers: Clean Monochrome Arrows with Tails (Stem + Arrowhead)
  const entryCandleLowY = priceToY(bars[entryBarIndex]?.low ?? trade.entryPrice);
  const entryCandleHighY = priceToY(bars[entryBarIndex]?.high ?? trade.entryPrice);
  const exitCandleLowY = priceToY(bars[exitBarIndex]?.low ?? trade.exitPrice);
  const exitCandleHighY = priceToY(bars[exitBarIndex]?.high ?? trade.exitPrice);

  const initialEntryEvent = trade.events?.find(
    (e) => e.action === 'ENTRY_LIMIT' || e.action === 'ENTRY_STOP' || e.action === 'ENTRY_MARKET'
  );
  const initialRiskPct = initialEntryEvent?.riskPercentage ?? trade.riskPercentage ?? 1;
  const initialRiskText = `${initialRiskPct}%`;

  let decisionOverlaysSvg = '';
  if (isLong) {
    // Long Entry: Upward arrow with stem/tail below entry candle, risk percentage below arrow
    decisionOverlaysSvg += `      <g class="trade-overlay-entry" data-entry-bar="${realEntryBar}">
        <line x1="${entryX.toFixed(1)}" y1="${(entryCandleLowY + 10).toFixed(1)}" x2="${entryX.toFixed(1)}" y2="${(entryCandleLowY + 22).toFixed(1)}" stroke="#000000" stroke-width="1.5" stroke-linecap="round"/>
        <polygon points="${entryX.toFixed(1)},${(entryCandleLowY + 3).toFixed(1)} ${(entryX - 4).toFixed(1)},${(entryCandleLowY + 10).toFixed(1)} ${(entryX + 4).toFixed(1)},${(entryCandleLowY + 10).toFixed(1)}" fill="#000000"/>
        <text x="${entryX.toFixed(1)}" y="${(entryCandleLowY + 33).toFixed(1)}" text-anchor="middle" fill="#000000" font-size="9" font-weight="600" font-family="monospace">${initialRiskText}</text>
      </g>\n`;

    // Long Exit: Downward arrow with stem/tail above exit candle
    decisionOverlaysSvg += `      <g class="trade-overlay-exit" data-exit-bar="${realExitBar}">
        <line x1="${exitX.toFixed(1)}" y1="${(exitCandleHighY - 10).toFixed(1)}" x2="${exitX.toFixed(1)}" y2="${(exitCandleHighY - 22).toFixed(1)}" stroke="#000000" stroke-width="1.5" stroke-linecap="round"/>
        <polygon points="${exitX.toFixed(1)},${(exitCandleHighY - 3).toFixed(1)} ${(exitX - 4).toFixed(1)},${(exitCandleHighY - 10).toFixed(1)} ${(exitX + 4).toFixed(1)},${(exitCandleHighY - 10).toFixed(1)}" fill="#000000"/>
      </g>\n`;
  } else {
    // Short Entry: Downward arrow with stem/tail above entry candle, risk percentage above arrow
    decisionOverlaysSvg += `      <g class="trade-overlay-entry" data-entry-bar="${realEntryBar}">
        <line x1="${entryX.toFixed(1)}" y1="${(entryCandleHighY - 10).toFixed(1)}" x2="${entryX.toFixed(1)}" y2="${(entryCandleHighY - 22).toFixed(1)}" stroke="#000000" stroke-width="1.5" stroke-linecap="round"/>
        <polygon points="${entryX.toFixed(1)},${(entryCandleHighY - 3).toFixed(1)} ${(entryX - 4).toFixed(1)},${(entryCandleHighY - 10).toFixed(1)} ${(entryX + 4).toFixed(1)},${(entryCandleHighY - 10).toFixed(1)}" fill="#000000"/>
        <text x="${entryX.toFixed(1)}" y="${(entryCandleHighY - 26).toFixed(1)}" text-anchor="middle" fill="#000000" font-size="9" font-weight="600" font-family="monospace">${initialRiskText}</text>
      </g>\n`;

    // Short Exit: Upward arrow with stem/tail below exit candle
    decisionOverlaysSvg += `      <g class="trade-overlay-exit" data-exit-bar="${realExitBar}">
        <line x1="${exitX.toFixed(1)}" y1="${(exitCandleLowY + 10).toFixed(1)}" x2="${exitX.toFixed(1)}" y2="${(exitCandleLowY + 22).toFixed(1)}" stroke="#000000" stroke-width="1.5" stroke-linecap="round"/>
        <polygon points="${exitX.toFixed(1)},${(exitCandleLowY + 3).toFixed(1)} ${(exitX - 4).toFixed(1)},${(exitCandleLowY + 10).toFixed(1)} ${(exitX + 4).toFixed(1)},${(exitCandleLowY + 10).toFixed(1)}" fill="#000000"/>
      </g>\n`;
  }

  // Add-on entries: Draw identical entry arrows with risk percentage
  const addOnEvents = (trade.events || []).filter((e) => e.action === 'ADD_ON');
  for (const addOn of addOnEvents) {
    const addOnBarIdx = resolveBarIndex(bars, addOn.timestamp, entryBarIndex);
    const realAddOnBar = startBarNumber + addOnBarIdx;
    const addOnX = chartX1 + addOnBarIdx * xStep;
    const addOnCandleLowY = priceToY(bars[addOnBarIdx]?.low ?? addOn.price ?? trade.entryPrice);
    const addOnCandleHighY = priceToY(bars[addOnBarIdx]?.high ?? addOn.price ?? trade.entryPrice);
    const addOnRiskPct = addOn.riskPercentage ?? 1;
    const addOnRiskText = `${addOnRiskPct}%`;

    if (isLong) {
      decisionOverlaysSvg += `      <g class="trade-overlay-entry" data-entry-bar="${realAddOnBar}">
        <line x1="${addOnX.toFixed(1)}" y1="${(addOnCandleLowY + 10).toFixed(1)}" x2="${addOnX.toFixed(1)}" y2="${(addOnCandleLowY + 22).toFixed(1)}" stroke="#000000" stroke-width="1.5" stroke-linecap="round"/>
        <polygon points="${addOnX.toFixed(1)},${(addOnCandleLowY + 3).toFixed(1)} ${(addOnX - 4).toFixed(1)},${(addOnCandleLowY + 10).toFixed(1)} ${(addOnX + 4).toFixed(1)},${(addOnCandleLowY + 10).toFixed(1)}" fill="#000000"/>
        <text x="${addOnX.toFixed(1)}" y="${(addOnCandleLowY + 33).toFixed(1)}" text-anchor="middle" fill="#000000" font-size="9" font-weight="600" font-family="monospace">${addOnRiskText}</text>
      </g>\n`;
    } else {
      decisionOverlaysSvg += `      <g class="trade-overlay-entry" data-entry-bar="${realAddOnBar}">
        <line x1="${addOnX.toFixed(1)}" y1="${(addOnCandleHighY - 10).toFixed(1)}" x2="${addOnX.toFixed(1)}" y2="${(addOnCandleHighY - 22).toFixed(1)}" stroke="#000000" stroke-width="1.5" stroke-linecap="round"/>
        <polygon points="${addOnX.toFixed(1)},${(addOnCandleHighY - 3).toFixed(1)} ${(addOnX - 4).toFixed(1)},${(addOnCandleHighY - 10).toFixed(1)} ${(addOnX + 4).toFixed(1)},${(addOnCandleHighY - 10).toFixed(1)}" fill="#000000"/>
        <text x="${addOnX.toFixed(1)}" y="${(addOnCandleHighY - 26).toFixed(1)}" text-anchor="middle" fill="#000000" font-size="9" font-weight="600" font-family="monospace">${addOnRiskText}</text>
      </g>\n`;
    }
  }

  // Helper functions for user drawings coordinate mapping
  const getTimeX = (timeSec: number): number => {
    const sec = toEpochSec(timeSec);
    if (sec <= bars[0].time) return chartX1;
    if (sec >= bars[N - 1].time) return chartX2;
    for (let i = 0; i < N - 1; i++) {
      if (bars[i].time <= sec && sec <= bars[i + 1].time) {
        const span = bars[i + 1].time - bars[i].time;
        const frac = span > 0 ? (sec - bars[i].time) / span : 0;
        return chartX1 + (i + frac) * xStep;
      }
    }
    return chartX2;
  };

  const endBarNumber = startBarNumber + N - 1;
  const lastBarSec = bars[N - 1]?.time ?? 0;

  const isFutureDrawing = (d: DrawingItem): boolean => {
    if (d.createdTime !== undefined && d.createdTime > 0 && toEpochSec(d.createdTime) > lastBarSec) {
      return true;
    }
    if (d.createdBarIndex !== undefined && d.createdBarIndex > endBarNumber) {
      return true;
    }
    if (
      d.createdTime === undefined &&
      d.createdBarIndex === undefined &&
      d.points &&
      d.points.length > 0 &&
      toEpochSec(d.points[0].time) > lastBarSec
    ) {
      return true;
    }
    return false;
  };

  const getRelBarIdx = (d: DrawingItem): number => {
    if (d.createdBarIndex !== undefined) {
      return Math.min(endBarNumber, d.createdBarIndex);
    }
    if (d.createdTime) {
      const sec = toEpochSec(d.createdTime);
      for (let i = 0; i < N; i++) {
        if (bars[i].time >= sec) return startBarNumber + i;
      }
    }
    if (d.points && d.points.length > 0) {
      const sec = toEpochSec(d.points[0].time);
      for (let i = 0; i < N; i++) {
        if (bars[i].time >= sec) return startBarNumber + i;
      }
    }
    return startBarNumber;
  };

  const visibleDrawings = (options.drawings || []).filter((d) => !isFutureDrawing(d));

  // Generate User Drawings SVG (Monochrome #000000, transparent black fill)
  let drawingsSvg = '';
  if (visibleDrawings.length > 0) {
    for (const d of visibleDrawings) {
      const relBar = getRelBarIdx(d);
      const normType = normalizeDrawingType(d.type);
      const color = '#000000';
      const lineWidth = d.properties?.lineWidth || 1.2;

      if (normType === 'trendline' && d.points.length >= 2) {
        const x1 = getTimeX(d.points[0].time);
        const y1 = priceToY(d.points[0].price);
        const x2 = getTimeX(d.points[1].time);
        const y2 = priceToY(d.points[1].price);
        drawingsSvg += `      <line class="review-drawing" data-created-bar="${relBar}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="${lineWidth}" stroke-linecap="round"/>\n`;
      } else if (normType === 'ray' && d.points.length >= 1) {
        const x1 = getTimeX(d.points[0].time);
        const y1 = priceToY(d.points[0].price);
        drawingsSvg += `      <line class="review-drawing" data-created-bar="${relBar}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${chartX2.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${color}" stroke-width="${lineWidth}" stroke-linecap="round"/>\n`;
      } else if (normType === 'rect' && d.points.length >= 2) {
        const x1 = getTimeX(d.points[0].time);
        const y1 = priceToY(d.points[0].price);
        const x2 = getTimeX(d.points[1].time);
        const y2 = priceToY(d.points[1].price);
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(2, Math.abs(x2 - x1));
        const rh = Math.max(2, Math.abs(y2 - y1));
        const fillColor = 'rgba(0, 0, 0, 0.06)';
        drawingsSvg += `      <rect class="review-drawing" data-created-bar="${relBar}" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${fillColor}" stroke="${color}" stroke-width="${lineWidth}"/>\n`;
      } else if (normType === 'fibonacci' && d.points.length >= 2) {
        const x1 = getTimeX(d.points[0].time);
        const x2 = getTimeX(d.points[1].time);
        const leftX = Math.min(x1, x2);
        const rightX = Math.max(x1, x2, leftX + 160);
        const p1 = d.points[0].price;
        const p2 = d.points[1].price;
        [0, 0.382, 0.5, 0.618, 1].forEach((lvl) => {
          const price = p1 + (p2 - p1) * lvl;
          const y = priceToY(price);
          drawingsSvg += `      <g class="review-drawing" data-created-bar="${relBar}"><line x1="${leftX.toFixed(1)}" y1="${y.toFixed(1)}" x2="${rightX.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${escapeXml(color)}" stroke-width="1.2"/><text x="${(rightX + 4).toFixed(1)}" y="${(y + 3).toFixed(1)}" fill="${escapeXml(color)}" font-size="8.5">${(lvl * 100).toFixed(1)}% (${formatSvgPrice(price, trade.symbol)})</text></g>\n`;
        });
      } else if (normType === 'text' && d.points.length >= 1) {
        const x1 = getTimeX(d.points[0].time);
        const y1 = priceToY(d.points[0].price);
        const textContent = d.properties?.text || 'Replay Note';
        drawingsSvg += `      <g class="review-drawing" data-created-bar="${relBar}"><text x="${x1.toFixed(1)}" y="${y1.toFixed(1)}" font-size="10" fill="${color}" font-weight="500">${escapeXml(textContent)}</text></g>\n`;
      } else if (normType === 'position' && d.points.length >= 1) {
        const p0 = d.points[0];
        const p1 = d.points[1];
        const p2 = d.points[2];
        const startX = getTimeX(p0.time);
        const endX = p1 ? getTimeX(p1.time) : Math.min(chartX2, startX + 100);
        const entryY = priceToY(p0.price);
        const targetPrice = d.properties?.targetPrice ?? (p1 ? p1.price : p0.price * 1.01);
        const stopPrice = d.properties?.stopPrice ?? (p2 ? p2.price : p0.price * 0.99);
        const targetY = priceToY(targetPrice);
        const stopY = priceToY(stopPrice);
        const minX = Math.min(startX, endX);
        const w = Math.max(Math.abs(endX - startX), 60);

        const targetTop = Math.min(entryY, targetY);
        const targetH = Math.max(Math.abs(entryY - targetY), 2);
        const stopTop = Math.min(entryY, stopY);
        const stopH = Math.max(Math.abs(entryY - stopY), 2);

        // Monochrome TradingView style: clean outlines and faint transparent fills
        drawingsSvg += `      <g class="review-drawing" data-created-bar="${relBar}">
        <rect x="${minX.toFixed(1)}" y="${targetTop.toFixed(1)}" width="${w.toFixed(1)}" height="${targetH.toFixed(1)}" fill="rgba(0, 0, 0, 0.04)" stroke="#000000" stroke-width="0.8"/>
        <rect x="${minX.toFixed(1)}" y="${stopTop.toFixed(1)}" width="${w.toFixed(1)}" height="${stopH.toFixed(1)}" fill="rgba(0, 0, 0, 0.08)" stroke="#000000" stroke-width="0.8"/>
        <line x1="${minX.toFixed(1)}" y1="${entryY.toFixed(1)}" x2="${(minX + w).toFixed(1)}" y2="${entryY.toFixed(1)}" stroke="#000000" stroke-width="1.0"/>
      </g>\n`;
      } else if (normType === 'measure' && d.points.length >= 2) {
        const x1 = getTimeX(d.points[0].time);
        const y1 = priceToY(d.points[0].price);
        const x2 = getTimeX(d.points[1].time);
        const y2 = priceToY(d.points[1].price);
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(2, Math.abs(x2 - x1));
        const rh = Math.max(2, Math.abs(y2 - y1));
        drawingsSvg += `      <rect class="review-drawing" data-created-bar="${relBar}" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="rgba(0, 0, 0, 0.05)" stroke="${color}" stroke-width="${lineWidth}" stroke-dasharray="3,3"/>\n`;
      }
    }
  }

  // Format Timestamps - strictly calculate opening candle date (YYYY-MM-DD)
  const openTimeStr = trade.openTime ? formatTime(trade.openTime) : '-';
  const openBarTime =
    bars && entryBarIndex >= 0 && bars[entryBarIndex]?.time
      ? bars[entryBarIndex].time
      : trade.openTime
      ? toEpochSec(trade.openTime)
      : 0;
  let entryDateStr = '';
  if (openBarTime > 0) {
    const openBarSec = toEpochSec(openBarTime);
    const openDate = new Date(openBarSec * 1000);
    const yyyy = openDate.getFullYear();
    const mm = String(openDate.getMonth() + 1).padStart(2, '0');
    const dd = String(openDate.getDate()).padStart(2, '0');
    entryDateStr = `${yyyy}-${mm}-${dd}`;
  }

  // Single-line concise plain English text (NO frame, NO bubble, NO colors, NO background)
  const singleLineEnglish = `${trade.symbol} ${timeframe} | ${directionLabel} | PnL: ${pnlText} (${pctText}) | RR: ${rrText} | EP: ${formatSvgPrice(trade.entryPrice, trade.symbol)} | Exit: ${formatSvgPrice(trade.exitPrice, trade.symbol)}${entryDateStr ? ` | ${entryDateStr}` : ''}`;

  // Build chronological intraday action event stream
  const rawEvents: TradeEvent[] =
    trade.events && trade.events.length > 0
      ? trade.events
      : [
          {
            timestamp: trade.openTime,
            action: 'ENTRY_MARKET',
            price: trade.entryPrice,
            units: trade.units,
          },
          {
            timestamp: trade.closeTime,
            action: 'EXIT_MANUAL',
            price: trade.exitPrice,
            units: trade.units,
          },
        ];

  const serializedEvents = rawEvents.map((ev) => ({
    barIndex: resolveBarIndex(bars, ev.timestamp, entryBarIndex) + 1,
    time: toEpochSec(ev.timestamp),
    action: ev.action,
    ...(ev.price !== undefined ? { price: ev.price } : {}),
    ...(ev.oldPrice !== undefined ? { oldPrice: ev.oldPrice } : {}),
    ...(ev.newPrice !== undefined ? { newPrice: ev.newPrice } : {}),
    ...(ev.units !== undefined ? { units: ev.units } : {}),
    ...(ev.riskPercentage !== undefined ? { riskPercentage: ev.riskPercentage } : {}),
    ...(ev.note ? { note: ev.note } : {}),
  }));

  // Resolve hidden context bars (up to 100 before + 100 after the visible 100-bar window)
  // Visual SVG rendering strictly uses `bars` (100 bars); `embeddedBars` is only stored in metadata.
  const firstVisibleTime = bars[0].time;
  const lastVisibleTime = bars[bars.length - 1].time;
  const contextPool = mergeUniqueSortedBars([options.beforeBars, options.allBars, options.afterBars]);
  const resolvedBeforeBars = contextPool.filter((b) => b.time < firstVisibleTime).slice(-100);
  const resolvedAfterBars = contextPool.filter((b) => b.time > lastVisibleTime).slice(0, 100);
  const embeddedBars: BarData[] = [
    ...resolvedBeforeBars,
    ...bars,
    ...resolvedAfterBars,
  ];

  // Embedded JSON metadata for full lossless replay & hindsight-free AI slicing compatibility
  const metadataJson = JSON.stringify({
    schema: 'trade-review-svg/v1',
    instrument: {
      symbol: trade.symbol,
      timeframe,
      startTime: openTimeStr,
    },
    indicators: { ema: [20] },
    replayWindow: {
      beforeCount: resolvedBeforeBars.length,
      displayCount: bars.length,
      afterCount: resolvedAfterBars.length,
      displayStartIndex: resolvedBeforeBars.length,
      displayStartBarNumber: startBarNumber,
    },
    trade: {
      id: trade.id,
      tradeNo: trade.tradeNo,
      symbol: trade.symbol,
      side: isLong ? 'long' : 'short',
      pattern,
      tags: trade.tags ?? [],
      outcome,
      units: trade.units,
      pnl: trade.pnl,
      pnlPercent: trade.pnlPercent ?? 0,
      commission: trade.commission ?? 0,
      slippage: trade.slippage ?? 0,
      openTime: trade.openTime,
      closeTime: trade.closeTime,
      ...(trade.createdAt ? { createdAt: trade.createdAt } : {}),
      timeframe,
      tradeType: trade.tradeType,
      riskPercentage: trade.riskPercentage,
      maxLossAmount: trade.maxLossAmount,
      decisionStartBar: realDecisionStartBar,
      entryBar: realEntryBar,
      exitBar: realExitBar,
      entryPrice: trade.entryPrice,
      exitPrice: trade.exitPrice,
      ...(trade.stopLossPrice !== undefined ? { stopLossPrice: trade.stopLossPrice } : {}),
      ...(trade.takeProfitPrice !== undefined ? { takeProfitPrice: trade.takeProfitPrice } : {}),
      ...(trade.initialStopLossPrice !== undefined
        ? { initialStopLossPrice: trade.initialStopLossPrice }
        : {}),
      ...(trade.initialTakeProfitPrice !== undefined
        ? { initialTakeProfitPrice: trade.initialTakeProfitPrice }
        : {}),
      ...(stopLossPrice !== undefined ? { initialStop: stopLossPrice } : {}),
      ...(takeProfitPrice !== undefined ? { initialTarget: takeProfitPrice } : {}),
      actualExitPrice: trade.exitPrice,
      riskAmount: trade.riskAmount,
      netR: trade.netR,
      maeR: trade.maeR,
      mfeR: trade.mfeR,
      isEarlyExit: trade.isEarlyExit,
      earlyExitCategory: trade.earlyExitCategory,
      hypotheticalNetR: trade.hypotheticalNetR,
      interventionNetR: trade.interventionNetR,
      setAndForgetR: trade.setAndForgetR,
      interventionDeltaR: trade.interventionDeltaR,
      tradeSeq: trade.tradeSeq,
      batchId: trade.batchId,
      startBarNumber: trade.startBarNumber,
      exitBarNumber: trade.exitBarNumber,
      notesContext: contextNotes,
      notesExecution: executionNotes,
      notesReview: reviewNotes,
    },
    events: serializedEvents,
    drawings: visibleDrawings.map((d) => ({
      id: d.id,
      type: normalizeDrawingType(d.type),
      points: d.points,
      properties: d.properties,
      createdBarIndex: getRelBarIdx(d),
      createdTime: d.createdTime ?? (d.points[0] ? d.points[0].time : 0),
    })),
    bars: embeddedBars.map((b, idx) => ({
      i: startBarNumber - resolvedBeforeBars.length + idx,
      t: b.time,
      o: b.open,
      h: b.high,
      l: b.low,
      c: b.close,
      v: b.volume,
    })),
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" data-trade-review="true"
     viewBox="0 0 ${W} ${H}"
     width="100%" height="100%"
     preserveAspectRatio="xMidYMid meet"
     style="background-color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">

  <defs>
    <clipPath id="ema-clip">
      <rect id="ema-clip-rect" x="${chartX1.toFixed(1)}" y="${(chartYTop - 5).toFixed(1)}" width="${chartW.toFixed(1)}" height="${(chartH + 10).toFixed(1)}"/>
    </clipPath>
  </defs>

  <!-- Machine-readable structured data for lossless replay in review web app -->
  <metadata>
    <script type="application/json" id="trade-replay-data"><![CDATA[${metadataJson.replace(/]]>/g, ']]\\u003e').replace(/<\//g, '<\\/')}]]></script>
  </metadata>

  <!-- Full Background Canvas (Pure White Minimal) -->
  <rect id="page-bg" width="${W}" height="${H}" fill="#ffffff"/>

  <!-- EMA 20 Dynamic Line (Delicate 1.0px Black) -->
  <g id="chart-ema20">
    <path class="ema20-line" clip-path="url(#ema-clip)" d="${emaPath}" fill="none" stroke="#000000" stroke-width="1.0" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>
  </g>

  <!-- Candlesticks Collection (100 Bars) -->
  <g id="chart-candles">
${candlesSvg}  </g>

  <!-- Order Levels (Entry, SL, TP Lines & Badges) -->
  <g id="chart-order-levels">
${orderLevelsSvg}  </g>

  <!-- Decision Markers & Trade Trajectory Arrows -->
  <g id="chart-decisions">
${decisionOverlaysSvg}  </g>

  <!-- User Interactive Drawings (Trendlines, Rays, Rectangles, Text Notes) -->
  <g id="chart-drawings">
${drawingsSvg}  </g>

  <!-- Time Axis Bar Labels -->
  <g id="chart-time-axis">
${timeAxisSvg}  </g>

  <!-- Top Discreet Control Bar: Two Mode Buttons & Replay Scrubber (Monochrome) -->
  <g id="top-toolbar">
    <!-- Mode Button 1: Clean View -->
    <g id="btn-mode-clean" cursor="pointer">
      <rect id="btn-clean-bg" x="1000" y="14" width="76" height="24" rx="3" fill="#000000" stroke="#000000" stroke-width="1"/>
      <text id="btn-clean-text" x="1038" y="30" font-size="11" font-weight="500" fill="#ffffff" text-anchor="middle">Clean</text>
    </g>

    <!-- Mode Button 2: Interactive Replay -->
    <g id="btn-mode-replay" cursor="pointer">
      <rect id="btn-replay-bg" x="1084" y="14" width="86" height="24" rx="3" fill="#ffffff" stroke="#000000" stroke-width="1"/>
      <polygon id="btn-replay-icon" points="1093,22 1093,30 1099,26" fill="#000000"/>
      <text id="btn-replay-text" x="1132" y="30" font-size="11" font-weight="600" fill="#000000" text-anchor="middle">Replay</text>
    </g>

    <!-- Interactive Replay Scrubber (Shown in Replay Mode) -->
    <g id="interactive-player-bar" transform="translate(680, 14)" style="display:none;">
      <rect x="0" y="0" width="310" height="24" rx="3" fill="#ffffff" stroke="#000000" stroke-width="1"/>
      <!-- Prev Button -->
      <g id="player-prev-btn" cursor="pointer">
        <polygon points="16,8 16,16 10,12" fill="#000000"/>
        <line x1="9" y1="8" x2="9" y2="16" stroke="#000000" stroke-width="1.5"/>
      </g>
      <!-- Play/Pause Button -->
      <g id="player-play-btn" cursor="pointer">
        <polygon id="player-play-icon" points="30,8 30,16 38,12" fill="#000000"/>
        <g id="player-pause-icon" style="display:none;">
          <rect x="30" y="8" width="2.5" height="8" fill="#000000"/>
          <rect x="35" y="8" width="2.5" height="8" fill="#000000"/>
        </g>
      </g>
      <!-- Next Button -->
      <g id="player-next-btn" cursor="pointer">
        <polygon points="50,8 50,16 56,12" fill="#000000"/>
        <line x1="57" y1="8" x2="57" y2="16" stroke="#000000" stroke-width="1.5"/>
      </g>
      <!-- Progress Track & Thumb -->
      <line id="player-track" x1="72" y1="12" x2="230" y2="12" stroke="#e0e0e0" stroke-width="3" stroke-linecap="round" cursor="pointer"/>
      <line id="player-progress-fill" x1="72" y1="12" x2="230" y2="12" stroke="#000000" stroke-width="3" stroke-linecap="round" cursor="pointer"/>
      <circle id="player-thumb" cx="230" cy="12" r="5" fill="#000000" stroke="#ffffff" stroke-width="1.5" cursor="pointer"/>
      <!-- Status Text -->
      <text id="player-status" x="302" y="16" font-size="10" font-weight="500" fill="#000000" text-anchor="end">${startBarNumber + N - 1}/${startBarNumber + N - 1}</text>
    </g>
  </g>

  <!-- Minimal Single-Line Plain Text (Pure Black, Monochrome) -->
  <g id="trade-hud-card">
    <text x="30" y="30" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="12" fill="#000000">${escapeXml(singleLineEnglish)}</text>
  </g>

  <!-- Standalone Interactive Browser JavaScript Engine -->
  <script type="text/javascript"><![CDATA[
  (function() {
    var startBar = ${startBarNumber};
    var totalBars = ${N};
    var endBar = startBar + totalBars - 1;
    var currentBar = endBar;
    var currentMode = 'clean';
    var isPlaying = false;
    var playTimer = null;
    var trackX1 = 72;
    var trackX2 = 230;
    var entryBar = ${realEntryBar};
    var exitBar = ${realExitBar};
    var chartX1 = ${chartX1};
    var xStep = ${xStep.toFixed(4)};

    function updateMode(mode) {
      currentMode = mode;
      var btnCleanBg = document.getElementById('btn-clean-bg');
      var btnCleanText = document.getElementById('btn-clean-text');
      var btnReplayBg = document.getElementById('btn-replay-bg');
      var btnReplayText = document.getElementById('btn-replay-text');
      var btnReplayIcon = document.getElementById('btn-replay-icon');
      var playerBar = document.getElementById('interactive-player-bar');

      if (mode === 'clean') {
        if (isPlaying) togglePlay();
        if (btnCleanBg) { btnCleanBg.setAttribute('fill', '#000000'); btnCleanBg.setAttribute('stroke', '#000000'); }
        if (btnCleanText) { btnCleanText.setAttribute('fill', '#ffffff'); }
        if (btnReplayBg) { btnReplayBg.setAttribute('fill', '#ffffff'); btnReplayBg.setAttribute('stroke', '#000000'); }
        if (btnReplayText) { btnReplayText.setAttribute('fill', '#000000'); }
        if (btnReplayIcon) { btnReplayIcon.setAttribute('fill', '#000000'); }
        if (playerBar) { playerBar.style.display = 'none'; }

        // Hide all drawings, overlays, lines, badges
        var drawings = document.querySelectorAll('.review-drawing');
        for (var i = 0; i < drawings.length; i++) drawings[i].style.display = 'none';
        var overlays = document.querySelectorAll('.trade-overlay-lines, .trade-overlay-entry, .trade-overlay-exit');
        for (var j = 0; j < overlays.length; j++) overlays[j].style.display = 'none';

        // Show all candles and full EMA
        var candles = document.querySelectorAll('.candle-step');
        for (var c = 0; c < candles.length; c++) candles[c].style.display = '';
        var clipRect = document.getElementById('ema-clip-rect');
        if (clipRect) clipRect.setAttribute('width', '${chartW.toFixed(1)}');
      } else {
        if (btnCleanBg) { btnCleanBg.setAttribute('fill', '#ffffff'); btnCleanBg.setAttribute('stroke', '#000000'); }
        if (btnCleanText) { btnCleanText.setAttribute('fill', '#000000'); }
        if (btnReplayBg) { btnReplayBg.setAttribute('fill', '#000000'); btnReplayBg.setAttribute('stroke', '#000000'); }
        if (btnReplayText) { btnReplayText.setAttribute('fill', '#ffffff'); }
        if (btnReplayIcon) { btnReplayIcon.setAttribute('fill', '#ffffff'); }
        if (playerBar) { playerBar.style.display = ''; }

        updateReplay(currentBar);
      }
    }

    function updateReplay(bar) {
      currentBar = Math.max(startBar, Math.min(endBar, bar));

      // Candlesticks
      var candles = document.querySelectorAll('.candle-step');
      for (var i = 0; i < candles.length; i++) {
        var b = parseInt(candles[i].getAttribute('data-bar'), 10);
        if (!isNaN(b)) {
          candles[i].style.display = (b <= currentBar) ? '' : 'none';
        }
      }

      // EMA line clipping
      var clipRect = document.getElementById('ema-clip-rect');
      if (clipRect) {
        var relIndex = currentBar - startBar;
        var w = Math.max(0, relIndex * xStep + 8);
        clipRect.setAttribute('width', w.toFixed(1));
      }

      // User drawings
      var drawings = document.querySelectorAll('.review-drawing');
      for (var k = 0; k < drawings.length; k++) {
        var cb = parseInt(drawings[k].getAttribute('data-created-bar'), 10);
        if (!isNaN(cb)) {
          drawings[k].style.display = (cb <= currentBar) ? '' : 'none';
        }
      }

      // Entry overlays & order lines
      var entryEls = document.querySelectorAll('.trade-overlay-entry, .trade-overlay-lines');
      for (var e = 0; e < entryEls.length; e++) {
        var eb = parseInt(entryEls[e].getAttribute('data-entry-bar'), 10);
        var reqBar = !isNaN(eb) ? eb : entryBar;
        entryEls[e].style.display = (currentBar >= reqBar) ? '' : 'none';
      }

      // Exit overlays
      var exitEls = document.querySelectorAll('.trade-overlay-exit');
      for (var x = 0; x < exitEls.length; x++) {
        var xb = parseInt(exitEls[x].getAttribute('data-exit-bar'), 10);
        var reqExit = !isNaN(xb) ? xb : exitBar;
        exitEls[x].style.display = (currentBar >= reqExit) ? '' : 'none';
      }

      // Scrub Thumb position & progress line
      var thumb = document.getElementById('player-thumb');
      var fill = document.getElementById('player-progress-fill');
      var progressRatio = totalBars > 1 ? (currentBar - startBar) / (totalBars - 1) : 1;
      var cx = trackX1 + progressRatio * (trackX2 - trackX1);
      if (thumb) thumb.setAttribute('cx', cx.toFixed(1));
      if (fill) fill.setAttribute('x2', cx.toFixed(1));

      // Status text
      var status = document.getElementById('player-status');
      if (status) {
        status.textContent = currentBar + '/' + endBar + (isPlaying ? ' · ⏸' : ' · ▶');
      }

      // Play/Pause icon toggle
      var playIcon = document.getElementById('player-play-icon');
      var pauseIcon = document.getElementById('player-pause-icon');
      if (playIcon && pauseIcon) {
        playIcon.style.display = isPlaying ? 'none' : '';
        pauseIcon.style.display = isPlaying ? '' : 'none';
      }
    }

    function togglePlay() {
      if (currentMode === 'clean') updateMode('replay');
      if (isPlaying) {
        clearInterval(playTimer);
        isPlaying = false;
      } else {
        if (currentBar >= endBar) currentBar = startBar;
        isPlaying = true;
        playTimer = setInterval(function() {
          if (currentBar < endBar) {
            currentBar++;
            updateReplay(currentBar);
          } else {
            clearInterval(playTimer);
            isPlaying = false;
            updateReplay(currentBar);
          }
        }, 160);
      }
      updateReplay(currentBar);
    }

    function stepNext() {
      if (currentMode === 'clean') updateMode('replay');
      if (isPlaying) togglePlay();
      if (currentBar < endBar) updateReplay(currentBar + 1);
    }

    function stepPrev() {
      if (currentMode === 'clean') updateMode('replay');
      if (isPlaying) togglePlay();
      if (currentBar > startBar) updateReplay(currentBar - 1);
    }

    var rootSvgEl = (document.currentScript && document.currentScript.closest('svg')) || document.querySelector('svg[data-trade-review]');
    function handleSeek(e) {
      if (currentMode === 'clean') updateMode('replay');
      var svg = rootSvgEl || document.querySelector('svg[data-trade-review]');
      if (!svg) return;
      var pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      var ctm = svg.getScreenCTM();
      if (ctm) {
        var svgP = pt.matrixTransform(ctm.inverse());
        // player-bar is translated by (680, 14)
        var relX = svgP.x - 680;
        var ratio = (relX - trackX1) / (trackX2 - trackX1);
        var targetBar = Math.round(startBar + Math.max(0, Math.min(1, ratio)) * (totalBars - 1));
        updateReplay(targetBar);
      }
    }

    function bindEvents() {
      var btnClean = document.getElementById('btn-mode-clean');
      if (btnClean) btnClean.addEventListener('click', function() { updateMode('clean'); });
      var btnReplay = document.getElementById('btn-mode-replay');
      if (btnReplay) btnReplay.addEventListener('click', function() { updateMode('replay'); });

      var playBtn = document.getElementById('player-play-btn');
      if (playBtn) playBtn.addEventListener('click', togglePlay);
      var prevBtn = document.getElementById('player-prev-btn');
      if (prevBtn) prevBtn.addEventListener('click', stepPrev);
      var nextBtn = document.getElementById('player-next-btn');
      if (nextBtn) nextBtn.addEventListener('click', stepNext);

      var track = document.getElementById('player-track');
      if (track) track.addEventListener('click', handleSeek);
      var progressFill = document.getElementById('player-progress-fill');
      if (progressFill) progressFill.addEventListener('click', handleSeek);

      var thumb = document.getElementById('player-thumb');
      if (thumb) {
        var dragging = false;
        thumb.addEventListener('mousedown', function(e) { dragging = true; e.preventDefault(); });
        window.addEventListener('mousemove', function(e) { if (dragging) handleSeek(e); });
        window.addEventListener('mouseup', function() { dragging = false; });
      }

      window.addEventListener('keydown', function(e) {
        var tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
        if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
        else if (e.code === 'ArrowRight' || e.code === 'KeyF') { e.preventDefault(); stepNext(); }
        else if (e.code === 'ArrowLeft') { e.preventDefault(); stepPrev(); }
      });
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindEvents);
    } else {
      bindEvents();
    }
  })();
  ]]></script>
</svg>`;
}

/**
 * Triggers a browser file download of the SVG string
 */
export function downloadSvgFile(filename: string, svgContent: string): void {
  const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * One-click helper to export and trigger direct browser download of a trade review SVG
 */
export function exportAndDownloadTradeSvg(
  trade: ClosedTradeItem,
  allBars: BarData[] = [],
  visibleBars: BarData[] = [],
  drawings: DrawingItem[] = [],
  timeframe: string = '5m',
  startBarNumber?: number,
  beforeBars?: BarData[],
  afterBars?: BarData[]
): string {
  // 1. Resolve 100 bars for the trade
  const bars = resolveTradeDisplayBars(trade, allBars, visibleBars);

  // 2. Compute startBarNumber if not explicitly given
  let calculatedStartBar = startBarNumber ?? trade.startBarNumber;
  if (!calculatedStartBar && allBars && allBars.length > 0 && bars.length > 0) {
    const firstFound = allBars.findIndex((b) => b.time === bars[0].time);
    if (firstFound >= 0) {
      calculatedStartBar = firstFound + 1;
    } else {
      for (let i = 0; i < bars.length; i++) {
        const idx = allBars.findIndex((b) => b.time === bars[i].time);
        if (idx >= 0) {
          calculatedStartBar = idx + 1 - i;
          break;
        }
      }
    }
  }
  if (!calculatedStartBar && visibleBars && visibleBars.length > 0 && bars.length > 0) {
    const firstFoundInVis = visibleBars.findIndex((b) => b.time === bars[0].time);
    if (firstFoundInVis >= 0) {
      calculatedStartBar = firstFoundInVis + 1;
    } else {
      calculatedStartBar = Math.max(1, visibleBars.length - bars.length + 1);
    }
  }
  if (!calculatedStartBar && trade.exitBarNumber && bars.length > 0) {
    calculatedStartBar = Math.max(1, trade.exitBarNumber - bars.length + 1);
  }
  if (!calculatedStartBar) {
    calculatedStartBar = 1;
  }

  // 3. Generate SVG content
  const svgContent = generateTradeReviewSvg({
    trade,
    bars,
    allBars,
    beforeBars,
    afterBars,
    startBarNumber: calculatedStartBar,
    timeframe,
    drawings,
  });

  // 4. Trigger download with clean filename
  const tradeNo = trade.tradeNo || getTradeDisplayNo(trade);
  const cleanSymbol = (trade.symbol || 'SYMBOL').replace(/[^a-zA-Z0-9]/g, '');
  const filename = `Trade_${tradeNo}_${cleanSymbol}_${timeframe}.svg`;
  downloadSvgFile(filename, svgContent);

  return svgContent;
}
