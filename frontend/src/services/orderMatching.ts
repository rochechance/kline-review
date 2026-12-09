import type { BarData } from './api';
import {
  convertQuotePnlToUsd,
  getQuoteToUsdRate,
  getSymbolMultiplier,
  getSymbolTickSize,
  roundToSymbolTick,
  symbolsMatch,
} from '../utils/symbolUtils';
import {
  toMsTimestamp,
  calculateMaeMfe,
  parseTradeNoSeq,
  calculateSetAndForgetR,
} from '../utils/tradeMetrics';
import { replayStore } from '../stores/replayStore';
import type {
  OrderItem,
  PositionItem,
  ClosedTradeItem,
  TradeEvent,
  TradeEventAction,
} from '../stores/tradingStore';

export interface OrderMatchingContext {
  orders: OrderItem[];
  positions: PositionItem[];
  newPrice: number;
  currentBarsSnapshot?: BarData[];
  allVisibleBars?: BarData[];
  currentBar?: BarData | null;
  symbol?: string;
  timeframe?: string;
  startBarNumber?: number;
  exitBarNumber?: number;
  barsSinceLastTrade?: number;
  commissionPerUnit: number;
  slippageTicks: number;
  nextPosId: () => string;
  nextTradeNo: () => string;
  nextTradeId?: () => string;
  executionMode?: 'manual' | 'jump_to_exit';
}

export interface OrderMatchingResult {
  remainingOrders: OrderItem[];
  survivingPositions: PositionItem[];
  newClosedTrades: ClosedTradeItem[];
  balanceDelta: number;
}

/**
 * Matches pending limit and stop orders against current bar prices and fills them into independent positions.
 * Performs conservative Stop Loss and Take Profit execution for open positions.
 */
