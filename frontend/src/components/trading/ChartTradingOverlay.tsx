import React, { useState, useRef, useEffect, useCallback } from 'react';
import { IChartApi } from 'lightweight-charts';
import { X } from 'lucide-react';
import { useTradingStore, tradingStore, OrderItem } from '../../stores/tradingStore';
import { BarData } from '../../services/api';
import { useChartRenderSync } from '../../hooks/useChartRenderSync';
import {
  POSITION_SIZE_OPTIONS,
  formatRiskLabel,
  formatRiskPercentText,
  isSameRiskOption,
} from '../../services/riskEngine';
import {
  convertQuotePnlToUsd,
  getSymbolTickSize,
  roundToSymbolTick,
  formatSymbolPrice,
  getSymbolMultiplier,
  getDefaultTpSlOffsets,
  clampOrderEntryPrice,
  getSymbolFallbackPrice,
  symbolsMatch,
} from '../../utils/symbolUtils';

export interface ChartTradingOverlayProps {
  priceToCoordinate: (price: number) => number | null;
  coordinateToPrice?: (coordinate: number) => number | null;
  chart?: IChartApi | null;
  symbol?: string;
  currentPrice?: number;
  currentBarTime?: number;
  barsSnapshot?: BarData[];
  visibleBars?: BarData[];
  timeframe?: string;
  contextMenuPoint?: { x: number; y: number; price: number; timestamp?: number } | null;
  onClearContextMenu?: () => void;
}

interface DraggingState {
  type: 'order' | 'order-tp' | 'order-sl' | 'pos-tp' | 'pos-sl';
  id: string; // orderId or positionId
  startY: number;
  currentY: number;
  originalPrice: number;
  isNewFromButton?: boolean;
}

const formatPrice = (p?: number | null, sym?: string) => {
  if (p === undefined || p === null || !Number.isFinite(p)) return '0.00';
  return formatSymbolPrice(p, sym);
};

const formatRR = (entry: number, sl?: number, tp?: number, defaultRR = 2.0): string => {
  if (sl === undefined || tp === undefined) {
    return `1:${defaultRR.toFixed(1)}`;
  }
  const slDist = Math.abs(entry - sl);
  const tpDist = Math.abs(tp - entry);
  if (slDist <= 0) return `1:${defaultRR.toFixed(1)}`;
  const ratio = tpDist / slDist;
  if (!Number.isFinite(ratio) || ratio <= 0) return `1:${defaultRR.toFixed(1)}`;
  const r1 = Number(ratio.toFixed(1));
  const r2 = Number(ratio.toFixed(2));
  return r1 === r2 ? `1:${r1.toFixed(1)}` : `1:${ratio.toFixed(2)}`;
};

const SolidLine: React.FC<{ color: string }> = ({ color }) => (
  <div
    className="w-full border-b-[1.5px] border-solid transition-all group-hover:border-b-2 group-hover:brightness-125 pointer-events-none"
    style={{ borderColor: color }}
  />
);

interface OrderTagPillProps {
  valueText: string;
  color: string;
  textColor?: string;
  title?: string;
  onPointerDown?: (e: React.PointerEvent) => void;
}

const OrderTagPill: React.FC<OrderTagPillProps> = ({
  valueText,
  color,
  textColor,
  title,
  onPointerDown,
}) => {
  return (
    <div
      className="absolute left-[60px] bottom-[13px] flex items-center select-none pointer-events-auto z-30 touch-none cursor-ns-resize"
      style={{ touchAction: 'none' }}
      onPointerDown={onPointerDown}
      title={title}
    >
      <span
        className="text-[12px] font-mono font-bold leading-none cursor-ns-resize select-none transition-colors px-1.5 py-0.5 rounded bg-white/95 dark:bg-[#131722]/95 shadow-sm ring-1 ring-black/15 dark:ring-white/15"
        style={{ color: textColor || color }}
      >
        {valueText}
      </span>
    </div>
  );
};

