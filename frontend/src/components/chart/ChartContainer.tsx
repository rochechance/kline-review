import React, { useEffect, useRef, useCallback, useState } from 'react';
import { IChartApi, ISeriesApi, MouseEventParams, CrosshairMode } from 'lightweight-charts';
import { useChart, ZoomBaseline } from '../../hooks/useChart';
import { BarData } from '../../services/api';
import { roundToSymbolTick, getSymbolDecimals } from '../../utils/symbolUtils';

export interface ChartReadyParams {
  chart: IChartApi;
  candlestickSeries: ISeriesApi<any>;
  lineSeries?: ISeriesApi<'Line'> | null;
  volumeSeries: ISeriesApi<'Histogram'>;
  emaSeries: ISeriesApi<'Line'> | null;
  chartType?: 'candlestick' | 'line';
  setChartType?: (type: 'candlestick' | 'line') => void;
  timeToCoordinate: (time: number) => number | null;
  priceToCoordinate: (price: number) => number | null;
  coordinateToTime: (coordinate: number) => number | null;
  coordinateToPrice: (coordinate: number) => number | null;
  setData: (bars: BarData[], preserveRange?: boolean) => void;
  focusDataAndRange?: (bars: BarData[], from: number, to: number) => void;
  updateBar: (bar: BarData) => void;
  fitContent: () => void;
  getBars?: () => BarData[];
  getBarIndexAtTime?: (time: number) => number | null;
  setVerticalScale?: (scale: number) => void;
  getVerticalScale?: () => number;
  resetVerticalScale?: () => void;
  panVertical?: (deltaY: number) => void;
  panHorizontal?: (deltaX: number) => void;
  pan2D?: (deltaX: number, deltaY: number) => void;
  resetPan?: () => void;
  rebasePanBaseline?: () => void;
  updatePriceFormat?: (symbol?: string) => void;
  setTheme?: (theme: 'light' | 'dark') => void;
}

export interface ChartContainerProps {
  bars?: BarData[];
  symbol?: string;
  activeTool?: string;
  chartType?: 'candlestick' | 'line';
  onChartReady?: (params: ChartReadyParams) => void;
  onClick?: (param: MouseEventParams) => void;
  onChartContextMenu?: (point: { x: number; y: number; price: number; timestamp?: number }) => void;
  onCrosshairPriceChange?: (price: number | null) => void;
  className?: string;
  autoFitOnDataChange?: boolean;
  theme?: 'light' | 'dark';
}