export function matchOrdersAndPositions(ctx: OrderMatchingContext): OrderMatchingResult {
  const {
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
    barsSinceLastTrade,
    commissionPerUnit,
    slippageTicks,
    nextPosId,
    nextTradeNo,
    nextTradeId,
    executionMode,
  } = ctx;

  if (orders.length === 0 && positions.length === 0) {
    return {
      remainingOrders: orders,
      survivingPositions: positions,
      newClosedTrades: [],
      balanceDelta: 0,
    };
  }

  const remainingOrders: OrderItem[] = [];
  const newlyFilledIds = new Set<string>();
  const newlyOpenedMeta = new Map<string, { orderType: 'limit' | 'stop' | 'market'; isGapFill: boolean }>();
  const filledPositions: PositionItem[] = [];
  const newClosedTrades: ClosedTradeItem[] = [];
  const currentPositions = positions.map((p) => ({
    ...p,
    events: [...(p.events || [])],
  }));

  const barOpen = currentBar ? currentBar.open : newPrice;
  const barLow = currentBar ? currentBar.low : newPrice;
  const barHigh = currentBar ? currentBar.high : newPrice;
  const barClose = currentBar ? currentBar.close : newPrice;
  const barTimeMs = currentBar ? toMsTimestamp(currentBar.time) : Date.now();

  orders.forEach((order) => {
    // Skip orders belonging to a different symbol
    if (symbol && !symbolsMatch(order.symbol, symbol)) {
      remainingOrders.push(order);
      return;
    }

    const tickSize = getSymbolTickSize(order.symbol);
    const slippageDelta = slippageTicks * tickSize;

    let fillPrice: number | null = null;
    let fillNote: string | undefined;

    if (order.type === 'limit') {
      if (order.side === 'buy') {
        if (barOpen <= order.price) {
          fillPrice = barOpen;
          fillNote = barOpen < order.price ? 'Gap fill at bar open' : undefined;
        } else if (barLow <= order.price) {
          fillPrice = order.price;
        }
      } else {
        if (barOpen >= order.price) {
          fillPrice = barOpen;
          fillNote = barOpen > order.price ? 'Gap fill at bar open' : undefined;
        } else if (barHigh >= order.price) {
          fillPrice = order.price;
        }
      }
    } else if (order.type === 'stop') {
      if (order.side === 'buy') {
        if (barOpen >= order.price) {
          fillPrice = roundToSymbolTick(barOpen + slippageDelta, order.symbol);
          fillNote = barOpen > order.price ? 'Gap through stop; filled at bar open' : undefined;
        } else if (barHigh >= order.price) {
          fillPrice =
            slippageDelta > 0
              ? roundToSymbolTick(order.price + slippageDelta, order.symbol)
              : order.price;
        }
      } else {
        if (barOpen <= order.price) {
          fillPrice = roundToSymbolTick(barOpen - slippageDelta, order.symbol);
          fillNote = barOpen < order.price ? 'Gap through stop; filled at bar open' : undefined;
        } else if (barLow <= order.price) {
          fillPrice =
            slippageDelta > 0
              ? roundToSymbolTick(order.price - slippageDelta, order.symbol)
              : order.price;
        }
      }
    }

    if (fillPrice !== null) {
      const orderSide = order.side === 'buy' ? 'long' : 'short';
      const entryMultiplier = getSymbolMultiplier(order.symbol);
      const adverseEntryQuote =
        order.side === 'buy'
          ? Math.max(0, fillPrice - order.price) * entryMultiplier * order.units
          : Math.max(0, order.price - fillPrice) * entryMultiplier * order.units;
      const entrySlippageUsd = convertQuotePnlToUsd(adverseEntryQuote, order.symbol, fillPrice);

      const posId = nextPosId();
      const tradeNo = nextTradeNo();
      newlyFilledIds.add(posId);
      const isGapFill =
        order.type === 'limit'
          ? (order.side === 'buy' ? barOpen <= order.price : barOpen >= order.price)
          : (order.side === 'buy' ? barOpen >= order.price : barOpen <= order.price);
      newlyOpenedMeta.set(posId, { orderType: order.type, isGapFill });
      const entryAction: TradeEventAction = order.type === 'stop' ? 'ENTRY_STOP' : 'ENTRY_LIMIT';
      let posStartBar = startBarNumber;
      if (!posStartBar && currentBarsSnapshot && currentBarsSnapshot.length > 0) {
        try {
          const rs = replayStore?.getState?.();
          if (rs && rs.allBars && rs.allBars.length > 0) {
            const f = rs.allBars.findIndex((b) => b.time === currentBarsSnapshot[0].time);
            if (f >= 0) posStartBar = f + 1;
          }
        } catch {
          // ignore
        }
      }
      filledPositions.push({
        id: posId,
        tradeNo,
        symbol: order.symbol,
        side: orderSide,
        entryPrice: fillPrice,
        intendedEntryPrice: order.price,
        entrySlippageUsd,
        units: order.units,
        currentPrice: newPrice,
        takeProfitPrice: order.takeProfitPrice,
        stopLossPrice: order.stopLossPrice,
        initialTakeProfitPrice: order.takeProfitPrice,
        initialStopLossPrice: order.stopLossPrice,
        riskPercentage: order.riskPercentage,
        maxLossAmount: order.maxLossAmount,
        maxFavorableR: 0,
        maxAdverseR: 0,
        unrealizedPnL: 0,
        unrealizedPnLPercent: 0,
        openTime: barTimeMs,
        barsSnapshot: currentBarsSnapshot,
        startBarNumber: posStartBar,
        barsBeforeEntry: barsSinceLastTrade,
        events: [
          {
            timestamp: barTimeMs,
            action: entryAction,
            price: fillPrice,
            units: order.units,
            riskPercentage: order.riskPercentage || 1,
            note: fillNote,
          },
        ],
      });
    } else {
      remainingOrders.push({
        ...order,
        currentMarketPrice: newPrice,
      });
    }
  });

  let balanceDelta = 0;
  const survivingPositions: PositionItem[] = [];

  [...currentPositions, ...filledPositions].forEach((pos) => {
    // Skip positions belonging to a different symbol
    if (symbol && !symbolsMatch(pos.symbol, symbol)) {
      survivingPositions.push(pos);
      return;
    }

    const isLong = pos.side === 'long';
    const isNewlyFilled = newlyFilledIds.has(pos.id);
    const tickSize = getSymbolTickSize(pos.symbol);
    const slippageDelta = slippageTicks * tickSize;
    const multiplier = getSymbolMultiplier(pos.symbol);
    let triggeredExit: { type: 'TP' | 'SL'; price: number; note?: string } | null = null;

    // Conservative execution: check Stop Loss before Take Profit when both fall in the same bar,
    // apply gap-through-open fill when bar opens beyond SL/TP, and do not optimistically trigger TP
    // on the exact same bar an order was just filled.
    if (pos.stopLossPrice) {
      if (isLong) {
        if (!isNewlyFilled && barOpen <= pos.stopLossPrice) {
          const fill =
            slippageDelta > 0
              ? roundToSymbolTick(barOpen - slippageDelta, pos.symbol)
              : barOpen;
          triggeredExit = {
            type: 'SL',
            price: fill,
            note: barOpen < pos.stopLossPrice ? 'Gap through SL; exited at bar open' : undefined,
          };
        } else if (barLow <= pos.stopLossPrice) {
          const baseExit = isNewlyFilled
            ? Math.min(barOpen, pos.stopLossPrice)
            : pos.stopLossPrice;
          const fill =
            slippageDelta > 0
              ? roundToSymbolTick(baseExit - slippageDelta, pos.symbol)
              : baseExit;
          triggeredExit = {
            type: 'SL',
            price: fill,
            note: isNewlyFilled && barOpen < pos.stopLossPrice ? 'Gap through SL; exited at bar open' : undefined,
          };
        }
      } else {
        if (!isNewlyFilled && barOpen >= pos.stopLossPrice) {
          const fill =
            slippageDelta > 0
              ? roundToSymbolTick(barOpen + slippageDelta, pos.symbol)
              : barOpen;
          triggeredExit = {
            type: 'SL',
            price: fill,
            note: barOpen > pos.stopLossPrice ? 'Gap through SL; exited at bar open' : undefined,
          };
        } else if (barHigh >= pos.stopLossPrice) {
          const baseExit = isNewlyFilled
            ? Math.max(barOpen, pos.stopLossPrice)
            : pos.stopLossPrice;
          const fill =
            slippageDelta > 0
              ? roundToSymbolTick(baseExit + slippageDelta, pos.symbol)
              : baseExit;
          triggeredExit = {
            type: 'SL',
            price: fill,
            note: isNewlyFilled && barOpen > pos.stopLossPrice ? 'Gap through SL; exited at bar open' : undefined,
          };
        }
      }
    }

    const newlyOpened = newlyOpenedMeta.get(pos.id);
    const canTriggerTpOnCurrentBar = (() => {
      if (!newlyOpened) return true;
      if (newlyOpened.orderType === 'stop' || newlyOpened.isGapFill) {
        return true;
      }
      if (!pos.takeProfitPrice) return false;
      return isLong ? barClose >= pos.takeProfitPrice : barClose <= pos.takeProfitPrice;
    })();

    if (!triggeredExit && canTriggerTpOnCurrentBar && pos.takeProfitPrice) {
      const canGapExitTp = !newlyOpened || newlyOpened.isGapFill;
      if (isLong) {
        if (canGapExitTp && barOpen >= pos.takeProfitPrice) {
          triggeredExit = {
            type: 'TP',
            price: barOpen,
            note: barOpen > pos.takeProfitPrice ? 'Gap through TP; exited at bar open' : undefined,
          };
        } else if (barHigh >= pos.takeProfitPrice) {
          triggeredExit = { type: 'TP', price: pos.takeProfitPrice };
        }
      } else {
        if (canGapExitTp && barOpen <= pos.takeProfitPrice) {
          triggeredExit = {
            type: 'TP',
            price: barOpen,
            note: barOpen < pos.takeProfitPrice ? 'Gap through TP; exited at bar open' : undefined,
          };
        } else if (barLow <= pos.takeProfitPrice) {
          triggeredExit = { type: 'TP', price: pos.takeProfitPrice };
        }
      }
    }

    if (triggeredExit) {
      const diff = isLong
        ? triggeredExit.price - pos.entryPrice
        : pos.entryPrice - triggeredExit.price;
      const roundTripCommission = commissionPerUnit * pos.units * 2;
      const quotePnl = diff * multiplier * pos.units;
      const pnl = convertQuotePnlToUsd(quotePnl, pos.symbol, triggeredExit.price) - roundTripCommission;
      const notionalUsd = convertQuotePnlToUsd(
        pos.entryPrice * multiplier * pos.units,
        pos.symbol,
        pos.entryPrice
      );
      const pnlPercent = notionalUsd > 0 ? (pnl / notionalUsd) * 100 : 0;
      balanceDelta += pnl;

      const tradeNo = pos.tradeNo || nextTradeNo();
      const tradeId = nextTradeId
        ? nextTradeId()
        : `tr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const exitEvent: TradeEvent = {
        timestamp: barTimeMs,
        action: triggeredExit.type === 'TP' ? 'EXIT_TP' : 'EXIT_SL',
        price: triggeredExit.price,
        units: pos.units,
        note: triggeredExit.note,
      };
      const mergedEvents = [...(pos.events ?? []), exitEvent];

      const snap = currentBarsSnapshot ?? pos.barsSnapshot ?? [];
      const maeMfeBars = allVisibleBars && allVisibleBars.length > 0 ? allVisibleBars : snap;
      let tradeStartBar = startBarNumber ?? pos.startBarNumber;
      let tradeExitBar = exitBarNumber;

      if (!tradeStartBar && snap.length > 0) {
        try {
          const replayState = replayStore?.getState?.();
          if (replayState && replayState.allBars && replayState.allBars.length > 0) {
            const firstTime = snap[0].time;
            const found = replayState.allBars.findIndex((b) => b.time === firstTime);
            if (found >= 0) {
              tradeStartBar = found + 1;
            }
            if (!tradeExitBar) {
              tradeExitBar = (replayState.isReplayActive ? replayState.currentIndex : replayState.allBars.length - 1) + 1;
            }
          }
        } catch {
          // ignore
        }
      }
      if (!tradeStartBar && tradeExitBar && snap.length > 0) {
        tradeStartBar = Math.max(1, tradeExitBar - snap.length + 1);
      }
      if (!tradeExitBar && tradeStartBar && snap.length > 0) {
        tradeExitBar = tradeStartBar + snap.length - 1;
      }

      // Calculate risk metrics using intended entry price and initial hard SL so entry slippage and moved SL never distort R-multiples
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
        exitPrice: triggeredExit.price,
        riskAmount,
        multiplier,
        units: pos.units,
        bars: maeMfeBars,
        openTime: pos.openTime,
        closeTime: barTimeMs,
        isMarketEntry,
        quoteToUsdRate: getQuoteToUsdRate(pos.symbol, triggeredExit.price),
      });

      const maeR = pos.maxAdverseR !== undefined
        ? Number(Math.min(calculatedMaeR, pos.maxAdverseR).toFixed(2))
        : calculatedMaeR;
      const mfeR = pos.maxFavorableR !== undefined
        ? Number(Math.max(calculatedMfeR, pos.maxFavorableR).toFixed(2))
        : calculatedMfeR;

      const tradeSeq = parseTradeNoSeq(tradeNo) ?? undefined;

      const initSL = pos.initialStopLossPrice ?? pos.stopLossPrice;
      const initTP = pos.initialTakeProfitPrice ?? pos.takeProfitPrice;
      const sfResult = calculateSetAndForgetR(
        {
          id: tradeId,
          tradeNo,
          symbol: pos.symbol,
          side: pos.side,
          entryPrice: pos.entryPrice,
          exitPrice: triggeredExit.price,
          units: pos.units,
          takeProfitPrice: pos.takeProfitPrice,
          stopLossPrice: pos.stopLossPrice,
          initialTakeProfitPrice: initTP,
          initialStopLossPrice: initSL,
          riskAmount,
          commission: roundTripCommission,
          netR,
          isEarlyExit: false,
          earlyExitCategory: undefined,
          pnl,
          pnlPercent,
          openTime: pos.openTime,
          closeTime: barTimeMs,
          timeframe,
          events: mergedEvents,
          barsSnapshot: snap,
        },
        maeMfeBars,
        { chartSymbol: symbol || pos.symbol, chartTimeframe: timeframe }
      );

      const exitSlippageUsd =
        triggeredExit.type === 'TP'
          ? 0
          : convertQuotePnlToUsd(slippageDelta * multiplier * pos.units, pos.symbol, triggeredExit.price);
      const totalSlippageUsd = Number(((pos.entrySlippageUsd ?? 0) + exitSlippageUsd).toFixed(4));

      const closedTrade: ClosedTradeItem = {
        id: tradeId,
        tradeNo,
        symbol: pos.symbol,
        side: pos.side,
        entryPrice: pos.entryPrice,
        exitPrice: triggeredExit.price,
        units: pos.units,
        takeProfitPrice: pos.takeProfitPrice,
        stopLossPrice: pos.stopLossPrice,
        initialTakeProfitPrice: initTP,
        initialStopLossPrice: initSL,
        setAndForgetR: sfResult.isResolved ? sfResult.setAndForgetR : undefined,
        interventionDeltaR: sfResult.isResolved ? sfResult.interventionDeltaR : undefined,
        riskPercentage: pos.riskPercentage,
        maxLossAmount: pos.maxLossAmount,
        riskAmount,
        netR,
        maeR,
        mfeR,
        isEarlyExit: false,
        earlyExitCategory: undefined,
        executionMode: executionMode || 'manual',
        hypotheticalNetR: sfResult.isResolved ? sfResult.setAndForgetR : undefined,
        interventionNetR: sfResult.isResolved ? sfResult.interventionDeltaR : undefined,
        tradeSeq,
        createdAt: Date.now(),
        pnl,
        pnlPercent,
        commission: roundTripCommission,
        slippage: totalSlippageUsd,
        openTime: pos.openTime,
        closeTime: barTimeMs,
        timeframe,
        startBarNumber: tradeStartBar,
        exitBarNumber: tradeExitBar,
        barsBeforeEntry: pos.barsBeforeEntry ?? barsSinceLastTrade,
        barsSnapshot: snap,
        events: mergedEvents,
        pattern: '',
        tags: [],
        isStarred: false,
        svgExportCount: 0,
      };
      newClosedTrades.push(closedTrade);

    } else {
      const diff = isLong ? newPrice - pos.entryPrice : pos.entryPrice - newPrice;
      const pnl = convertQuotePnlToUsd(diff * multiplier * pos.units, pos.symbol, newPrice);
      const notionalUsd = convertQuotePnlToUsd(
        pos.entryPrice * multiplier * pos.units,
        pos.symbol,
        pos.entryPrice
      );
      const pnlPercent = notionalUsd > 0 ? (pnl / notionalUsd) * 100 : 0;

      // Intra-bar MAE / MFE tracking
      const initialSLForRisk = pos.initialStopLossPrice ?? pos.stopLossPrice;
      const riskEntryPrice = pos.intendedEntryPrice ?? pos.entryPrice;
      const riskDistance = initialSLForRisk ? Math.abs(riskEntryPrice - initialSLForRisk) : 0;
      const riskAmount =
        riskDistance > 0
          ? convertQuotePnlToUsd(riskDistance * multiplier * pos.units, pos.symbol, riskEntryPrice)
          : (pos.maxLossAmount ?? 0);

      let curMaxFavR = pos.maxFavorableR ?? 0;
      let curMaxAdvR = pos.maxAdverseR ?? 0;

      if (riskAmount > 0) {
        const favHigh = isLong ? barHigh : barLow;
        const advLow = isLong ? barLow : barHigh;
        const favDiff = isLong ? favHigh - pos.entryPrice : pos.entryPrice - favHigh;
        const advDiff = isLong ? advLow - pos.entryPrice : pos.entryPrice - advLow;

        const favPnl = Math.max(0, convertQuotePnlToUsd(favDiff * multiplier * pos.units, pos.symbol, favHigh));
        const advPnl = Math.min(0, convertQuotePnlToUsd(advDiff * multiplier * pos.units, pos.symbol, advLow));

        const barFavR = favPnl / riskAmount;
        const barAdvR = advPnl / riskAmount;

        curMaxFavR = Math.max(curMaxFavR, barFavR);
        curMaxAdvR = Math.min(curMaxAdvR, barAdvR);
      }

      survivingPositions.push({
        ...pos,
        currentPrice: newPrice,
        unrealizedPnL: pnl,
        unrealizedPnLPercent: pnlPercent,
        maxFavorableR: Number(curMaxFavR.toFixed(2)),
        maxAdverseR: Number(curMaxAdvR.toFixed(2)),
      });
    }
  });

  return {
    remainingOrders,
    survivingPositions,
    newClosedTrades,
    balanceDelta,
  };
}