export const ChartTradingOverlay: React.FC<ChartTradingOverlayProps> = ({
  priceToCoordinate,
  coordinateToPrice,
  chart,
  symbol = 'BTCUSDT',
  currentPrice: currentPriceProp,
  currentBarTime,
  barsSnapshot,
  visibleBars,
  timeframe,
  contextMenuPoint,
  onClearContextMenu,
}) => {
  const currentPrice = currentPriceProp ?? getSymbolFallbackPrice(symbol);
  const containerRef = useRef<HTMLDivElement>(null);
  const coordinateToPriceRef = useRef(coordinateToPrice);
  coordinateToPriceRef.current = coordinateToPrice;

  const orders = useTradingStore((state) => state.orders);
  const positions = useTradingStore((state) => state.positions);
  const cancelOrder = useTradingStore((state) => state.cancelOrder);
  const closePosition = useTradingStore((state) => state.closePosition);
  const updateOrderPrice = useTradingStore((state) => state.updateOrderPrice);
  const updateOrderTPSL = useTradingStore((state) => state.updateOrderTPSL);
  const updatePositionTPSL = useTradingStore((state) => state.updatePositionTPSL);
  const placeOrder = useTradingStore((state) => state.placeOrder);
  const setOrderRiskPercentage = useTradingStore((state) => state.setOrderRiskPercentage);
  const riskPercentage = useTradingStore((state) => state.riskPercentage);
  const accountBalance = useTradingStore((state) => state.accountBalance);
  const calculateRiskUnits = useTradingStore((state) => state.calculateRiskUnits);
  const calculateRiskDetails = useTradingStore((state) => state.calculateRiskDetails);

  // Filter orders and positions to only those matching the active chart symbol
  const visibleOrders = orders.filter((o) => symbolsMatch(o.symbol, symbol));
  const visiblePositions = positions.filter((p) => symbolsMatch(p.symbol, symbol));

  // Dragging state for interactive lines
  const [dragging, setDragging] = useState<DraggingState | null>(null);
  const [openRiskPickerOrderId, setOpenRiskPickerOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!openRiskPickerOrderId) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('[data-testid="order-risk-selector"]') ||
        target?.closest('[data-testid="order-risk-toggle-btn"]')
      ) {
        return;
      }
      setOpenRiskPickerOrderId(null);
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenRiskPickerOrderId(null);
      }
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [openRiskPickerOrderId]);

  // Re-project order/position Y coordinates in lockstep with Lightweight Charts canvas paints
  useChartRenderSync(chart, containerRef);

  const roundTick = useCallback((p: number) => roundToSymbolTick(p, symbol), [symbol]);

  // Enhanced priceToCoordinate with linear extrapolation when price is near or off edges
  const safePriceToCoordinate = useCallback(
    (price: number): number | null => {
      if (!Number.isFinite(price)) return null;
      const direct = priceToCoordinate(price);
      if (direct !== null && Number.isFinite(direct)) return direct;
      if (!coordinateToPrice || !containerRef.current) return null;
      const height = containerRef.current.clientHeight;
      if (!Number.isFinite(height) || height <= 40) return null;
      const pTop = coordinateToPrice(20);
      const pBottom = coordinateToPrice(height - 20);
      if (
        pTop !== null &&
        pBottom !== null &&
        Number.isFinite(pTop) &&
        Number.isFinite(pBottom) &&
        pTop !== pBottom
      ) {
        const extrapolated = 20 + ((pTop - price) / (pTop - pBottom)) * (height - 40);
        return Number.isFinite(extrapolated) ? extrapolated : null;
      }
      return null;
    },
    [priceToCoordinate, coordinateToPrice]
  );

  // Direct 3-line order execution on right click or long press (Entry, Stop Loss, Take Profit)
  const handleDirectOrder = useCallback(
    (targetPrice: number) => {
      if (!targetPrice || targetPrice <= 0) return;
      const validPrice = roundTick(targetPrice);
      const isBuy = validPrice >= currentPrice;
      const side = isBuy ? 'buy' : 'sell';
      const orderType: 'stop' | 'limit' = isBuy
        ? validPrice > currentPrice
          ? 'stop'
          : 'limit'
        : validPrice < currentPrice
        ? 'stop'
        : 'limit';

      const tickSize = getSymbolTickSize(symbol);
      const diff = Math.abs(validPrice - currentPrice);
      // Fallback reasonable SL distance: between 25-50 ticks or ~0.3%-0.5% of price
      const defaultDist = Math.max(tickSize * 25, validPrice * 0.0035);
      const fallbackSlDist = Math.min(Math.max(diff > 0 ? diff * 0.6 : defaultDist, defaultDist), validPrice * 0.012);

      let sl = roundTick(isBuy ? validPrice - fallbackSlDist : validPrice + fallbackSlDist);
      let tp = roundTick(isBuy ? validPrice + fallbackSlDist * 2 : validPrice - fallbackSlDist * 2);

      // Query current viewport price boundaries to guarantee initial TP & SL are strictly within screen view
      const height =
        containerRef.current?.clientHeight ||
        (typeof window !== 'undefined' ? window.innerHeight : 600) ||
        600;
      const coordToPrice = coordinateToPrice || coordinateToPriceRef.current;
      const raw1 = coordToPrice ? coordToPrice(50) : null;
      const raw2 = coordToPrice ? coordToPrice(Math.max(60, height - 50)) : null;
      const pTop = raw1 !== null && raw2 !== null ? Math.max(raw1, raw2) : raw1;
      const pBottom = raw1 !== null && raw2 !== null ? Math.min(raw1, raw2) : raw2;

      if (pTop !== null && pBottom !== null && pTop > pBottom) {
        const visibleSpan = pTop - pBottom;
        const margin = Math.max(tickSize * 4, visibleSpan * 0.06);
        const safeTop = pTop - margin;
        const safeBottom = pBottom + margin;

        if (safeTop > safeBottom) {
          const maxUpward = Math.max(tickSize * 4, safeTop - validPrice);
          const maxDownward = Math.max(tickSize * 4, validPrice - safeBottom);

          // Desired initial SL distance (~15% of visible screen span or instrument standard)
          const desiredSlDist = Math.max(
            tickSize * 25,
            Math.min(visibleSpan * 0.16, validPrice * 0.005)
          );

          if (isBuy) {
            // Buy Order: Entry = validPrice, SL is below, TP is above at ~2R
            // To guarantee TP <= safeTop: slDist <= maxUpward / 2.0
            // To guarantee SL >= safeBottom: slDist <= maxDownward
            const allowedSlDist = Math.max(
              tickSize * 2,
              Math.min(desiredSlDist, maxUpward / 2.0, maxDownward)
            );
            sl = roundTick(Math.min(validPrice - tickSize * 2, Math.max(safeBottom, validPrice - allowedSlDist)));
            tp = roundTick(Math.max(validPrice + tickSize * 2, Math.min(safeTop, validPrice + allowedSlDist * 2)));
          } else {
            // Sell Order: Entry = validPrice, SL is above, TP is below at ~2R
            // To guarantee TP >= safeBottom: slDist <= maxDownward / 2.0
            // To guarantee SL <= safeTop: slDist <= maxUpward
            const allowedSlDist = Math.max(
              tickSize * 2,
              Math.min(desiredSlDist, maxDownward / 2.0, maxUpward)
            );
            sl = roundTick(Math.max(validPrice + tickSize * 2, Math.min(safeTop, validPrice + allowedSlDist)));
            tp = roundTick(Math.min(validPrice - tickSize * 2, Math.max(safeBottom, validPrice - allowedSlDist * 2)));
          }
        }
      }

      const currentRiskPct = riskPercentage || 1;
      const maxLoss = Math.max(0, accountBalance) * (currentRiskPct / 100);
      const units = calculateRiskUnits(validPrice, sl, symbol, currentRiskPct);

      placeOrder({
        symbol,
        side,
        type: orderType,
        price: validPrice,
        stopLossPrice: sl,
        takeProfitPrice: tp,
        units,
        riskPercentage: currentRiskPct,
        maxLossAmount: maxLoss,
        currentMarketPrice: currentPrice,
        barTime: currentBarTime,
        barsSnapshot,
      });
    },
    [
      currentPrice,
      symbol,
      roundTick,
      riskPercentage,
      accountBalance,
      calculateRiskUnits,
      placeOrder,
      currentBarTime,
      barsSnapshot,
      coordinateToPrice,
    ]
  );

  const handleDirectOrderRef = useRef(handleDirectOrder);
  handleDirectOrderRef.current = handleDirectOrder;

  const lastHandledPointRef = useRef<{ x: number; y: number; price: number; timestamp?: number } | null>(null);
  useEffect(() => {
    if (contextMenuPoint && contextMenuPoint.price > 0) {
      if (
        lastHandledPointRef.current &&
        (lastHandledPointRef.current === contextMenuPoint ||
          (lastHandledPointRef.current.x === contextMenuPoint.x &&
            lastHandledPointRef.current.y === contextMenuPoint.y &&
            lastHandledPointRef.current.price === contextMenuPoint.price))
      ) {
        return;
      }
      lastHandledPointRef.current = contextMenuPoint;
      handleDirectOrderRef.current(contextMenuPoint.price);
      onClearContextMenu?.();
    } else {
      lastHandledPointRef.current = null;
    }
  }, [contextMenuPoint, onClearContextMenu]);

  // Handle pointer movements for dragging interactive order/position lines
  const dragMovedRef = useRef<boolean>(false);
  const dragStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const dragResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draggingRef = useRef(dragging);
  draggingRef.current = dragging;
  coordinateToPriceRef.current = coordinateToPrice;
  const roundTickRef = useRef(roundTick);
  roundTickRef.current = roundTick;
  const currentBarTimeRef = useRef(currentBarTime);
  currentBarTimeRef.current = currentBarTime;
  const currentPriceRef = useRef(currentPrice);
  currentPriceRef.current = currentPrice;
  const updateOrderPriceRef = useRef(updateOrderPrice);
  updateOrderPriceRef.current = updateOrderPrice;
  const updateOrderTPSLRef = useRef(updateOrderTPSL);
  updateOrderTPSLRef.current = updateOrderTPSL;
  const updatePositionTPSLRef = useRef(updatePositionTPSL);
  updatePositionTPSLRef.current = updatePositionTPSL;
  const isDraggingActive = dragging !== null;

  const clearDragResetTimer = useCallback(() => {
    if (dragResetTimerRef.current !== null) {
      clearTimeout(dragResetTimerRef.current);
      dragResetTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearDragResetTimer();
    };
  }, [clearDragResetTimer]);

  const callUpdateOrderPrice = useCallback(
    (orderId: string, newPrice: number, marketPrice?: number) => {
      (updateOrderPriceRef.current as (orderId: string, newPrice: number, currentPrice?: number) => void)(
        orderId,
        newPrice,
        marketPrice
      );
    },
    []
  );

  const callUpdatePositionTPSL = useCallback(
    (
      positionId: string,
      takeProfitPrice?: number | null,
      stopLossPrice?: number | null,
      barTime?: number,
      marketPrice?: number
    ) => {
      (
        updatePositionTPSLRef.current as (
          positionId: string,
          takeProfitPrice?: number | null,
          stopLossPrice?: number | null,
          barTime?: number,
          currentPrice?: number
        ) => void
      )(positionId, takeProfitPrice, stopLossPrice, barTime, marketPrice);
    },
    []
  );

  useEffect(() => {
    if (!isDraggingActive) return;

    const scheduleDragReset = () => {
      clearDragResetTimer();
      dragResetTimerRef.current = setTimeout(() => {
        clearDragResetTimer();
                  dragMovedRef.current = false;
        dragStartPosRef.current = null;
        dragResetTimerRef.current = null;
      }, 50);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (dragStartPosRef.current) {
        const clientX = typeof e.clientX === 'number' ? e.clientX : 0;
        const startX = typeof dragStartPosRef.current.x === 'number' ? dragStartPosRef.current.x : 0;
        const clientY = typeof e.clientY === 'number' ? e.clientY : 0;
        const startY = typeof dragStartPosRef.current.y === 'number' ? dragStartPosRef.current.y : 0;
        const dist = Math.hypot(clientX - startX, clientY - startY);
        if (dist > 3) {
          dragMovedRef.current = true;
        }
      } else {
        dragMovedRef.current = true;
      }
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const y = Math.max(10, Math.min(rect.height - 10, e.clientY - rect.top));
      setDragging((prev) => (prev ? { ...prev, currentY: y } : null));
    };

    const handlePointerUp = (e: PointerEvent) => {
      try {
        if (e.target && 'releasePointerCapture' in e.target && typeof (e.target as any).releasePointerCapture === 'function') {
          (e.target as HTMLElement).releasePointerCapture(e.pointerId);
        }
      } catch {}

      const activeDrag = draggingRef.current;
      if (!activeDrag) {
        setDragging(null);
        scheduleDragReset();
        return;
      }

      const coordToPrice = coordinateToPriceRef.current;
      const container = containerRef.current;
      let finalY = activeDrag.currentY;
      if (container) {
        const rect = container.getBoundingClientRect();
        finalY = Math.max(10, Math.min(rect.height - 10, e.clientY - rect.top));
      }
      const targetPrice = coordToPrice ? coordToPrice(finalY) : null;

      const pointerMovedDist = dragStartPosRef.current
        ? Math.hypot(
            (typeof e.clientX === 'number' ? e.clientX : 0) - dragStartPosRef.current.x,
            (typeof e.clientY === 'number' ? e.clientY : 0) - dragStartPosRef.current.y
          )
        : Math.abs(finalY - activeDrag.startY);
      const isMoved = dragMovedRef.current || pointerMovedDist > 3;
      const marketPrice = currentPriceRef.current;
      const barTime = currentBarTimeRef.current;

      if (isMoved && targetPrice !== null && Number.isFinite(targetPrice) && targetPrice > 0) {
        dragMovedRef.current = true;
        const rounded = roundTickRef.current(targetPrice);
        if (activeDrag.type === 'order') {
          const activeOrder = tradingStore.getState().orders.find((o: OrderItem) => o.id === activeDrag.id);
          const clampedPrice = activeOrder
            ? clampOrderEntryPrice(
                rounded,
                activeOrder.side,
                activeOrder.symbol,
                activeOrder.stopLossPrice,
                activeOrder.takeProfitPrice
              )
            : rounded;
          callUpdateOrderPrice(activeDrag.id, clampedPrice, marketPrice);
        } else if (activeDrag.type === 'order-tp') {
          updateOrderTPSLRef.current(activeDrag.id, rounded, undefined, marketPrice);
        } else if (activeDrag.type === 'order-sl') {
          updateOrderTPSLRef.current(activeDrag.id, undefined, rounded, marketPrice);
        } else if (activeDrag.type === 'pos-tp') {
          callUpdatePositionTPSL(activeDrag.id, rounded, undefined, barTime, marketPrice);
        } else if (activeDrag.type === 'pos-sl') {
          callUpdatePositionTPSL(activeDrag.id, undefined, rounded, barTime, marketPrice);
        }
      } else if (!isMoved && activeDrag.isNewFromButton && Number.isFinite(activeDrag.originalPrice) && activeDrag.originalPrice > 0) {
        const defaultTarget = roundTickRef.current(activeDrag.originalPrice);
        if (activeDrag.type === 'pos-tp') {
          callUpdatePositionTPSL(activeDrag.id, defaultTarget, undefined, barTime, marketPrice);
        } else if (activeDrag.type === 'pos-sl') {
          callUpdatePositionTPSL(activeDrag.id, undefined, defaultTarget, barTime, marketPrice);
        }
      }

      setDragging(null);
      // Keep dragMovedRef true for 50ms so following click event is safely suppressed
      scheduleDragReset();
    };

    const handlePointerCancel = (e: PointerEvent) => {
      try {
        if (e.target && 'releasePointerCapture' in e.target && typeof (e.target as any).releasePointerCapture === 'function') {
          (e.target as HTMLElement).releasePointerCapture(e.pointerId);
        }
      } catch {}
      setDragging(null);
      scheduleDragReset();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, [isDraggingActive, clearDragResetTimer, callUpdateOrderPrice, callUpdatePositionTPSL]);

  return (
    <div
      ref={containerRef}
      data-testid="chart-trading-overlay"
      className="absolute inset-0 pointer-events-none z-20 overflow-hidden select-none"
    >

      {/* 3. Active Pending Orders (Exactly ONE Clean Line per Order, Freely Draggable) */}
      {visibleOrders.map((order) => {
        const isThisDragging = dragging?.id === order.id && dragging.type === 'order';
        const isTpDragging = dragging?.id === order.id && dragging.type === 'order-tp';
        const isSlDragging = dragging?.id === order.id && dragging.type === 'order-sl';
        const tick = getSymbolTickSize(order.symbol || symbol);

        // Calculate dynamic real-time display prices during drag
        const displayPrice =
          isThisDragging && coordinateToPrice
            ? clampOrderEntryPrice(
                coordinateToPrice(dragging.currentY) ?? order.price,
                order.side,
                order.symbol || symbol,
                order.stopLossPrice,
                order.takeProfitPrice
              )
            : order.price;

        const effectiveRR =
          order.targetRR ??
          (order.takeProfitPrice !== undefined && order.stopLossPrice !== undefined && Math.abs(order.price - order.stopLossPrice) > 0
            ? Number((Math.abs(order.takeProfitPrice - order.price) / Math.abs(order.price - order.stopLossPrice)).toFixed(2))
            : 2.0);

        // Raw dragged price for TP or SL
        const rawDraggedPrice =
          (isTpDragging || isSlDragging) && coordinateToPrice
            ? roundTick(
                coordinateToPrice(dragging.currentY) ??
                  (isTpDragging ? order.takeProfitPrice ?? order.price : order.stopLossPrice ?? order.price)
              )
            : null;

        // Preview side when dragging across entry:
        // When dragging TP below entry on buy -> preview 'sell'; above entry on sell -> preview 'buy'
        // When dragging SL above entry on buy -> preview 'sell'; below entry on sell -> preview 'buy'
        let previewSide: 'buy' | 'sell' = order.side;
        if (isTpDragging && rawDraggedPrice !== null && rawDraggedPrice !== order.price) {
          previewSide = rawDraggedPrice < order.price ? 'sell' : 'buy';
        } else if (isSlDragging && rawDraggedPrice !== null && rawDraggedPrice !== order.price) {
          previewSide = rawDraggedPrice > order.price ? 'sell' : 'buy';
        }

        // 拖动止损价或入场价时，止盈价（TP）严格保持固定不动（锚定关键结构位）
        // 1. 拖动 TP 时：直接跟随鼠标调整，若穿越入场价则 SL 对称镜像预览
        // 2. 拖动 Entry 时：SL 与 TP 均严格保持原价不动，仅实时更新入场价、仓位及盈亏比
        // 3. 拖动 SL 时：Entry 与 TP 均严格保持原价不动（若穿越入场价翻转方向则反向镜像）
        let displaySL = order.stopLossPrice;
        let displayTP = order.takeProfitPrice;

        if (isSlDragging && rawDraggedPrice !== null) {
          displaySL = rawDraggedPrice;
          if (previewSide !== order.side && order.takeProfitPrice !== undefined) {
            const dist = Math.abs(displaySL - order.price) * effectiveRR;
            displayTP = roundTick(
              previewSide === 'buy'
                ? order.price + dist
                : order.price - dist
            );
          }
        } else if (isTpDragging && rawDraggedPrice !== null) {
          displayTP = rawDraggedPrice;
          if (previewSide !== order.side) {
            // SL dynamically mirrors on the opposite side when flipped
            const dist = Math.abs(order.price - displayTP) / effectiveRR;
            displaySL = roundTick(
              previewSide === 'sell'
                ? order.price + (dist > 0 ? dist : 50 * tick)
                : order.price - (dist > 0 ? dist : 50 * tick)
            );
          }
        }

        // Calculate screen coordinates (smoothly tracks pointer during drag, clamped to displayPrice)
        const y = isThisDragging
          ? safePriceToCoordinate(displayPrice) ?? dragging.currentY
          : safePriceToCoordinate(displayPrice);
        if (y === null) return null;

        const tpY = isTpDragging
          ? dragging.currentY
          : displayTP !== undefined
          ? safePriceToCoordinate(displayTP)
          : null;

        const slY = isSlDragging
          ? dragging.currentY
          : displaySL !== undefined
          ? safePriceToCoordinate(displaySL)
          : null;

        const isBuy = previewSide === 'buy';
        const color = isBuy ? '#2962ff' : '#f23645';

        // Show real order.type at rest; preview dynamic stop/limit while dragging entry line OR if side flipped
        const marketPrice = currentPrice > 0 ? currentPrice : (order.currentMarketPrice ?? displayPrice);
        const effectiveType = (isThisDragging || previewSide !== order.side)
          ? isBuy
            ? displayPrice > marketPrice
              ? 'stop'
              : 'limit'
            : displayPrice < marketPrice
            ? 'stop'
            : 'limit'
          : order.type;

        const orderLabel = isBuy
          ? effectiveType === 'stop'
            ? '买突破'
            : '买限价'
          : effectiveType === 'stop'
          ? '卖突破'
          : '卖限价';

        // Dollar risk & reward calculation (以损定仓：仓位随止损距离动态重算)
        const activeRiskPct = order.riskPercentage ?? riskPercentage ?? 1;
        const effectiveSLForRisk =
          displaySL ?? (order.side === 'buy' ? displayPrice * 0.99 : displayPrice * 1.01);
        const riskDetails = calculateRiskDetails(
          displayPrice,
          effectiveSLForRisk,
          order.symbol || symbol,
          activeRiskPct
        );

        const dynamicUnits = displaySL !== undefined ? riskDetails.units : order.units;
        const orderSymbol = order.symbol || symbol;
        const orderMultiplier = getSymbolMultiplier(orderSymbol);
        let lossDollars = riskDetails.actualRiskDollars;
        if (displaySL !== undefined && dynamicUnits && dynamicUnits > 0) {
          lossDollars = convertQuotePnlToUsd(
            Math.abs(displayPrice - displaySL) * orderMultiplier * dynamicUnits,
            orderSymbol,
            displayPrice
          );
        }

        let profitDollars = lossDollars * effectiveRR;
        if (displayTP !== undefined && dynamicUnits && dynamicUnits > 0) {
          profitDollars = convertQuotePnlToUsd(
            Math.abs(displayTP - displayPrice) * orderMultiplier * dynamicUnits,
            orderSymbol,
            displayPrice
          );
        }

        return (
          <React.Fragment key={order.id}>
            {/* 1. Main Order Line (Solid line spanning full width, interactive grab strip across entire chart) */}
            <div
              data-testid={`order-line-${order.id}`}
              className="absolute left-0 right-0 h-[24px] -translate-y-1/2 flex items-center pointer-events-auto cursor-ns-resize z-30 group touch-none"
              style={{ top: `${y}px`, touchAction: 'none' }}
              onPointerDown={(e) => {
                const target = e.target as HTMLElement;
                if (
                  target.closest('button[data-testid="order-cancel-btn"]') ||
                  target.closest('button[title*="添加"]') ||
                  target.closest('button[title*="切换"]')
                ) {
                  return;
                }
                e.stopPropagation();
                try {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                } catch {}
                clearDragResetTimer();
                  dragMovedRef.current = false;
                dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                setDragging({
                  type: 'order',
                  id: order.id,
                  startY: y,
                  currentY: y,
                  originalPrice: order.price,
                });
              }}
              title="以损定仓 (拖动入场价，止损与止盈均保持不动)"
            >
              {/* Solid line spanning across chart */}
              <div
                className={`w-full border-b-[1.5px] border-solid transition-all group-hover:border-b-2 group-hover:brightness-125 pointer-events-none ${
                  isThisDragging ? 'opacity-50' : 'opacity-100'
                }`}
                style={{ borderColor: color }}
              />

              {/* Order Pill Badge on the LEFT side */}
              <div
                className="absolute left-[60px] flex items-center h-[24px] select-none pointer-events-auto z-30 shadow-sm cursor-ns-resize touch-none"
                style={{ touchAction: 'none' }}
                onPointerDown={(e) => {
                  const target = e.target as HTMLElement;
                  if (
                    target.closest('button[data-testid="order-cancel-btn"]') ||
                    target.closest('button[title*="添加"]') ||
                    target.closest('button[title*="切换"]')
                  ) {
                    return;
                  }
                  e.stopPropagation();
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {}
                  clearDragResetTimer();
                  dragMovedRef.current = false;
                  dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                  setDragging({
                    type: 'order',
                    id: order.id,
                    startY: y,
                    currentY: y,
                    originalPrice: order.price,
                  });
                }}
              >
                {/* Left: Solid R:R Handle showing current Risk:Reward Ratio (no entry price display) */}
                <div
                  data-testid={`order-rr-badge-${order.id}`}
                  className="h-full px-2.5 rounded-l-[4px] flex items-center font-mono font-bold text-[11px] text-white cursor-ns-resize hover:brightness-110 transition-colors touch-none select-none"
                  style={{ backgroundColor: color, touchAction: 'none' }}
                  title="当前计划盈亏比 (拖动调整入场价)"
                >
                  {formatRR(displayPrice, displaySL, displayTP, effectiveRR)}
                </div>

                {/* Right: White with border, clickable risk selector trigger OR drag handle */}
                <div className="relative h-full">
                  <div
                    role="button"
                    tabIndex={0}
                    data-testid="order-risk-toggle-btn"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try {
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      } catch {}
                      clearDragResetTimer();
                      dragMovedRef.current = false;
                      dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                      setDragging({
                        type: 'order',
                        id: order.id,
                        startY: y,
                        currentY: y,
                        originalPrice: order.price,
                      });
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (dragMovedRef.current) return;
                      if (dragStartPosRef.current) {
                        const clientX = typeof e.clientX === 'number' ? e.clientX : 0;
                        const startX = typeof dragStartPosRef.current.x === 'number' ? dragStartPosRef.current.x : 0;
                        const clientY = typeof e.clientY === 'number' ? e.clientY : 0;
                        const startY = typeof dragStartPosRef.current.y === 'number' ? dragStartPosRef.current.y : 0;
                        const dist = Math.hypot(clientX - startX, clientY - startY);
                        if (dist > 3) return;
                      }
                      setOpenRiskPickerOrderId((prev) => (prev === order.id ? null : order.id));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setOpenRiskPickerOrderId((prev) => (prev === order.id ? null : order.id));
                      }
                    }}
                    className={`h-full bg-white border-y-[1.5px] border-r-[1.5px] px-2 flex items-center gap-1.5 text-[11px] font-mono font-bold transition-colors cursor-ns-resize touch-none select-none ${
                      riskDetails.isOverRisk
                        ? 'border-[#ff4d4f] text-[#ff4d4f] hover:bg-[#fff1f0]'
                        : 'hover:bg-[#eef3fd] active:bg-[#dbe7fd]'
                    }`}
                    style={{
                      borderColor: riskDetails.isOverRisk ? '#ff4d4f' : color,
                      color: riskDetails.isOverRisk ? '#ff4d4f' : color,
                      touchAction: 'none',
                    }}
                    title={
                      riskDetails.isOverRisk
                        ? `⚠ 期货保底 1 手超限：理论手数 ${riskDetails.rawUnits.toFixed(2)} 手不足 1 手，实际风险 ${riskDetails.actualRiskPercentage}% 超过设定 ${formatRiskPercentText(riskDetails.riskPercentage)}`
                        : '拖动调整入场价，单击选择仓位: 1/4、1/3、1/2、2/3、3/4、1'
                    }
                  >
                    <span>{orderLabel}</span>
                    <span className="underline decoration-dotted">{formatRiskLabel(activeRiskPct)}</span>
                    <span className="text-[10px] opacity-75">(${lossDollars.toFixed(0)} USD)</span>
                    {riskDetails.isOverRisk && (
                      <span
                        data-testid={`order-over-risk-warning-${order.id}`}
                        className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#ff4d4f] text-white flex items-center gap-0.5 shadow-sm whitespace-nowrap"
                      >
                        ⚠ 实际风险 {riskDetails.actualRiskPercentage}% &gt; 设定 {formatRiskPercentText(riskDetails.riskPercentage)}
                      </span>
                    )}
                  </div>

                  {openRiskPickerOrderId === order.id && (
                    <div
                      data-testid="order-risk-selector"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute left-0 ${y < 48 ? 'top-full mt-1' : 'bottom-full mb-1'} z-50 flex items-center gap-0.5 flex-nowrap bg-white border border-[#e0e3eb] rounded-md shadow-lg p-0.5`}
                    >
                      {POSITION_SIZE_OPTIONS.map((opt) => {
                        const isSelected = isSameRiskOption(activeRiskPct, opt.value);
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            data-testid={`order-risk-option-${opt.label}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOrderRiskPercentage(order.id, opt.value);
                              setOpenRiskPickerOrderId(null);
                            }}
                            className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-bold transition-colors cursor-pointer whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#2962ff] text-white'
                                : 'text-[#131722] hover:bg-[#eef3fd] hover:text-[#2962ff]'
                            }`}
                            title={`仓位 ${opt.label} (${formatRiskPercentText(opt.value)} 风险)`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Add TP button if not set */}
                {!order.takeProfitPrice && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const dist =
                        Math.abs(order.price - (order.stopLossPrice ?? order.price * 0.99)) * 2;
                      const tp = isBuy ? order.price + dist : order.price - dist;
                      updateOrderTPSL(order.id, roundTick(tp), undefined);
                    }}
                    className="h-full bg-white border-y-[1.5px] border-r-[1.5px] border-[#089981] text-[#089981] px-1.5 text-[10px] font-bold hover:bg-[#e6f4ea] transition-colors cursor-pointer"
                    title="添加止盈线"
                  >
                    +TP
                  </button>
                )}

                {/* Add SL button if not set */}
                {!order.stopLossPrice && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const dist = order.price * 0.005;
                      const sl = isBuy ? order.price - dist : order.price + dist;
                      updateOrderTPSL(order.id, undefined, roundTick(sl));
                    }}
                    className="h-full bg-white border-y-[1.5px] border-r-[1.5px] border-[#ff9800] text-[#ff9800] px-1.5 text-[10px] font-bold hover:bg-[#fff3e0] transition-colors cursor-pointer"
                    title="添加止损线"
                  >
                    +SL
                  </button>
                )}

                {/* Cancel close button */}
                <button
                  type="button"
                  data-testid="order-cancel-btn"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    cancelOrder(order.id);
                  }}
                  className="h-full bg-white border-y-[1.5px] border-r-[1.5px] rounded-r-[4px] px-1.5 text-[#787b86] hover:text-[#f23645] hover:bg-[#fde8e9] flex items-center transition-colors cursor-pointer"
                  style={{ borderColor: color }}
                  title="撤销订单 (清除挂单线)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 2. Take Profit Line (Solid green line, tag on LEFT above line) */}
            {tpY !== null && displayTP !== undefined && (
              <div
                data-testid={`order-tp-line-${order.id}`}
                className="absolute left-0 right-0 h-[24px] -translate-y-1/2 flex items-center pointer-events-auto cursor-ns-resize z-30 group touch-none"
                style={{ top: `${tpY}px`, touchAction: 'none' }}
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  e.stopPropagation();
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {}
                  clearDragResetTimer();
                  dragMovedRef.current = false;
                  dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                  setDragging({
                    type: 'order-tp',
                    id: order.id,
                    startY: tpY,
                    currentY: tpY,
                    originalPrice: displayTP ?? order.takeProfitPrice ?? order.price,
                  });
                }}
                title="自由拖动调整止盈价格"
              >
                <SolidLine color="#089981" />
                <OrderTagPill
                  valueText={`+${profitDollars.toFixed(2)} USD`}
                  color="#089981"
                  title="拖动调整止盈价格"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    e.stopPropagation();
                    try {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    } catch {}
                    clearDragResetTimer();
                    dragMovedRef.current = false;
                    dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                    setDragging({
                      type: 'order-tp',
                      id: order.id,
                      startY: tpY,
                      currentY: tpY,
                      originalPrice: displayTP ?? order.takeProfitPrice ?? order.price,
                    });
                  }}
                />
              </div>
            )}

            {/* 3. Stop Loss Line (Solid orange line, tag on LEFT above line) */}
            {slY !== null && displaySL !== undefined && (
              <div
                data-testid={`order-sl-line-${order.id}`}
                className="absolute left-0 right-0 h-[24px] -translate-y-1/2 flex items-center pointer-events-auto cursor-ns-resize z-30 group touch-none"
                style={{ top: `${slY}px`, touchAction: 'none' }}
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  e.stopPropagation();
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {}
                  clearDragResetTimer();
                  dragMovedRef.current = false;
                  dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                  setDragging({
                    type: 'order-sl',
                    id: order.id,
                    startY: slY,
                    currentY: slY,
                    originalPrice: displaySL ?? order.stopLossPrice ?? order.price,
                  });
                }}
                title="自由拖动调整止损价格"
              >
                <SolidLine color="#ff9800" />
                <OrderTagPill
                  valueText={`-${lossDollars.toFixed(2)} USD`}
                  color="#ff9800"
                  textColor="#f57c00"
                  title="拖动调整止损价格"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    e.stopPropagation();
                    try {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    } catch {}
                    clearDragResetTimer();
                    dragMovedRef.current = false;
                    dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                    setDragging({
                      type: 'order-sl',
                      id: order.id,
                      startY: slY,
                      currentY: slY,
                      originalPrice: displaySL ?? order.stopLossPrice ?? order.price,
                    });
                  }}
                />
              </div>
            )}
          </React.Fragment>
        );
      })}

      {/* 4. Active Positions */}
      {visiblePositions.map((pos) => {
        const isLong = pos.side === 'long';
        const isPosTpDragging = dragging?.id === pos.id && dragging.type === 'pos-tp';
        const isPosSlDragging = dragging?.id === pos.id && dragging.type === 'pos-sl';

        const y = safePriceToCoordinate(pos.entryPrice);
        if (y === null) return null;

        const displayPosTP =
          isPosTpDragging && coordinateToPrice
            ? roundTick(coordinateToPrice(dragging.currentY) ?? pos.takeProfitPrice ?? dragging.originalPrice)
            : pos.takeProfitPrice;
        const displayPosSL =
          isPosSlDragging && coordinateToPrice
            ? roundTick(coordinateToPrice(dragging.currentY) ?? pos.stopLossPrice ?? dragging.originalPrice)
            : pos.stopLossPrice;

        const tpY = isPosTpDragging
          ? dragging.currentY
          : displayPosTP !== undefined
          ? safePriceToCoordinate(displayPosTP)
          : null;
        const slY = isPosSlDragging
          ? dragging.currentY
          : displayPosSL !== undefined
          ? safePriceToCoordinate(displayPosSL)
          : null;

        const isProfit = pos.unrealizedPnL >= 0;
        const pnlColor = isProfit ? '#089981' : '#f23645';

        const posSymbol = pos.symbol || symbol;
        const posMultiplier = getSymbolMultiplier(posSymbol);
        const posMarkPrice = currentPrice > 0 ? currentPrice : pos.currentPrice;
        const posTpDollars =
          displayPosTP !== undefined
            ? convertQuotePnlToUsd(
                Math.abs(displayPosTP - pos.entryPrice) * posMultiplier * pos.units,
                posSymbol,
                posMarkPrice
              )
            : 0;
        const posSlDollars =
          displayPosSL !== undefined
            ? convertQuotePnlToUsd(
                Math.abs(pos.entryPrice - displayPosSL) * posMultiplier * pos.units,
                posSymbol,
                posMarkPrice
              )
            : 0;

        return (
          <React.Fragment key={pos.id}>
            {/* Position Entry Line */}
            <div
              className="absolute left-0 right-0 h-[24px] -translate-y-1/2 flex items-center pointer-events-none z-30 group"
              style={{ top: `${y}px` }}
            >
              <div className="w-full border-b-[1.5px] border-solid border-[#2962ff] pointer-events-none" />

              <div className="absolute left-[60px] flex items-center h-[24px] select-none pointer-events-auto z-30 shadow-sm">
                {/* Left: Solid Blue Badge with Price */}
                <div
                  className="h-full bg-[#2962ff] text-white px-2.5 rounded-l-[4px] flex items-center font-mono font-bold text-[11px]"
                  title={`持仓均价: ${formatPrice(pos.entryPrice, pos.symbol || symbol)}`}
                >
                  {formatPrice(pos.entryPrice, pos.symbol || symbol)}
                </div>

                {/* Right: Live PnL Pill */}
                <div className="h-full bg-white border-y-[1.5px] border-r-[1.5px] border-[#2962ff] px-2 flex items-center gap-1.5 text-[11px] font-mono font-bold">
                  <span className={isLong ? 'text-[#2962ff]' : 'text-[#f23645]'}>
                    {isLong ? '多头' : '空头'} {formatRiskLabel(pos.riskPercentage)}
                  </span>
                  <span className="opacity-40 font-normal">|</span>
                  <span style={{ color: pnlColor }}>
                    {isProfit ? '+' : ''}{pos.unrealizedPnL.toFixed(2)} USD
                  </span>
                </div>

                {/* Drag out TP button */}
                {!pos.takeProfitPrice && (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try {
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      } catch {}
                      clearDragResetTimer();
                      dragMovedRef.current = false;
                      dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                      const { tpPrice: targetPrice } = getDefaultTpSlOffsets(pos.symbol || symbol, pos.entryPrice, pos.side === 'long');
                      setDragging({
                        type: 'pos-tp',
                        id: pos.id,
                        startY: y,
                        currentY: pos.side === 'long' ? y - 30 : y + 30,
                        originalPrice: targetPrice,
                        isNewFromButton: true,
                      });
                    }}
                    style={{ touchAction: 'none' }}
                    className="h-full bg-white border-y-[1.5px] border-r-[1.5px] border-[#089981] text-[#089981] px-1.5 text-[10px] font-bold hover:bg-[#e6f4ea] transition-colors cursor-crosshair pointer-events-auto touch-none"
                    title="单击设为默认止盈，或拖出止盈线"
                  >
                    +TP
                  </button>
                )}

                {/* Drag out SL button */}
                {!pos.stopLossPrice && (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try {
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      } catch {}
                      clearDragResetTimer();
                      dragMovedRef.current = false;
                      dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                      const { slPrice: targetPrice } = getDefaultTpSlOffsets(pos.symbol || symbol, pos.entryPrice, pos.side === 'long');
                      setDragging({
                        type: 'pos-sl',
                        id: pos.id,
                        startY: y,
                        currentY: pos.side === 'long' ? y + 25 : y - 25,
                        originalPrice: targetPrice,
                        isNewFromButton: true,
                      });
                    }}
                    style={{ touchAction: 'none' }}
                    className="h-full bg-white border-y-[1.5px] border-r-[1.5px] border-[#ff9800] text-[#ff9800] px-1.5 text-[10px] font-bold hover:bg-[#fff3e0] transition-colors cursor-crosshair pointer-events-auto touch-none"
                    title="单击设为默认止损，或拖出止损线"
                  >
                    +SL
                  </button>
                )}

                {/* Close Button */}
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() =>
                    closePosition(
                      pos.id,
                      currentPrice,
                      barsSnapshot,
                      currentBarTime,
                      'EXIT_MANUAL',
                      timeframe,
                      undefined,
                      undefined,
                      visibleBars
                    )
                  }
                  className="h-full bg-white border-y-[1.5px] border-r-[1.5px] border-[#2962ff] rounded-r-[4px] px-2 text-[#f23645] hover:bg-[#fde8e9] flex items-center font-bold text-[10px] transition-colors cursor-pointer pointer-events-auto"
                  title="市价平仓"
                >
                  平仓 ✕
                </button>
              </div>
            </div>

            {/* Position TP Line */}
            {tpY !== null && displayPosTP !== undefined && (
              <div
                className="absolute left-0 right-0 h-[24px] -translate-y-1/2 flex items-center pointer-events-auto cursor-ns-resize z-30 group touch-none"
                style={{ top: `${tpY}px`, touchAction: 'none' }}
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  e.stopPropagation();
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {}
                  clearDragResetTimer();
                  dragMovedRef.current = false;
                  dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                  setDragging({
                    type: 'pos-tp',
                    id: pos.id,
                    startY: tpY,
                    currentY: tpY,
                    originalPrice: pos.takeProfitPrice ?? pos.entryPrice,
                  });
                }}
                title="拖动调整止盈价格"
              >
                <SolidLine color="#089981" />
                <OrderTagPill
                  valueText={`+${posTpDollars.toFixed(2)} USD`}
                  color="#089981"
                  title="拖动修改止盈"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    e.stopPropagation();
                    try {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    } catch {}
                    clearDragResetTimer();
                  dragMovedRef.current = false;
                    dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                    setDragging({
                      type: 'pos-tp',
                      id: pos.id,
                      startY: tpY,
                      currentY: tpY,
                      originalPrice: pos.takeProfitPrice ?? pos.entryPrice,
                    });
                  }}
                />
              </div>
            )}

            {/* Position SL Line */}
            {slY !== null && displayPosSL !== undefined && (
              <div
                className="absolute left-0 right-0 h-[24px] -translate-y-1/2 flex items-center pointer-events-auto cursor-ns-resize z-30 group touch-none"
                style={{ top: `${slY}px`, touchAction: 'none' }}
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  e.stopPropagation();
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {}
                  clearDragResetTimer();
                  dragMovedRef.current = false;
                  dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                  setDragging({
                    type: 'pos-sl',
                    id: pos.id,
                    startY: slY,
                    currentY: slY,
                    originalPrice: pos.stopLossPrice ?? pos.entryPrice,
                  });
                }}
                title="拖动调整止损价格"
              >
                <SolidLine color="#ff9800" />
                <OrderTagPill
                  valueText={`-${posSlDollars.toFixed(2)} USD`}
                  color="#ff9800"
                  textColor="#f57c00"
                  title="拖动修改止损"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    e.stopPropagation();
                    try {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    } catch {}
                    clearDragResetTimer();
                  dragMovedRef.current = false;
                    dragStartPosRef.current = { x: e.clientX, y: e.clientY };
                    setDragging({
                      type: 'pos-sl',
                      id: pos.id,
                      startY: slY,
                      currentY: slY,
                      originalPrice: pos.stopLossPrice ?? pos.entryPrice,
                    });
                  }}
                />
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