export const ChartContainer: React.FC<ChartContainerProps> = ({
  bars = [],
  symbol,
  activeTool = 'crosshair',
  chartType = 'candlestick',
  onChartReady,
  onClick,
  onChartContextMenu,
  onCrosshairPriceChange,
  className = '',
  autoFitOnDataChange = true,
  theme = 'light',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartHook = useChart(containerRef, { theme, symbol, chartType });
  const {
    chartInstance,
    candlestickSeries,
    lineSeries,
    volumeSeries,
    emaSeries,
    setChartType,
    setData,
    focusDataAndRange,
    updateBar,
    fitContent,
    timeToCoordinate,
    priceToCoordinate,
    coordinateToTime,
    coordinateToPrice,
    getBars,
    getBarIndexAtTime,
    setVerticalScale,
    getVerticalScale,
    resetVerticalScale,
    panVertical,
    panHorizontal,
    pan2D,
    resetPan,
    rebasePanBaseline,
    updatePriceFormat,
    setTheme,
    zoomTimeScale,
    zoomTimeScaleFromRange,
    captureZoomBaseline,
  } = chartHook;

  const [crosshairBar, setCrosshairBar] = useState<{ x: number; barNumber: number } | null>(null);
  const [crosshairPrice, setCrosshairPrice] = useState<{ y: number; formattedPrice: string } | null>(null);

  useEffect(() => {
    if (theme) {
      setTheme(theme);
    }
  }, [theme, setTheme]);

  useEffect(() => {
    if (chartType && setChartType) {
      setChartType(chartType);
    }
  }, [chartType, setChartType]);

  useEffect(() => {
    if (candlestickSeries && symbol) {
      updatePriceFormat(symbol);
    }
  }, [candlestickSeries, symbol, updatePriceFormat]);

  const readyFiredRef = useRef(false);

  // Notify parent once when chart instance and series are initialized
  useEffect(() => {
    if (chartInstance && candlestickSeries && volumeSeries && onChartReady && !readyFiredRef.current) {
      readyFiredRef.current = true;
      onChartReady({
        chart: chartInstance,
        candlestickSeries,
        lineSeries,
        volumeSeries,
        emaSeries,
        chartType,
        setChartType,
        timeToCoordinate,
        priceToCoordinate,
        coordinateToTime,
        coordinateToPrice,
        setData,
        focusDataAndRange,
        updateBar,
        fitContent,
        getBars,
        getBarIndexAtTime,
        setVerticalScale,
        getVerticalScale,
        resetVerticalScale,
        panVertical,
        panHorizontal,
        pan2D,
        resetPan,
        rebasePanBaseline,
        updatePriceFormat,
        setTheme,
      });
    }

    if (!chartInstance) {
      readyFiredRef.current = false;
    }
  }, [
    chartInstance,
    candlestickSeries,
    volumeSeries,
    emaSeries,
    onChartReady,
    timeToCoordinate,
    priceToCoordinate,
    coordinateToTime,
    coordinateToPrice,
    setData,
    focusDataAndRange,
    updateBar,
    fitContent,
    getBars,
    getBarIndexAtTime,
    setVerticalScale,
    getVerticalScale,
    resetVerticalScale,
    panVertical,
    panHorizontal,
    pan2D,
    resetPan,
    rebasePanBaseline,
    updatePriceFormat,
    setTheme,
  ]);

  const isInitialMountRef = useRef(true);
  const prevSymbolRef = useRef(symbol);
  const prevFirstBarTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (symbol !== prevSymbolRef.current) {
      prevSymbolRef.current = symbol;
      isInitialMountRef.current = true;
    }
  }, [symbol]);

  // Update data when bars change
  useEffect(() => {
    if (chartInstance && candlestickSeries && volumeSeries) {
      if (getBars && getBars() === bars) {
        return;
      }
      const isInitial = isInitialMountRef.current;
      if (bars.length > 0) {
        isInitialMountRef.current = false;
      }
      const firstBarTime = bars[0]?.time ?? null;
      const isFarJump =
        prevFirstBarTimeRef.current !== null &&
        firstBarTime !== null &&
        Math.abs(firstBarTime - prevFirstBarTimeRef.current) > 86400 * 2;
      prevFirstBarTimeRef.current = firstBarTime;

      const shouldPreserve = !isInitial && !autoFitOnDataChange && !isFarJump;
      if (!shouldPreserve) {
        resetPan?.();
        resetVerticalScale?.();
      }
      setData(bars, shouldPreserve);
    }
  }, [bars, chartInstance, candlestickSeries, volumeSeries, setData, getBars, autoFitOnDataChange, resetPan, resetVerticalScale]);

  // Crosshair event subscription for external listener and bottom vertical bar number badge
  useEffect(() => {
    if (!chartInstance) return;

    let crosshairRafId: number | null = null;
    let pendingCrosshairParam: MouseEventParams | null = null;

    const applyCrosshairUpdate = (param: MouseEventParams) => {
      // 处于移动端单指拖动 K 线状态时，绝不响应或更新十字星标尺，避免拖拽被劫持
      if (isDraggingRef.current && dragSourceRef.current === 'touch') {
        setCrosshairBar((prev) => (prev !== null ? null : prev));
        setCrosshairPrice((prev) => (prev !== null ? null : prev));
        return;
      }

      if (!param.point) {
        setCrosshairBar((prev) => (prev !== null ? null : prev));
        setCrosshairPrice((prev) => (prev !== null ? null : prev));
        onCrosshairPriceChange?.(null);
        return;
      }

      // 1. Right Crosshair Price Badge (Horizontal Line)
      const y = param.point.y;
      const containerHeight = containerRef.current?.clientHeight || 400;
      const clampedY = Math.max(12, Math.min(containerHeight - 12, y));
      const price = coordinateToPrice ? coordinateToPrice(y) : null;
      if (price !== null && typeof price === 'number' && Number.isFinite(price)) {
        onCrosshairPriceChange?.(price);
        const decimals = getSymbolDecimals(symbol);
        const formattedPrice = price.toFixed(decimals);
        setCrosshairPrice((prev) => {
          if (prev && prev.y === clampedY && prev.formattedPrice === formattedPrice) {
            return prev;
          }
          return { y: clampedY, formattedPrice };
        });
      } else {
        onCrosshairPriceChange?.(null);
        setCrosshairPrice((prev) => (prev !== null ? null : prev));
      }

      // 2. Bottom Crosshair Bar Number Badge (Vertical Line)
      if (!param.time) {
        setCrosshairBar((prev) => (prev !== null ? null : prev));
        return;
      }

      const time = typeof param.time === 'number' ? param.time : Number(param.time);
      const barIdx = getBarIndexAtTime(time);
      if (barIdx === null) {
        setCrosshairBar((prev) => (prev !== null ? null : prev));
        return;
      }

      const exactX = timeToCoordinate(time) ?? param.point.x;
      const containerWidth =
        containerRef.current?.getBoundingClientRect().width || containerRef.current?.clientWidth || 800;
      const clampedX = Math.max(20, Math.min(containerWidth - 20, exactX));
      const nextBarNumber = barIdx + 1;

      setCrosshairBar((prev) => {
        if (prev && prev.x === clampedX && prev.barNumber === nextBarNumber) {
          return prev;
        }
        return {
          x: clampedX,
          barNumber: nextBarNumber,
        };
      });
    };

    const handleCrosshair = (param: MouseEventParams) => {
      if (crosshairRafId === null) {
        // Leading-edge: provides instant zero-latency feedback on first movement/event
        applyCrosshairUpdate(param);
        crosshairRafId = requestAnimationFrame(() => {
          crosshairRafId = null;
          if (pendingCrosshairParam !== null) {
            applyCrosshairUpdate(pendingCrosshairParam);
            pendingCrosshairParam = null;
          }
        });
      } else {
        // High-frequency movements within the frame window are throttled
        pendingCrosshairParam = param;
      }
    };

    chartInstance.subscribeCrosshairMove(handleCrosshair);
    return () => {
      if (crosshairRafId !== null) {
        cancelAnimationFrame(crosshairRafId);
        crosshairRafId = null;
      }
      chartInstance.unsubscribeCrosshairMove(handleCrosshair);
    };
  }, [chartInstance, getBarIndexAtTime, timeToCoordinate, coordinateToPrice, symbol]);

  // Click event subscription
  useEffect(() => {
    if (!chartInstance || !onClick) return;
    chartInstance.subscribeClick(onClick);
    return () => {
      chartInstance.unsubscribeClick(onClick);
    };
  }, [chartInstance, onClick]);

  // Synchronize crosshair visibility with activeTool
  useEffect(() => {
    if (!chartInstance) return;
    const isCrosshair = !activeTool || activeTool === 'crosshair';
    chartInstance.applyOptions({
      crosshair: {
        mode: isCrosshair ? CrosshairMode.Normal : CrosshairMode.Hidden,
      },
    });
    if (!isCrosshair) {
      chartInstance.clearCrosshairPosition();
      setCrosshairBar(null);
      setCrosshairPrice(null);
    }
  }, [chartInstance, activeTool]);

  const handleMouseLeave = () => {
    chartInstance?.clearCrosshairPosition();
    setCrosshairBar(null);
    setCrosshairPrice(null);
    onCrosshairPriceChange?.(null);
  };

  const longPressTimerRef = useRef<NodeJS.Timeout | number | null>(null);
  const touchStartPosRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const lastLongPressTimeRef = useRef<number>(0);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const isDraggingRef = useRef(false);
  const dragSourceRef = useRef<'pointer' | 'touch' | null>(null);
  const isTouchDragStartedRef = useRef(false);
  const isPinchingRef = useRef(false);
  /* 移动端双指缩放基准：锁定起始双指间距、逻辑可视范围和双指中心点，避免缩放抖动及触边漂移 */
  const pinchInitialDistanceRef = useRef<number>(0);
  const pinchInitialRangeRef = useRef<{ from: number; to: number } | null>(null);
  const pinchInitialMidXRef = useRef<number>(0);
  const pinchInitialMidYRef = useRef<number>(0);
  const pinchInitialVerticalRef = useRef<ZoomBaseline | null>(null);
  const lastXRef = useRef(0);
  const lastYRef = useRef(0);
  const accumulatedDeltaXRef = useRef(0);
  const accumulatedDeltaYRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);

  const schedulePan = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      const dx = accumulatedDeltaXRef.current;
      const dy = accumulatedDeltaYRef.current;
      accumulatedDeltaXRef.current = 0;
      accumulatedDeltaYRef.current = 0;
      if (dx !== 0) panHorizontal?.(dx);
      if (dy !== 0) panVertical?.(dy);
    });
  }, [panHorizontal, panVertical]);

  const startDrag = useCallback((source: 'pointer' | 'touch', clientX: number, clientY: number) => {
    if (isPinchingRef.current) return;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    accumulatedDeltaXRef.current = 0;
    accumulatedDeltaYRef.current = 0;
    isDraggingRef.current = true;
    dragSourceRef.current = source;
    lastXRef.current = clientX;
    lastYRef.current = clientY;
    isTouchDragStartedRef.current = false;
    if (source === 'touch' && !touchStartPosRef.current) {
      touchStartPosRef.current = { clientX, clientY };
    }
  }, []);

  const endDrag = useCallback((source: 'pointer' | 'touch') => {
    if (dragSourceRef.current === source) {
      isDraggingRef.current = false;
      dragSourceRef.current = null;
      isTouchDragStartedRef.current = false;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      accumulatedDeltaXRef.current = 0;
      accumulatedDeltaYRef.current = 0;
    }
  }, []);

  const beginPinch = useCallback(
    (touches: TouchList | React.TouchList) => {
      isPinchingRef.current = true;
      clearLongPressTimer();
      touchStartPosRef.current = null;
      setCrosshairBar(null);
      setCrosshairPrice(null);
      isTouchDragStartedRef.current = false;
      chartInstance?.clearCrosshairPosition();
      chartInstance?.applyOptions({ crosshair: { mode: CrosshairMode.Hidden } });

      if (isDraggingRef.current && dragSourceRef.current === 'touch') {
        endDrag('touch');
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      accumulatedDeltaXRef.current = 0;
      accumulatedDeltaYRef.current = 0;

      const t0 = touches[0];
      const t1 = touches[1];
      if (t0 && t1) {
        pinchInitialDistanceRef.current = Math.max(
          12,
          Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY)
        );
        const rect = containerRef.current?.getBoundingClientRect();
        const midClientX = (t0.clientX + t1.clientX) / 2;
        const midClientY = (t0.clientY + t1.clientY) / 2;
        pinchInitialMidXRef.current = rect ? midClientX - rect.left : midClientX;
        pinchInitialMidYRef.current = rect ? midClientY - rect.top : midClientY;
        const range = chartInstance?.timeScale().getVisibleLogicalRange();
        pinchInitialRangeRef.current = range ? { from: range.from, to: range.to } : null;
        pinchInitialVerticalRef.current = captureZoomBaseline?.(pinchInitialMidYRef.current) ?? null;
      }
    },
    [chartInstance, clearLongPressTimer, endDrag, captureZoomBaseline]
  );

  const updatePinch = useCallback(
    (touches: TouchList | React.TouchList) => {
      const t0 = touches[0];
      const t1 = touches[1];
      if (!t0 || !t1) return;

      const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
      if (pinchInitialDistanceRef.current <= 0 || !pinchInitialRangeRef.current) {
        beginPinch(touches);
        return;
      }
      if (dist > 0) {
        const ratio = dist / pinchInitialDistanceRef.current;
        zoomTimeScaleFromRange(
          pinchInitialRangeRef.current.from,
          pinchInitialRangeRef.current.to,
          ratio,
          pinchInitialMidXRef.current,
          pinchInitialMidYRef.current,
          pinchInitialVerticalRef.current
        );
      }
    },
    [beginPinch, zoomTimeScaleFromRange]
  );

  const verticalScaleRafIdRef = useRef<number | null>(null);
  const pendingScaleRef = useRef<number | null>(null);
  const leftStretchCleanupRef = useRef<(() => void) | null>(null);

  const scheduleVerticalScale = useCallback((scale: number) => {
    pendingScaleRef.current = scale;
    if (verticalScaleRafIdRef.current !== null) return;
    verticalScaleRafIdRef.current = requestAnimationFrame(() => {
      verticalScaleRafIdRef.current = null;
      if (pendingScaleRef.current !== null) {
        setVerticalScale?.(pendingScaleRef.current);
        pendingScaleRef.current = null;
      }
    });
  }, [setVerticalScale]);

  // Master unmount hook that explicitly checks and cancels all pending animation frames and window event listeners
  useEffect(() => {
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      if (verticalScaleRafIdRef.current) cancelAnimationFrame(verticalScaleRafIdRef.current);
      if (leftStretchCleanupRef.current) leftStretchCleanupRef.current();
      clearLongPressTimer();
    };
  }, []);

  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      const pointerType = e.pointerType || (e as any)?.pointerType;
      if (pointerType === 'touch') return;
      if (!isDraggingRef.current || dragSourceRef.current !== 'pointer') return;
      const clientX = typeof e.clientX === 'number' ? e.clientX : 0;
      const clientY = typeof e.clientY === 'number' ? e.clientY : 0;
      const deltaX = clientX - lastXRef.current;
      const deltaY = clientY - lastYRef.current;
      lastXRef.current = clientX;
      lastYRef.current = clientY;
      if (deltaX !== 0 || deltaY !== 0) {
        accumulatedDeltaXRef.current += deltaX;
        accumulatedDeltaYRef.current += deltaY;
        schedulePan();
      }
    };

    const handleWindowPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      endDrag('pointer');
      rebasePanBaseline?.();
    };

    const handleWindowTouchMove = (e: TouchEvent) => {
      const touchCount = e.touches ? e.touches.length : 0;

      // 1. Two or more fingers: Double-finger pinch zoom mode (horizontal viewport zoom anchored at midpoint).
      // Firmly shut down and bypass all single-finger dragging and vertical stretch logic to prevent twitching/conflict.
      if (touchCount >= 2) {
        if (!isPinchingRef.current) {
          beginPinch(e.touches);
        } else {
          updatePinch(e.touches);
        }
        return;
      }

      // 2. Pinch lockout: decaying pinch gesture where 1 finger lingers on glass.
      // Never resume dragging or calculate delta against stale pre-pinch positions.
      if (isPinchingRef.current) {
        return;
      }

      // 3. Strictly single-finger drag
      if (!isDraggingRef.current || dragSourceRef.current !== 'touch' || touchCount !== 1) {
        return;
      }

      const touch = e.touches[0];
      const clientX = touch.clientX;
      const clientY = touch.clientY;

      // 手指发生有效位移（>4px）判定为明确拖动 K 线画布，隐藏十字星并清除位置，绝不被十字虚线劫持
      if (touchStartPosRef.current) {
        const dx = clientX - touchStartPosRef.current.clientX;
        const dy = clientY - touchStartPosRef.current.clientY;
        if (Math.hypot(dx, dy) > 4) {
          if (!isTouchDragStartedRef.current) {
            isTouchDragStartedRef.current = true;
            chartInstance?.applyOptions({ crosshair: { mode: CrosshairMode.Hidden } });
          }
          chartInstance?.clearCrosshairPosition();
          setCrosshairBar(null);
          setCrosshairPrice(null);
        }
      }

      const deltaX = clientX - lastXRef.current;
      const deltaY = clientY - lastYRef.current;
      lastXRef.current = clientX;
      lastYRef.current = clientY;

      // Guard against abnormal sensor jumps
      if (Math.hypot(deltaX, deltaY) > 150) {
        return;
      }

      if (deltaX !== 0 || deltaY !== 0) {
        accumulatedDeltaXRef.current += deltaX;
        accumulatedDeltaYRef.current += deltaY;
        schedulePan();
      }
    };

    const handleWindowTouchEnd = (e: TouchEvent) => {
      const remainingTouches = e.touches ? e.touches.length : 0;

      if (remainingTouches < 2) {
        pinchInitialDistanceRef.current = 0;
        pinchInitialRangeRef.current = null;
        pinchInitialVerticalRef.current = null;
      }

      if (remainingTouches === 0) {
        // All fingers lifted: smoothly reset pinch mode and drag state
        isPinchingRef.current = false;
        pinchInitialDistanceRef.current = 0;
        pinchInitialRangeRef.current = null;
        pinchInitialVerticalRef.current = null;
        endDrag('touch');
        clearLongPressTimer();
        touchStartPosRef.current = null;
        isTouchDragStartedRef.current = false;

        const targetCrosshairMode =
          !activeTool || activeTool === 'crosshair' ? CrosshairMode.Normal : CrosshairMode.Hidden;
        chartInstance?.applyOptions({
          crosshair: { mode: targetCrosshairMode },
        });
        chartInstance?.clearCrosshairPosition();
        setCrosshairBar(null);
        setCrosshairPrice(null);
        rebasePanBaseline?.();
      } else if (remainingTouches === 1 && e.touches[0]) {
        // One finger still on screen after pinch: maintain pinch lockout to prevent jump
        lastXRef.current = e.touches[0].clientX;
        lastYRef.current = e.touches[0].clientY;
      }
    };

    window.addEventListener('pointermove', handleWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    window.addEventListener('touchmove', handleWindowTouchMove, { passive: true });
    window.addEventListener('touchend', handleWindowTouchEnd);
    window.addEventListener('touchcancel', handleWindowTouchEnd);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
      window.removeEventListener('touchmove', handleWindowTouchMove);
      window.removeEventListener('touchend', handleWindowTouchEnd);
      window.removeEventListener('touchcancel', handleWindowTouchEnd);
    };
  }, [schedulePan, endDrag, clearLongPressTimer, rebasePanBaseline, beginPinch, updatePinch, activeTool, chartInstance]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Mobile touches are exclusively handled by touch listeners to prevent multi-finger coordinate oscillation
    const pointerType = e.pointerType || (e.nativeEvent as any)?.pointerType;
    if (pointerType === 'touch') return;

    const button = typeof e.button === 'number' ? e.button : 0;
    if (button === 1) {
      // 中键用于临时测距虚线（DrawingOverlay 接管），仅阻止浏览器默认的自动滚动圆圈图标，不触发画布拖拽平移
      e.preventDefault();
      return;
    }
    if (button !== 0) return;

    const target = e.target as HTMLElement;
    if (target?.closest?.('button, input, select, textarea, [data-testid="left-vertical-stretch-handle"]')) {
      return;
    }

    const isCrosshair = !activeTool || activeTool === 'crosshair';
    if (!isCrosshair) return;

    const clientX = typeof e.clientX === 'number' ? e.clientX : 0;
    const clientY = typeof e.clientY === 'number' ? e.clientY : 0;
    startDrag('pointer', clientX, clientY);
  };

  const handleMiddleButtonPreventDefault = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      e.preventDefault();
    }
  }, []);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const touchCount = e.touches ? e.touches.length : 0;

      // Two or more fingers: Double-finger pinch zoom mode
      if (touchCount >= 2) {
        beginPinch(e.touches);
        return;
      }

      // Single finger touch
      if (touchCount === 1) {
        // If decaying from pinch (e.g. user just released one finger from a pinch),
        // do NOT start single finger pan until all fingers are lifted to avoid coordinate jumps
        if (isPinchingRef.current) {
          clearLongPressTimer();
          touchStartPosRef.current = null;
          return;
        }

        const touch = e.touches[0];
        touchStartPosRef.current = { clientX: touch.clientX, clientY: touch.clientY };

        const rect = e.currentTarget.getBoundingClientRect();
        const x = touch.clientX - rect.left;
        const y = touch.clientY - rect.top;
        const touchedPrice = coordinateToPrice(y);

        // Start drag for single finger touch if crosshair mode and not on interactive handle
        const target = e.target as HTMLElement;
        const isCrosshair = !activeTool || activeTool === 'crosshair';
        if (
          isCrosshair &&
          !target?.closest?.('button, input, select, textarea, [data-testid="left-vertical-stretch-handle"]')
        ) {
          if (!isDraggingRef.current) {
            startDrag('touch', touch.clientX, touch.clientY);
          }
        }

        clearLongPressTimer();
        longPressTimerRef.current = setTimeout(() => {
          const price = touchedPrice ?? coordinateToPrice(y);
          if (price !== null && price > 0 && onChartContextMenu) {
            lastLongPressTimeRef.current = Date.now();
            endDrag('touch');
            try {
              if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                navigator.vibrate(50);
              }
            } catch {
              // vibration not supported or allowed
            }
            onChartContextMenu({
              x,
              y,
              price: roundToSymbolTick(price, symbol),
              timestamp: Date.now(),
            });
          }
          longPressTimerRef.current = null;
        }, 500);
      }
    },
    [activeTool, beginPinch, clearLongPressTimer, coordinateToPrice, onChartContextMenu, startDrag, symbol]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const touchCount = e.touches ? e.touches.length : 0;

      if (touchCount >= 2) {
        clearLongPressTimer();
        touchStartPosRef.current = null;
        return;
      }

      if (isPinchingRef.current) {
        clearLongPressTimer();
        touchStartPosRef.current = null;
        return;
      }

      if (touchCount !== 1) {
        clearLongPressTimer();
        return;
      }

      const touch = e.touches[0];
      const clientX = touch.clientX;
      const clientY = touch.clientY;

      if (touchStartPosRef.current) {
        const dx = clientX - touchStartPosRef.current.clientX;
        const dy = clientY - touchStartPosRef.current.clientY;
        const dist = Math.hypot(dx, dy);

        if (dist > 4 && isDraggingRef.current && dragSourceRef.current === 'touch') {
          if (!isTouchDragStartedRef.current) {
            isTouchDragStartedRef.current = true;
            chartInstance?.applyOptions({ crosshair: { mode: CrosshairMode.Hidden } });
          }
          chartInstance?.clearCrosshairPosition();
          setCrosshairBar(null);
          setCrosshairPrice(null);
        }

        if (dist > 10) {
          clearLongPressTimer();
        }
      }
    },
    [chartInstance, clearLongPressTimer]
  );

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const remainingTouches = e.touches ? e.touches.length : 0;

      if (remainingTouches < 2) {
        pinchInitialDistanceRef.current = 0;
        pinchInitialRangeRef.current = null;
        pinchInitialVerticalRef.current = null;
      }

      if (remainingTouches === 0) {
        isPinchingRef.current = false;
        pinchInitialDistanceRef.current = 0;
        pinchInitialRangeRef.current = null;
        pinchInitialVerticalRef.current = null;
        clearLongPressTimer();
        touchStartPosRef.current = null;
        isTouchDragStartedRef.current = false;
        endDrag('touch');

        const targetCrosshairMode =
          !activeTool || activeTool === 'crosshair' ? CrosshairMode.Normal : CrosshairMode.Hidden;
        chartInstance?.applyOptions({
          crosshair: { mode: targetCrosshairMode },
        });
        chartInstance?.clearCrosshairPosition();
        setCrosshairBar(null);
        setCrosshairPrice(null);
        rebasePanBaseline?.();
      } else if (remainingTouches === 1 && e.touches[0]) {
        lastXRef.current = e.touches[0].clientX;
        lastYRef.current = e.touches[0].clientY;
      }
    },
    [activeTool, chartInstance, clearLongPressTimer, endDrag, rebasePanBaseline]
  );

  const handleTouchCancel = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const remainingTouches = e.touches ? e.touches.length : 0;

      if (remainingTouches < 2) {
        pinchInitialDistanceRef.current = 0;
        pinchInitialRangeRef.current = null;
        pinchInitialVerticalRef.current = null;
      }

      if (remainingTouches === 0) {
        isPinchingRef.current = false;
        pinchInitialDistanceRef.current = 0;
        pinchInitialRangeRef.current = null;
        pinchInitialVerticalRef.current = null;
        clearLongPressTimer();
        touchStartPosRef.current = null;
        isTouchDragStartedRef.current = false;
        endDrag('touch');

        const targetCrosshairMode =
          !activeTool || activeTool === 'crosshair' ? CrosshairMode.Normal : CrosshairMode.Hidden;
        chartInstance?.applyOptions({
          crosshair: { mode: targetCrosshairMode },
        });
        chartInstance?.clearCrosshairPosition();
        setCrosshairBar(null);
        setCrosshairPrice(null);
        rebasePanBaseline?.();
      } else if (remainingTouches === 1 && e.touches[0]) {
        lastXRef.current = e.touches[0].clientX;
        lastYRef.current = e.touches[0].clientY;
      }
    },
    [activeTool, chartInstance, clearLongPressTimer, endDrag, rebasePanBaseline]
  );

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (Date.now() - lastLongPressTimeRef.current < 800) {
      return;
    }
    if (!onChartContextMenu) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const price = coordinateToPrice(y);
    if (price !== null && price > 0) {
      onChartContextMenu({ x, y, price: roundToSymbolTick(price, symbol), timestamp: Date.now() });
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target?.closest?.('button, input, select, textarea, [data-testid="left-vertical-stretch-handle"]')) {
      return;
    }
    resetPan();
    resetVerticalScale();
  };

  const leftTouchStartYRef = useRef<number | null>(null);
  const leftTouchInitialScaleRef = useRef<number>(1.0);
  const lastLeftTapTimeRef = useRef<number>(0);

  const handleLeftStretchTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    e.stopPropagation();

    const now = Date.now();
    // Double tap detection (within 300ms)
    if (now - lastLeftTapTimeRef.current < 300) {
      resetPan();
      resetVerticalScale();
      leftTouchStartYRef.current = null;
      lastLeftTapTimeRef.current = 0;
      return;
    }
    lastLeftTapTimeRef.current = now;

    leftTouchStartYRef.current = e.touches[0].clientY;
    leftTouchInitialScaleRef.current = getVerticalScale ? getVerticalScale() : 1.0;
  };

  const handleLeftStretchTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (leftTouchStartYRef.current === null || e.touches.length !== 1) return;
    e.stopPropagation();

    const currentY = e.touches[0].clientY;
    const deltaY = currentY - leftTouchStartYRef.current;
    // Dragging UP (negative deltaY): stretch taller
    // Dragging DOWN (positive deltaY): compress flatter
    const scaleFactor = Math.pow(1.008, -deltaY);
    const newScale = leftTouchInitialScaleRef.current * scaleFactor;
    scheduleVerticalScale(newScale);
  };

  const handleLeftStretchTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (verticalScaleRafIdRef.current !== null) {
      cancelAnimationFrame(verticalScaleRafIdRef.current);
      verticalScaleRafIdRef.current = null;
    }
    if (pendingScaleRef.current !== null) {
      setVerticalScale?.(pendingScaleRef.current);
      pendingScaleRef.current = null;
    }
    leftTouchStartYRef.current = null;
  };

  const handleLeftStretchTouchCancel = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (verticalScaleRafIdRef.current !== null) {
      cancelAnimationFrame(verticalScaleRafIdRef.current);
      verticalScaleRafIdRef.current = null;
    }
    if (pendingScaleRef.current !== null) {
      setVerticalScale?.(pendingScaleRef.current);
      pendingScaleRef.current = null;
    }
    leftTouchStartYRef.current = null;
  };

  const handleLeftStretchMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    leftStretchCleanupRef.current?.();

    const startY = e.clientY;
    const initialScale = getVerticalScale ? getVerticalScale() : 1.0;

    const handleWindowMouseMove = (moveEvent: MouseEvent) => {
      const deltaY = moveEvent.clientY - startY;
      // Dragging UP (negative deltaY): stretch taller
      // Dragging DOWN (positive deltaY): compress flatter
      const scaleFactor = Math.pow(1.008, -deltaY);
      const newScale = initialScale * scaleFactor;
      scheduleVerticalScale(newScale);
    };

    const cleanup = () => {
      if (verticalScaleRafIdRef.current !== null) {
        cancelAnimationFrame(verticalScaleRafIdRef.current);
        verticalScaleRafIdRef.current = null;
      }
      if (pendingScaleRef.current !== null) {
        setVerticalScale?.(pendingScaleRef.current);
        pendingScaleRef.current = null;
      }
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      if (leftStretchCleanupRef.current === cleanup) {
        leftStretchCleanupRef.current = null;
      }
    };

    const handleWindowMouseUp = () => {
      cleanup();
    };

    leftStretchCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
  };

  const handleLeftStretchDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    resetPan();
    resetVerticalScale();
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Desktop mouse wheel: smooth anchored viewport zoom within comfortable barSpacing bounds; never pans horizontally at limits
    const handleNativeWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[data-testid="left-vertical-stretch-handle"]')) {
        if (e.cancelable) {
          e.preventDefault();
        }
        e.stopPropagation();
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 16;
        else if (e.deltaMode === 2) dy *= 100;
        const initialScale = getVerticalScale ? getVerticalScale() : 1.0;
        // Rolling UP (negative deltaY): stretch taller; rolling DOWN (positive deltaY): compress flatter
        const scaleFactor = Math.pow(1.002, -dy);
        const newScale = initialScale * scaleFactor;
        setVerticalScale?.(newScale);
        return;
      }

      if (target?.closest?.('button, input, select, textarea')) {
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      // Ignore pure horizontal trackpad swipes (unless ctrlKey trackpad pinch) so vertical zoom never fights horizontal gestures
      if (e.deltaY === 0 || (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5)) {
        return;
      }

      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= 100;

      const clampedDy = Math.max(-180, Math.min(180, dy));
      const sensitivity = e.ctrlKey ? 0.005 : 0.001;
      const rawScaleFactor = Math.exp(-clampedDy * sensitivity);
      const scaleFactor = Math.max(0.1, Math.min(10.0, rawScaleFactor));
      const rect = container.getBoundingClientRect();
      const anchorX = e.clientX - rect.left;
      const anchorY = e.clientY - rect.top;

      zoomTimeScale(scaleFactor, anchorX, anchorY);
    };

    // Capture-phase touch interception so Lightweight Charts canvas never treats 2-finger pinch or pinch-release as a horizontal drag
    const handleCaptureTouchStart = (e: TouchEvent) => {
      if (e.touches && e.touches.length >= 2) {
        beginPinch(e.touches);
        if (e.cancelable) {
          e.preventDefault();
        }
        e.stopPropagation();
      }
    };

    const handleCaptureTouchMove = (e: TouchEvent) => {
      const touchCount = e.touches ? e.touches.length : 0;
      if (touchCount >= 2) {
        updatePinch(e.touches);
        if (e.cancelable) {
          e.preventDefault();
        }
        e.stopPropagation();
      } else if (isPinchingRef.current) {
        // Lingering 1 finger right after pinch: block canvas drag until all fingers lift
        if (e.cancelable) {
          e.preventDefault();
        }
        e.stopPropagation();
      }
    };

    const handleCaptureTouchEnd = (e: TouchEvent) => {
      if (!isPinchingRef.current) return;
      const remainingTouches = e.touches ? e.touches.length : 0;

      if (remainingTouches < 2) {
        pinchInitialDistanceRef.current = 0;
        pinchInitialRangeRef.current = null;
        pinchInitialVerticalRef.current = null;
      }

      if (remainingTouches === 0) {
        isPinchingRef.current = false;
        isTouchDragStartedRef.current = false;
        pinchInitialVerticalRef.current = null;
        endDrag('touch');
        clearLongPressTimer();
        touchStartPosRef.current = null;
        setCrosshairBar(null);
        setCrosshairPrice(null);
        if (chartInstance) {
          chartInstance.applyOptions({
            crosshair: {
              mode: !activeTool || activeTool === 'crosshair' ? CrosshairMode.Normal : CrosshairMode.Hidden,
            },
          });
        }
        rebasePanBaseline?.();
      } else if (remainingTouches === 1 && e.touches[0]) {
        lastXRef.current = e.touches[0].clientX;
        lastYRef.current = e.touches[0].clientY;
      }
      e.stopPropagation();
    };

    container.addEventListener('wheel', handleNativeWheel, { passive: false });
    container.addEventListener('touchstart', handleCaptureTouchStart, { passive: false, capture: true });
    container.addEventListener('touchmove', handleCaptureTouchMove, { passive: false, capture: true });
    container.addEventListener('touchend', handleCaptureTouchEnd, { capture: true });
    container.addEventListener('touchcancel', handleCaptureTouchEnd, { capture: true });

    return () => {
      container.removeEventListener('wheel', handleNativeWheel);
      container.removeEventListener('touchstart', handleCaptureTouchStart, { capture: true });
      container.removeEventListener('touchmove', handleCaptureTouchMove, { capture: true });
      container.removeEventListener('touchend', handleCaptureTouchEnd, { capture: true });
      container.removeEventListener('touchcancel', handleCaptureTouchEnd, { capture: true });
    };
  }, [chartInstance, activeTool, zoomTimeScale, beginPinch, updatePinch, endDrag, clearLongPressTimer, rebasePanBaseline, getVerticalScale, setVerticalScale]);

  return (
    <div
      ref={containerRef}
      onMouseLeave={handleMouseLeave}
      onMouseDown={handleMiddleButtonPreventDefault}
      onAuxClick={handleMiddleButtonPreventDefault}
      onContextMenu={handleContextMenu}
      onPointerDown={handlePointerDown}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      onDoubleClick={handleDoubleClick}
      style={{ touchAction: 'none' }}
      className={`tv-chart-viewport relative isolate w-full h-full min-h-[300px] ${
        theme === 'dark' ? 'bg-[#000000]' : 'bg-tv-bg-primary'
      } overflow-hidden ${className}`}
      data-testid="tv-chart-container"
    >
      {/* Left Vertical Stretch Handle: Invisible 16px width strip on left edge for vertical price zooming */}
      <div
        data-testid="left-vertical-stretch-handle"
        className="absolute left-0 top-0 w-[16px] h-full z-20 cursor-ns-resize opacity-0 bg-transparent select-none touch-none"
        title="上下拖拽伸缩K线高度，双击重置"
        onMouseDown={handleLeftStretchMouseDown}
        onDoubleClick={handleLeftStretchDoubleClick}
        onTouchStart={handleLeftStretchTouchStart}
        onTouchMove={handleLeftStretchTouchMove}
        onTouchEnd={handleLeftStretchTouchEnd}
        onTouchCancel={handleLeftStretchTouchCancel}
      />

      {/* Bottom Crosshair Bar Number Badge (Displayed right at the bottom of the crosshair vertical line) */}
      {crosshairBar && (
        <div
          data-testid="crosshair-bar-badge"
          className={`absolute bottom-1 z-20 -translate-x-1/2 pointer-events-none select-none px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold shadow-md ${
            theme === 'dark'
              ? 'bg-[#2a2e39] text-[#d1d4dc] border border-[#363a45]'
              : 'bg-[#000000] text-white border border-[#000000]'
          }`}
          style={{ left: `${crosshairBar.x}px` }}
        >
          {crosshairBar.barNumber}
        </div>
      )}

      {/* Right Crosshair Price Badge (Displayed right at the right edge of the crosshair horizontal line) */}
      {crosshairPrice && (
        <div
          data-testid="crosshair-price-badge"
          className={`absolute right-1 z-20 -translate-y-1/2 pointer-events-none select-none px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold shadow-md ${
            theme === 'dark'
              ? 'bg-[#2a2e39] text-[#d1d4dc] border border-[#363a45]'
              : 'bg-[#000000] text-white border border-[#000000]'
          }`}
          style={{ top: `${crosshairPrice.y}px` }}
        >
          {crosshairPrice.formattedPrice}
        </div>
      )}
    </div>
  );
};
