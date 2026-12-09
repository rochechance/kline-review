import { useEffect, useRef, useState, useCallback } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  CandlestickData,
  ColorType,
  CrosshairMode,
  LineStyle,
  Time,
  UTCTimestamp,
  HistogramData,
  LineData,
  TrackingModeExitMode,
} from 'lightweight-charts';
import { BarData } from '../services/api';
import { getSymbolTickSize, getSymbolDecimals } from '../utils/symbolUtils';
import {
  timeToLogicalIndex,
  logicalIndexToTime,
  interpolateLogicalCoordinate,
  refineIntegerLogicalIndex,
  computeInitialScaleMetrics,
  computeZoomedLogicalRange,
  computeZoomAnchoredMidPrice,
} from '../utils/chartScaleMath';

export type ChartTheme = 'light' | 'dark';

export interface ZoomBaseline {
  midPrice: number | null;
  anchorPrice: number | null;
  visibleBars: number;
}

export const DEFAULT_BAR_SPACING = 6;
export const MIN_BAR_SPACING = 1.0;
export const MAX_BAR_SPACING = 40.0;

export interface UseChartOptions {
  autoResize?: boolean;
  theme?: ChartTheme;
  symbol?: string;
  chartType?: 'candlestick' | 'line';
}

export interface UseChartReturn {
  chartInstance: IChartApi | null;
  candlestickSeries: ISeriesApi<'Candlestick'> | null;
  lineSeries: ISeriesApi<'Line'> | null;
  volumeSeries: ISeriesApi<'Histogram'> | null;
  emaSeries: ISeriesApi<'Line'> | null;
  chartType: 'candlestick' | 'line';
  setChartType: (type: 'candlestick' | 'line') => void;
  isReady: boolean;
  theme: ChartTheme;
  setTheme: (theme: ChartTheme) => void;
  timeToCoordinate: (time: number) => number | null;
  priceToCoordinate: (price: number) => number | null;
  coordinateToTime: (coordinate: number) => number | null;
  coordinateToPrice: (coordinate: number) => number | null;
  setData: (bars: BarData[], preserveRange?: boolean) => void;
  focusDataAndRange: (bars: BarData[], from: number, to: number) => void;
  updateBar: (bar: BarData) => void;
  fitContent: () => void;
  currentEma: number | null;
  getBars: () => BarData[];
  getBarIndexAtTime: (time: number) => number | null;
  setVerticalScale: (scale: number) => void;
  getVerticalScale: () => number;
  resetVerticalScale: () => void;
  panVertical: (deltaY: number) => void;
  panHorizontal: (deltaX: number) => void;
  pan2D: (deltaX: number, deltaY: number) => void;
  resetPan: () => void;
  rebasePanBaseline?: () => void;
  updatePriceFormat: (symbol?: string) => void;
  zoomTimeScale: (scaleFactor: number, anchorX?: number, anchorY?: number) => void;
  zoomTimeScaleFromRange: (
    initialFrom: number,
    initialTo: number,
    ratio: number,
    anchorX?: number,
    anchorY?: number,
    baseline?: ZoomBaseline | null
  ) => void;
  captureZoomBaseline: (anchorY?: number) => ZoomBaseline | null;
}

export interface ChartThemeConfig {
  background: string;
  grid: string;
  text: string;
  textSecondary: string;
  border: string;
  crosshair: string;
  candle: {
    upColor: string;
    borderUpColor: string;
    wickUpColor: string;
    downColor: string;
    borderDownColor: string;
    wickDownColor: string;
  };
  volume: {
    bull: string;
    bear: string;
  };
  ema: string;
}

export const CHART_THEMES: Record<ChartTheme, ChartThemeConfig> = {
  light: {
    background: '#ffffff',
    grid: '#f0f3fa',
    text: '#131722',
    textSecondary: '#787b86',
    border: '#e0e3eb',
    crosshair: '#9598a1',
    candle: {
      upColor: '#ffffff', // hollow / white body
      borderUpColor: '#111111', // crisp black border
      wickUpColor: '#111111', // black wick
      downColor: '#111111', // solid black body
      borderDownColor: '#111111', // black border
      wickDownColor: '#111111', // black wick
    },
    volume: {
      bull: '#11111144',
      bear: '#787b8644',
    },
    ema: '#2962ff',
  },
  dark: {
    background: '#000000', // Pure black
    grid: '#1e222d',
    text: '#d1d4dc',
    textSecondary: '#787b86',
    border: '#2a2e39',
    crosshair: '#787b86',
    candle: {
      upColor: '#089981', // TradingView vibrant green
      borderUpColor: '#089981',
      wickUpColor: '#089981',
      downColor: '#f23645', // TradingView vibrant red
      borderDownColor: '#f23645',
      wickDownColor: '#f23645',
    },
    volume: {
      bull: '#08998144',
      bear: '#f2364544',
    },
    ema: '#2962ff',
  },
};

export function calculateEMA(bars: BarData[], period: number = 20): Array<{ time: UTCTimestamp; value: number }> {
  if (bars.length === 0) return [];
  const k = 2 / (period + 1);
  const result: Array<{ time: UTCTimestamp; value: number }> = [];
  let ema = bars[0].close;

  for (let i = 0; i < bars.length; i++) {
    const close = bars[i].close;
    if (i < period) {
      const slice = bars.slice(0, i + 1);
      const sum = slice.reduce((acc, b) => acc + b.close, 0);
      ema = sum / slice.length;
    } else {
      ema = close * k + ema * (1 - k);
    }
    result.push({
      time: bars[i].time as UTCTimestamp,
      value: ema,
    });
  }
  return result;
}

export function useChart(
  containerRef: React.RefObject<HTMLDivElement>,
  options: UseChartOptions = {}
): UseChartReturn {
  const { autoResize = true, theme: initialTheme = 'light', chartType: initialChartType = 'candlestick' } = options;

  const chartRef = useRef<IChartApi | null>(null);
  const candlestickSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const lineSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  const [currentTheme, setCurrentTheme] = useState<ChartTheme>(initialTheme);
  const themeRef = useRef<ChartTheme>(initialTheme);
  const [currentChartType, setCurrentChartType] = useState<'candlestick' | 'line'>(initialChartType);
  const chartTypeRef = useRef<'candlestick' | 'line'>(initialChartType);
  const symbolRef = useRef<string | undefined>(options.symbol);

  const updatePriceFormat = useCallback((sym?: string) => {
    const targetSymbol = sym ?? symbolRef.current;
    if (targetSymbol) {
      const minMove = getSymbolTickSize(targetSymbol);
      const precision = getSymbolDecimals(targetSymbol);
      if (candlestickSeriesRef.current) {
        candlestickSeriesRef.current.applyOptions({
          priceFormat: {
            type: 'price',
            minMove,
            precision,
          },
        });
      }
      if (lineSeriesRef.current) {
        lineSeriesRef.current.applyOptions({
          priceFormat: {
            type: 'price',
            minMove,
            precision,
          },
        });
      }
    }
  }, []);

  useEffect(() => {
    symbolRef.current = options.symbol;
    if ((candlestickSeriesRef.current || lineSeriesRef.current) && options.symbol) {
      updatePriceFormat(options.symbol);
    }
  }, [options.symbol, updatePriceFormat]);

  const [isReady, setIsReady] = useState(false);
  const [currentEma, setCurrentEma] = useState<number | null>(null);
  const lastEmaRef = useRef<number | null>(null);
  const prevBarEmaRef = useRef<number | null>(null);
  const lastEmaBarTimeRef = useRef<number | null>(null);
  const verticalScaleRef = useRef<number>(1.0);
  const verticalOffsetRef = useRef<number>(0);
  const pricePerBarRef = useRef<number | null>(null);
  const anchorMidPriceRef = useRef<number | null>(null);
  const lastPriceSpanRef = useRef<number>(100);
  const lastMidPriceRef = useRef<number | null>(null);
  const lastAppliedMidRef = useRef<number | null>(null);
  const lastAppliedSpanRef = useRef<number | null>(null);
  const pendingLogicalRangeRef = useRef<{
    committedFrom: number;
    committedTo: number;
    pendingFrom: number;
    pendingTo: number;
  } | null>(null);
  const barsRef = useRef<BarData[]>([]);

  const setTheme = useCallback((newTheme: ChartTheme) => {
    themeRef.current = newTheme;
    setCurrentTheme(newTheme);
    const themeConfig = CHART_THEMES[newTheme];

    if (chartRef.current) {
      chartRef.current.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: themeConfig.background },
          textColor: themeConfig.textSecondary,
        },
        grid: {
          vertLines: { color: themeConfig.grid },
          horzLines: { color: themeConfig.grid },
        },
        crosshair: {
          vertLine: { color: themeConfig.crosshair },
          horzLine: { color: themeConfig.crosshair },
        },
        trackingMode: {
          exitMode: TrackingModeExitMode.OnTouchEnd,
        },
      });
    }

    if (candlestickSeriesRef.current) {
      candlestickSeriesRef.current.applyOptions({
        upColor: themeConfig.candle.upColor,
        borderUpColor: themeConfig.candle.borderUpColor,
        wickUpColor: themeConfig.candle.wickUpColor,
        downColor: themeConfig.candle.downColor,
        borderDownColor: themeConfig.candle.borderDownColor,
        wickDownColor: themeConfig.candle.wickDownColor,
      });
    }

    if (volumeSeriesRef.current && barsRef.current.length > 0) {
      const volData = barsRef.current.map((b) => ({
        time: b.time as UTCTimestamp,
        value: b.volume,
        color: b.close >= b.open ? themeConfig.volume.bull : themeConfig.volume.bear,
      }));
      volumeSeriesRef.current.setData(volData);
    }
  }, []);

  useEffect(() => {
    if (options.theme && options.theme !== themeRef.current) {
      setTheme(options.theme);
    }
  }, [options.theme, setTheme]);

  const autoscaleInfoProvider = useCallback((original: any) => {
    const res = original();
    if (!res || !res.priceRange) return res;

    const naturalSpan = res.priceRange.maxValue - res.priceRange.minValue;
    const naturalMid = (res.priceRange.maxValue + res.priceRange.minValue) / 2;
    if (naturalSpan > 0) {
      lastPriceSpanRef.current = naturalSpan;
      lastMidPriceRef.current = naturalMid;
    }

    if (naturalSpan <= 0 && pricePerBarRef.current === null) {
      lastAppliedMidRef.current = naturalMid;
      lastAppliedSpanRef.current = naturalSpan;
      return res;
    }

    const logicalRange = chartRef.current?.timeScale().getVisibleLogicalRange();
    const visibleCount = logicalRange
      ? Math.max(1, logicalRange.to - logicalRange.from + 1)
      : (barsRef.current.length || 100);

    const k = pricePerBarRef.current || (naturalSpan > 0 ? naturalSpan / visibleCount : 1.0);
    const span = (visibleCount * k) / verticalScaleRef.current;
    const mid = (anchorMidPriceRef.current ?? naturalMid) + verticalOffsetRef.current;

    lastAppliedMidRef.current = mid;
    lastAppliedSpanRef.current = span;

    return {
      priceRange: {
        minValue: mid - span / 2,
        maxValue: mid + span / 2,
      },
      margins: { above: 0, below: 0 },
    };
  }, []);

  const forceVerticalAutoscale = useCallback(() => {
    if (candlestickSeriesRef.current) {
      try {
        candlestickSeriesRef.current.applyOptions({
          autoscaleInfoProvider: (original: any) => autoscaleInfoProvider(original),
        });
      } catch {}
    }
    if (lineSeriesRef.current) {
      try {
        lineSeriesRef.current.applyOptions({
          autoscaleInfoProvider: (original: any) => autoscaleInfoProvider(original),
        });
      } catch {}
    }
    if (chartRef.current) {
      try {
        chartRef.current.priceScale('right').applyOptions({});
      } catch {}
    }
  }, [autoscaleInfoProvider]);

  const setChartType = useCallback(
    (type: 'candlestick' | 'line') => {
      chartTypeRef.current = type;
      setCurrentChartType(type);
      if (candlestickSeriesRef.current) {
        candlestickSeriesRef.current.applyOptions({
          visible: type === 'candlestick',
        });
      }
      if (lineSeriesRef.current) {
        lineSeriesRef.current.applyOptions({
          visible: type === 'line',
        });
      }
      forceVerticalAutoscale();
    },
    [forceVerticalAutoscale]
  );

  useEffect(() => {
    if (options.chartType && options.chartType !== chartTypeRef.current) {
      setChartType(options.chartType);
    }
  }, [options.chartType, setChartType]);

  const panVertical = useCallback(
    (deltaY: number) => {
      const activeSeries = chartTypeRef.current === 'line' ? lineSeriesRef.current : candlestickSeriesRef.current;
      if (!activeSeries || deltaY === 0) return;
      const container = containerRef.current;
      const chartHeight = container?.clientHeight || 500;

      let span: number | null = null;
      const pTop = activeSeries.coordinateToPrice(0);
      const pBottom = activeSeries.coordinateToPrice(chartHeight);
      if (pTop !== null && pBottom !== null) {
        span = Math.abs(pTop - pBottom);
      }

      if (span === null || span <= 0) {
        const logicalRange = chartRef.current?.timeScale().getVisibleLogicalRange();
        const visibleCount = logicalRange ? Math.max(1, logicalRange.to - logicalRange.from + 1) : 100;
        const k = pricePerBarRef.current || 1.0;
        span = (visibleCount * k) / verticalScaleRef.current;
      }

      if (anchorMidPriceRef.current === null && lastMidPriceRef.current !== null) {
        anchorMidPriceRef.current = lastMidPriceRef.current;
      }

      if (pricePerBarRef.current === null && lastPriceSpanRef.current !== null && lastPriceSpanRef.current > 0) {
        const logicalRange = chartRef.current?.timeScale().getVisibleLogicalRange();
        const visibleCount = logicalRange
          ? Math.max(1, logicalRange.to - logicalRange.from + 1)
          : (barsRef.current.length || 100);
        pricePerBarRef.current = lastPriceSpanRef.current / visibleCount;
      }

      // Dragging down (deltaY > 0) moves content down, so visible mid price increases
      const deltaPrice = (span / chartHeight) * deltaY;
      verticalOffsetRef.current += deltaPrice;
      forceVerticalAutoscale();
    },
    [containerRef, forceVerticalAutoscale]
  );

  const panHorizontal = useCallback(
    (deltaX: number) => {
      const chart = chartRef.current;
      if (!chart || deltaX === 0) return;

      const timeScale = chart.timeScale();
      const optionsBarSpacing = timeScale.options?.().barSpacing;
      let barSpacing =
        typeof optionsBarSpacing === 'number' && optionsBarSpacing > 0
          ? optionsBarSpacing
          : DEFAULT_BAR_SPACING;

      const range = timeScale.getVisibleLogicalRange();
      pendingLogicalRangeRef.current = null;
      if (range && Number.isFinite(range.from) && Number.isFinite(range.to)) {
        const visibleBars = range.to - range.from + 1;
        if ((!optionsBarSpacing || optionsBarSpacing <= 0) && visibleBars > 0) {
          const chartWidth = containerRef.current?.clientWidth || 800;
          barSpacing = chartWidth / visibleBars;
        }
        const deltaBars = deltaX / barSpacing;
        const nextFrom = range.from - deltaBars;
        const nextTo = range.to - deltaBars;
        if (Number.isFinite(nextFrom) && Number.isFinite(nextTo) && nextTo > nextFrom) {
          timeScale.setVisibleLogicalRange({
            from: nextFrom,
            to: nextTo,
          });
        }
      } else {
        const currentPos = timeScale.scrollPosition?.() ?? 0;
        timeScale.scrollToPosition(currentPos - deltaX / barSpacing, false);
      }
      forceVerticalAutoscale();
    },
    [containerRef, forceVerticalAutoscale]
  );

  const pan2D = useCallback(
    (deltaX: number, deltaY: number) => {
      if (deltaX !== 0) {
        panHorizontal(deltaX);
      }
      if (deltaY !== 0) {
        panVertical(deltaY);
      }
    },
    [panHorizontal, panVertical]
  );

  const resetPan = useCallback(() => {
    pendingLogicalRangeRef.current = null;
    anchorMidPriceRef.current = null;
    pricePerBarRef.current = null;
    verticalOffsetRef.current = 0;
    verticalScaleRef.current = 1.0;
    lastAppliedMidRef.current = null;
    lastAppliedSpanRef.current = null;
    forceVerticalAutoscale();
  }, [forceVerticalAutoscale]);

  const rebasePanBaseline = useCallback(() => {
    if (verticalOffsetRef.current !== 0) {
      const baseMid = anchorMidPriceRef.current ?? lastAppliedMidRef.current ?? lastMidPriceRef.current;
      if (baseMid !== null) {
        anchorMidPriceRef.current = baseMid + verticalOffsetRef.current;
      }
      verticalOffsetRef.current = 0;
    }
  }, []);

  const captureZoomBaseline = useCallback(
    (anchorY?: number): ZoomBaseline | null => {
      const chart = chartRef.current;
      const container = containerRef.current;
      if (!chart || !container) return null;

      rebasePanBaseline();
      const range = chart.timeScale().getVisibleLogicalRange();
      const visibleBars = range
        ? Math.max(1, range.to - range.from + 1)
        : (barsRef.current.length || 100);

      if (pricePerBarRef.current === null && lastPriceSpanRef.current > 0) {
        pricePerBarRef.current = lastPriceSpanRef.current / visibleBars;
      }

      const midPrice = anchorMidPriceRef.current ?? lastAppliedMidRef.current ?? lastMidPriceRef.current;
      let anchorPrice: number | null = null;
      if (typeof anchorY === 'number' && Number.isFinite(anchorY)) {
        const chartHeight = container.clientHeight || 500;
        const clampedY = Math.max(0, Math.min(chartHeight, anchorY));
        const activeSeries = chartTypeRef.current === 'line' ? lineSeriesRef.current : candlestickSeriesRef.current;
        const p = activeSeries?.coordinateToPrice(clampedY);
        if (typeof p === 'number' && Number.isFinite(p)) {
          anchorPrice = p;
        }
      }

      return {
        midPrice: midPrice !== null && Number.isFinite(midPrice) ? midPrice : null,
        anchorPrice,
        visibleBars,
      };
    },
    [containerRef, rebasePanBaseline]
  );

  const zoomTimeScale = useCallback(
    (scaleFactor: number, anchorX?: number, anchorY?: number) => {
      const chart = chartRef.current;
      const container = containerRef.current;
      if (!chart || !container || !Number.isFinite(scaleFactor) || scaleFactor <= 0) return;
      const safeScaleFactor = Math.max(0.1, Math.min(10.0, scaleFactor));

      const timeScale = chart.timeScale();
      const actualRange = timeScale.getVisibleLogicalRange();
      if (!actualRange) return;

      const pending = pendingLogicalRangeRef.current;
      const baseRange =
        pending &&
        Math.abs(actualRange.from - pending.committedFrom) < 1e-9 &&
        Math.abs(actualRange.to - pending.committedTo) < 1e-9
          ? { from: pending.pendingFrom, to: pending.pendingTo }
          : actualRange;

      const chartWidth =
        (typeof timeScale.width === 'function' ? timeScale.width() : 0) || container.clientWidth || 800;
      const zoomed = computeZoomedLogicalRange({
        from: baseRange.from,
        to: baseRange.to,
        scaleFactor: safeScaleFactor,
        chartWidth,
        minBarSpacing: MIN_BAR_SPACING,
        maxBarSpacing: MAX_BAR_SPACING,
        anchorX,
        skipIfUnchanged: true,
      });
      if (!zoomed) return;

      if (pricePerBarRef.current === null && lastPriceSpanRef.current > 0) {
        pricePerBarRef.current = lastPriceSpanRef.current / zoomed.oldVisibleBars;
      }

      const baseMid = anchorMidPriceRef.current ?? lastAppliedMidRef.current ?? lastMidPriceRef.current;
      if (baseMid !== null && Number.isFinite(baseMid)) {
        const oldMid = baseMid + verticalOffsetRef.current;
        let anchorPrice: number | null = null;
        if (typeof anchorY === 'number' && Number.isFinite(anchorY)) {
          const chartHeight = container.clientHeight || 500;
          const clampedY = Math.max(0, Math.min(chartHeight, anchorY));
          const activeSeries = chartTypeRef.current === 'line' ? lineSeriesRef.current : candlestickSeriesRef.current;
          const p = activeSeries?.coordinateToPrice(clampedY);
          if (typeof p === 'number' && Number.isFinite(p)) {
            anchorPrice = p;
          }
        }
        anchorMidPriceRef.current = computeZoomAnchoredMidPrice({
          oldMid,
          oldVisibleBars: zoomed.oldVisibleBars,
          newVisibleBars: zoomed.newVisibleBars,
          anchorPrice,
        });
        verticalOffsetRef.current = 0;
      }

      pendingLogicalRangeRef.current = {
        committedFrom: actualRange.from,
        committedTo: actualRange.to,
        pendingFrom: zoomed.from,
        pendingTo: zoomed.to,
      };
      timeScale.setVisibleLogicalRange({ from: zoomed.from, to: zoomed.to });
    },
    [containerRef]
  );

  const zoomTimeScaleFromRange = useCallback(
    (
      initialFrom: number,
      initialTo: number,
      ratio: number,
      anchorX?: number,
      anchorY?: number,
      baseline?: ZoomBaseline | null
    ) => {
      const chart = chartRef.current;
      const container = containerRef.current;
      if (!chart || !container || !Number.isFinite(ratio) || ratio <= 0) return;
      const safeRatio = Math.max(0.1, Math.min(10.0, ratio));

      const timeScale = chart.timeScale();
      const chartWidth =
        (typeof timeScale.width === 'function' ? timeScale.width() : 0) || container.clientWidth || 800;
      const zoomed = computeZoomedLogicalRange({
        from: initialFrom,
        to: initialTo,
        scaleFactor: safeRatio,
        chartWidth,
        minBarSpacing: MIN_BAR_SPACING,
        maxBarSpacing: MAX_BAR_SPACING,
        anchorX,
        skipIfUnchanged: false,
      });
      if (!zoomed) return;

      if (pricePerBarRef.current === null && lastPriceSpanRef.current > 0) {
        pricePerBarRef.current = lastPriceSpanRef.current / zoomed.oldVisibleBars;
      }

      if (baseline && baseline.midPrice !== null && Number.isFinite(baseline.midPrice)) {
        anchorMidPriceRef.current = computeZoomAnchoredMidPrice({
          oldMid: baseline.midPrice,
          oldVisibleBars: baseline.visibleBars,
          newVisibleBars: zoomed.newVisibleBars,
          anchorPrice: baseline.anchorPrice,
        });
        verticalOffsetRef.current = 0;
      } else {
        const baseMid = anchorMidPriceRef.current ?? lastAppliedMidRef.current ?? lastMidPriceRef.current;
        if (baseMid !== null && Number.isFinite(baseMid)) {
          let anchorPrice: number | null = null;
          if (typeof anchorY === 'number' && Number.isFinite(anchorY)) {
            const chartHeight = container.clientHeight || 500;
            const clampedY = Math.max(0, Math.min(chartHeight, anchorY));
            const activeSeries = chartTypeRef.current === 'line' ? lineSeriesRef.current : candlestickSeriesRef.current;
            const p = activeSeries?.coordinateToPrice(clampedY);
            if (typeof p === 'number' && Number.isFinite(p)) {
              anchorPrice = p;
            }
          }
          anchorMidPriceRef.current = computeZoomAnchoredMidPrice({
            oldMid: baseMid + verticalOffsetRef.current,
            oldVisibleBars: zoomed.oldVisibleBars,
            newVisibleBars: zoomed.newVisibleBars,
            anchorPrice,
          });
          verticalOffsetRef.current = 0;
        }
      }

      pendingLogicalRangeRef.current = null;
      timeScale.setVisibleLogicalRange({ from: zoomed.from, to: zoomed.to });
    },
    [containerRef]
  );

  const setVerticalScale = useCallback((scale: number) => {
    const clamped = Math.max(0.1, Math.min(10.0, scale));
    verticalScaleRef.current = clamped;
    forceVerticalAutoscale();
  }, [forceVerticalAutoscale]);

  const getVerticalScale = useCallback(() => {
    return verticalScaleRef.current;
  }, []);

  const resetVerticalScale = useCallback(() => {
    verticalScaleRef.current = 1.0;
    forceVerticalAutoscale();
  }, [forceVerticalAutoscale]);

  useEffect(() => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    const clientWidth = container.clientWidth || 800;
    const clientHeight = container.clientHeight || 500;
    const themeConfig = CHART_THEMES[themeRef.current];

    // Create Lightweight Charts instance with configured theme
    const chart = createChart(container, {
      width: clientWidth,
      height: clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: themeConfig.background },
        textColor: themeConfig.textSecondary,
        fontSize: 11,
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
      },
      grid: {
        vertLines: {
          visible: false,
          color: themeConfig.grid,
        },
        horzLines: {
          visible: false,
          color: themeConfig.grid,
        },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: themeConfig.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelVisible: false,
        },
        horzLine: {
          color: themeConfig.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelVisible: false,
        },
      },
      trackingMode: {
        exitMode: TrackingModeExitMode.OnTouchEnd, // 0: 手指抬起立刻退出 tracking 模式，绝不将下一次触摸误认为继续拖动十字星！
      },
      rightPriceScale: {
        visible: false,
      },
      leftPriceScale: {
        visible: false,
      },
      /* 横轴缩放范围：由自定义滚轮/双指缩放精确限制在 [MIN_BAR_SPACING, MAX_BAR_SPACING]，防止触边时退化为左右漂移 */
      timeScale: {
        visible: false,
        minBarSpacing: MIN_BAR_SPACING,
        barSpacing: DEFAULT_BAR_SPACING,
        fixLeftEdge: false,
        fixRightEdge: false,
        rightOffset: 12,
        shiftVisibleRangeOnNewBar: false,
      },
      /* 关闭 Lightweight Charts 原生无上限滚轮/双指缩放，交由 ChartContainer 的锚定边界缩放逻辑接管，确保缩放丝滑且到边界时不漂移 */
      handleScale: {
        mouseWheel: false,
        pinch: false,
        axisPressedMouseMove: {
          time: true,
          price: true,
        },
        axisDoubleClickReset: false,
      },
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: false, // Turn off native horizontal mouse drag since our unified 2D drag handles it
        horzTouchDrag: false,    // Turn off native touch drag so it doesn't fight unified 2D touch drag
        vertTouchDrag: false,
      },
    });

    // Configure Candlestick series with theme colors and exact symbol price format
    const initialSymbol = symbolRef.current ?? options.symbol;
    const initialTick = getSymbolTickSize(initialSymbol);
    const initialDecimals = getSymbolDecimals(initialSymbol);

    const candlestickSeries = chart.addCandlestickSeries({
      upColor: themeConfig.candle.upColor,
      downColor: themeConfig.candle.downColor,
      borderUpColor: themeConfig.candle.borderUpColor,
      borderDownColor: themeConfig.candle.borderDownColor,
      wickUpColor: themeConfig.candle.wickUpColor,
      wickDownColor: themeConfig.candle.wickDownColor,
      priceLineVisible: false,
      lastValueVisible: false,
      visible: chartTypeRef.current === 'candlestick',
      priceFormat: {
        type: 'price',
        minMove: initialTick,
        precision: initialDecimals,
      },
      autoscaleInfoProvider: (original: any) => autoscaleInfoProvider(original),
    });

    // Line series for switching between candlestick and line chart
    const lineSeries = chart.addLineSeries({
      color: '#2962ff',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: true,
      visible: chartTypeRef.current === 'line',
      title: '',
      priceFormat: {
        type: 'price',
        minMove: initialTick,
        precision: initialDecimals,
      },
      autoscaleInfoProvider: (original: any) => autoscaleInfoProvider(original),
    });

    // EMA 20 line series (Visible on chart per user request, empty title so indicator name is not displayed in top left)
    const emaSeries = chart.addLineSeries({
      color: themeConfig.ema,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      visible: true,
      title: '',
      autoscaleInfoProvider: () => null,
    });

    // Volume histogram - hidden per user requirement
    const volumeSeries = chart.addHistogramSeries({
      priceScaleId: '',
      priceFormat: {
        type: 'volume',
      },
      visible: false,
    });

    chart.priceScale('').applyOptions({
      scaleMargins: {
        top: 0.82,
        bottom: 0,
      },
    });

    chartRef.current = chart;
    candlestickSeriesRef.current = candlestickSeries;
    lineSeriesRef.current = lineSeries;
    volumeSeriesRef.current = volumeSeries;
    emaSeriesRef.current = emaSeries;

    let lastRenderSig = '';
    const syncRenderer = {
      draw: () => {
        pendingLogicalRangeRef.current = null;
        const ts = chart.timeScale();
        const range = ts.getVisibleLogicalRange();
        const barSpacing = ts.options?.().barSpacing ?? 0;
        const scrollPos = ts.scrollPosition?.() ?? 0;
        const activeSeries = chartTypeRef.current === 'line' ? lineSeries : candlestickSeries;
        const paneSize = typeof chart.paneSize === 'function' ? chart.paneSize() : null;
        const w = paneSize?.width || container.clientWidth || 800;
        const h = paneSize?.height || container.clientHeight || 500;
        const pTop = activeSeries.coordinateToPrice(0);
        const pBot = activeSeries.coordinateToPrice(h);
        const pTopStr = typeof pTop === 'number' && Number.isFinite(pTop) ? pTop.toFixed(8) : 'n';
        const pBotStr = typeof pBot === 'number' && Number.isFinite(pBot) ? pBot.toFixed(8) : 'n';
        const sig = `${w}|${h}|${barSpacing.toFixed(6)}|${scrollPos.toFixed(6)}|${range?.from?.toFixed(6) ?? ''}|${range?.to?.toFixed(6) ?? ''}|${pTopStr}|${pBotStr}`;
        if (sig !== lastRenderSig) {
          lastRenderSig = sig;
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('chart-vertical-change'));
          }
        }
      },
    };
    const syncPaneView = {
      renderer: () => syncRenderer,
    };
    const renderSyncPrimitive: ISeriesPrimitive<Time> = {
      paneViews: () => [syncPaneView],
    };
    if (typeof emaSeries.attachPrimitive === 'function') {
      try {
        emaSeries.attachPrimitive(renderSyncPrimitive);
      } catch {}
    }

    setIsReady(true);

    let resizeObserver: ResizeObserver | null = null;
    if (autoResize && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        if (!entries || entries.length === 0 || !chartRef.current) return;
        const entry = entries[0];
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          const timeScale = chartRef.current.timeScale();
          const prevRange = timeScale.getVisibleLogicalRange();
          chartRef.current.applyOptions({ width, height });

          if (
            barsRef.current.length > 0 &&
            prevRange &&
            Number.isFinite(prevRange.from) &&
            Number.isFinite(prevRange.to) &&
            prevRange.to > prevRange.from
          ) {
            const visibleCount = prevRange.to - prevRange.from + 1;
            const rawSpacing = width / visibleCount;
            const clampedSpacing = Math.max(
              MIN_BAR_SPACING,
              Math.min(MAX_BAR_SPACING, rawSpacing)
            );
            const targetVisibleCount = width / clampedSpacing;
            const clampedFrom = prevRange.to - (targetVisibleCount - 1);
            const nextFrom =
              prevRange.from >= -1 && clampedFrom < 0 && prevRange.to > 0
                ? Math.max(0, clampedFrom)
                : clampedFrom;
            pendingLogicalRangeRef.current = null;
            timeScale.setVisibleLogicalRange({
              from: nextFrom,
              to: prevRange.to,
            });
          }
        }
      });
      resizeObserver.observe(container);
    }

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      if (typeof emaSeries.detachPrimitive === 'function') {
        try {
          emaSeries.detachPrimitive(renderSyncPrimitive);
        } catch {}
      }
      try {
        chart.remove();
      } catch {}
      chartRef.current = null;
      candlestickSeriesRef.current = null;
      lineSeriesRef.current = null;
      volumeSeriesRef.current = null;
      emaSeriesRef.current = null;
      barsRef.current = [];
      pricePerBarRef.current = null;
      anchorMidPriceRef.current = null;
      lastAppliedMidRef.current = null;
      lastAppliedSpanRef.current = null;
      pendingLogicalRangeRef.current = null;
      setIsReady(false);
    };
  }, [containerRef, autoResize]);

  const applySeriesData = useCallback(
    (bars: BarData[]) => {
      if (!candlestickSeriesRef.current || !volumeSeriesRef.current || !emaSeriesRef.current) return;

      const candleData: CandlestickData[] = bars.map((b) => ({
        time: b.time as UTCTimestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }));

      const lineData: LineData[] = bars.map((b) => ({
        time: b.time as UTCTimestamp,
        value: b.close,
      }));

      const themeConfig = CHART_THEMES[themeRef.current];
      const volumeData: HistogramData[] = bars.map((b) => {
        const isBull = b.close >= b.open;
        return {
          time: b.time as UTCTimestamp,
          value: b.volume,
          color: isBull ? themeConfig.volume.bull : themeConfig.volume.bear,
        };
      });

      const emaData = calculateEMA(bars, 20);

      candlestickSeriesRef.current.setData(candleData);
      if (lineSeriesRef.current) {
        lineSeriesRef.current.setData(lineData);
      }
      volumeSeriesRef.current.setData(volumeData);
      emaSeriesRef.current.setData(emaData as LineData[]);

      if (emaData.length > 0) {
        const latestVal = emaData[emaData.length - 1].value;
        lastEmaRef.current = latestVal;
        prevBarEmaRef.current = emaData.length > 1 ? emaData[emaData.length - 2].value : null;
        lastEmaBarTimeRef.current = Number(emaData[emaData.length - 1].time);
        setCurrentEma(Math.round(latestVal * 100) / 100);
      } else {
        lastEmaRef.current = null;
        prevBarEmaRef.current = null;
        lastEmaBarTimeRef.current = null;
        setCurrentEma(null);
      }
    },
    []
  );

  // Set full OHLCV series data + EMA
  const setData = useCallback((bars: BarData[], preserveRange: boolean = false) => {
    if (!candlestickSeriesRef.current || !volumeSeriesRef.current || !emaSeriesRef.current) return;
    barsRef.current = [...bars];
    pendingLogicalRangeRef.current = null;

    if (!preserveRange) {
      verticalOffsetRef.current = 0;
      verticalScaleRef.current = 1.0;
      anchorMidPriceRef.current = null;
      pricePerBarRef.current = null;
      lastAppliedMidRef.current = null;
      lastAppliedSpanRef.current = null;
    }

    const chartWidth =
      (typeof chartRef.current?.timeScale().width === 'function' ? chartRef.current.timeScale().width() : 0) ||
      containerRef.current?.clientWidth ||
      800;
    const initialMetrics = computeInitialScaleMetrics(bars, chartWidth, MIN_BAR_SPACING);

    if (bars.length > 0 && pricePerBarRef.current === null && initialMetrics.pricePerBar !== null) {
      pricePerBarRef.current = initialMetrics.pricePerBar;
    }
    if (!preserveRange) {
      if (initialMetrics.initialSpan !== null && initialMetrics.initialSpan > 0) {
        lastPriceSpanRef.current = initialMetrics.initialSpan;
        lastAppliedSpanRef.current = initialMetrics.initialSpan;
      }
      if (initialMetrics.initialMid !== null) {
        lastMidPriceRef.current = initialMetrics.initialMid;
        lastAppliedMidRef.current = initialMetrics.initialMid;
      }
    }

    const prevRange =
      preserveRange && chartRef.current
        ? chartRef.current.timeScale().getVisibleLogicalRange()
        : null;

    applySeriesData(bars);

    if (chartRef.current && bars.length > 0) {
      const isPrevRangeValid =
        preserveRange &&
        prevRange &&
        Number.isFinite(prevRange.from) &&
        Number.isFinite(prevRange.to) &&
        prevRange.to > prevRange.from;

      if (isPrevRangeValid) {
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: prevRange.from,
          to: prevRange.to,
        });
      } else {
        chartRef.current.timeScale().applyOptions({
          minBarSpacing: MIN_BAR_SPACING,
        });
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: initialMetrics.from,
          to: initialMetrics.to,
        });
      }
    }

    forceVerticalAutoscale();

    if (symbolRef.current && candlestickSeriesRef.current) {
      updatePriceFormat(symbolRef.current);
    }
  }, [applySeriesData, forceVerticalAutoscale, updatePriceFormat]);

  // Set full OHLCV series data and focus a target logical range while preserving Option B aspect ratio
  const focusDataAndRange = useCallback(
    (bars: BarData[], from: number, to: number) => {
      if (!candlestickSeriesRef.current || !volumeSeriesRef.current || !emaSeriesRef.current) return;
      barsRef.current = [...bars];
      pendingLogicalRangeRef.current = null;
      anchorMidPriceRef.current = null;
      verticalOffsetRef.current = 0;

      applySeriesData(bars);

      if (bars.length > 0 && Number.isFinite(from) && Number.isFinite(to) && to > from) {
        const startIdx = Math.max(0, Math.floor(from));
        const endIdx = Math.min(bars.length - 1, Math.ceil(to));
        let maxPrice = -Infinity;
        let minPrice = Infinity;
        for (let i = startIdx; i <= endIdx; i++) {
          const b = bars[i];
          if (b.high > maxPrice) maxPrice = b.high;
          if (b.low < minPrice) minPrice = b.low;
        }
        if (Number.isFinite(maxPrice) && Number.isFinite(minPrice)) {
          const naturalSpan = maxPrice - minPrice;
          const naturalMid = (maxPrice + minPrice) / 2;
          lastMidPriceRef.current = naturalMid;
          if (naturalSpan > 0) {
            lastPriceSpanRef.current = naturalSpan;
            const visibleCount = Math.max(1, to - from + 1);
            if (pricePerBarRef.current === null) {
              pricePerBarRef.current = naturalSpan / visibleCount;
            } else {
              const currentSpan = (visibleCount * pricePerBarRef.current) / verticalScaleRef.current;
              if (currentSpan < naturalSpan * 1.15) {
                pricePerBarRef.current = (naturalSpan * 1.15 * verticalScaleRef.current) / visibleCount;
              }
            }
          }
        }
      }

      if (chartRef.current && bars.length > 0 && Number.isFinite(from) && Number.isFinite(to) && to > from) {
        chartRef.current.timeScale().applyOptions({
          minBarSpacing: MIN_BAR_SPACING,
        });
        chartRef.current.timeScale().setVisibleLogicalRange({ from, to });
      }

      forceVerticalAutoscale();

      if (symbolRef.current && candlestickSeriesRef.current) {
        updatePriceFormat(symbolRef.current);
      }
    },
    [applySeriesData, forceVerticalAutoscale, updatePriceFormat]
  );

  // Update single bar (real-time tick or replay step)
  const updateBar = useCallback((bar: BarData) => {
    if (!candlestickSeriesRef.current || !volumeSeriesRef.current || !emaSeriesRef.current) return;

    const bars = barsRef.current;
    const prevTotal = bars.length;
    const prevLastIdx = prevTotal - 1;
    const prevRange = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null;
    let isOutOfOrder = false;
    let isSameBar = false;

    if (bars.length > 0) {
      const lastBar = bars[bars.length - 1];
      if (lastBar.time === bar.time) {
        bars[bars.length - 1] = bar;
        isSameBar = true;
      } else if (bar.time > lastBar.time) {
        bars.push(bar);
      } else {
        isOutOfOrder = true;
        const existingIdx = bars.findIndex((b) => b.time === bar.time);
        if (existingIdx >= 0) {
          bars[existingIdx] = bar;
        } else {
          bars.push(bar);
          bars.sort((a, b) => a.time - b.time);
        }
      }
    } else {
      barsRef.current = [bar];
    }

    const themeConfig = CHART_THEMES[themeRef.current];

    // Out-of-order bar: lightweight-charts update() throws if time < lastTime, so rebuild via setData()
    if (isOutOfOrder) {
      const allSorted = barsRef.current;
      const candles: CandlestickData[] = allSorted.map((b) => ({
        time: b.time as UTCTimestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }));
      const volumes: HistogramData[] = allSorted.map((b) => ({
        time: b.time as UTCTimestamp,
        value: b.volume,
        color: b.close >= b.open ? themeConfig.volume.bull : themeConfig.volume.bear,
      }));
      const emaPoints = calculateEMA(allSorted, 20);
      const linePoints: LineData[] = allSorted.map((b) => ({
        time: b.time as UTCTimestamp,
        value: b.close,
      }));
      candlestickSeriesRef.current.setData(candles);
      if (lineSeriesRef.current) {
        lineSeriesRef.current.setData(linePoints);
      }
      volumeSeriesRef.current.setData(volumes);
      emaSeriesRef.current.setData(emaPoints);
      if (emaPoints.length > 0) {
        lastEmaRef.current = emaPoints[emaPoints.length - 1].value;
        prevBarEmaRef.current = emaPoints.length > 1 ? emaPoints[emaPoints.length - 2].value : null;
        lastEmaBarTimeRef.current = Number(emaPoints[emaPoints.length - 1].time);
        setCurrentEma(Math.round(lastEmaRef.current * 100) / 100);
      }
      return;
    }

    const candleItem: CandlestickData = {
      time: bar.time as UTCTimestamp,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
    };

    const lineItem: LineData = {
      time: bar.time as UTCTimestamp,
      value: bar.close,
    };

    const isBull = bar.close >= bar.open;
    const volumeItem: HistogramData = {
      time: bar.time as UTCTimestamp,
      value: bar.volume,
      color: isBull ? themeConfig.volume.bull : themeConfig.volume.bear,
    };

    // Calculate incremental EMA (period = 20) matching calculateEMA() for both < 20 and >= 20 bars
    const period = 20;
    const k = 2 / (period + 1);
    const currentBars = barsRef.current;
    let nextEma: number;
    if (!isSameBar || lastEmaBarTimeRef.current !== bar.time) {
      prevBarEmaRef.current = lastEmaRef.current;
      lastEmaBarTimeRef.current = bar.time;
    }
    if (currentBars.length <= period) {
      const sum = currentBars.reduce((acc, b) => acc + b.close, 0);
      nextEma = sum / currentBars.length;
    } else {
      const baseEma = prevBarEmaRef.current ?? bar.close;
      nextEma = bar.close * k + baseEma * (1 - k);
    }
    lastEmaRef.current = nextEma;

    candlestickSeriesRef.current.update(candleItem);
    if (lineSeriesRef.current) {
      lineSeriesRef.current.update(lineItem);
    }
    volumeSeriesRef.current.update(volumeItem);
    emaSeriesRef.current.update({
      time: bar.time as UTCTimestamp,
      value: nextEma,
    });

    if (
      !isSameBar &&
      prevTotal > 0 &&
      chartRef.current &&
      prevRange &&
      Number.isFinite(prevRange.from) &&
      Number.isFinite(prevRange.to) &&
      prevRange.to >= prevLastIdx - 1
    ) {
      const newLastIdx = barsRef.current.length - 1;
      const delta = newLastIdx - prevLastIdx;
      if (delta > 0) {
        pendingLogicalRangeRef.current = null;
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: prevRange.from + delta,
          to: prevRange.to + delta,
        });
      }
    }
  }, []);

  const fitContent = useCallback(() => {
    pendingLogicalRangeRef.current = null;
    anchorMidPriceRef.current = null;
    pricePerBarRef.current = null;
    verticalOffsetRef.current = 0;
    verticalScaleRef.current = 1.0;
    lastAppliedMidRef.current = null;
    lastAppliedSpanRef.current = null;
    if (chartRef.current) {
      chartRef.current.timeScale().fitContent();
      chartRef.current.timeScale().applyOptions({
        minBarSpacing: MIN_BAR_SPACING,
      });
    }
    forceVerticalAutoscale();
  }, [forceVerticalAutoscale]);

  const timeToCoordinate = useCallback((time: number): number | null => {
    if (!chartRef.current || !Number.isFinite(time)) return null;
    const timeScale = chartRef.current.timeScale();
    const bars = barsRef.current;

    if (!bars || bars.length === 0 || typeof timeScale.logicalToCoordinate !== 'function') {
      return timeScale.timeToCoordinate(time as UTCTimestamp);
    }

    const logical = timeToLogicalIndex(bars, time);
    if (logical === null) return null;

    const fallbackBarSpacing = timeScale.options?.().barSpacing;
    const coord = interpolateLogicalCoordinate(
      logical,
      (idx) => timeScale.logicalToCoordinate(idx as any),
      typeof fallbackBarSpacing === 'number' ? fallbackBarSpacing : undefined
    );
    if (coord !== null) {
      return coord;
    }

    return timeScale.timeToCoordinate(time as UTCTimestamp);
  }, []);

  const coordinateToTime = useCallback((coordinate: number): number | null => {
    if (!chartRef.current || !Number.isFinite(coordinate)) return null;
    const timeScale = chartRef.current.timeScale();
    const bars = barsRef.current;

    if (!bars || bars.length === 0 || typeof timeScale.coordinateToLogical !== 'function') {
      const t = timeScale.coordinateToTime(coordinate);
      return typeof t === 'number' ? t : null;
    }

    const rawLogical = timeScale.coordinateToLogical(coordinate);
    if (rawLogical === null || typeof rawLogical !== 'number' || isNaN(rawLogical)) {
      const t = timeScale.coordinateToTime(coordinate);
      return typeof t === 'number' ? t : null;
    }

    const logical =
      typeof timeScale.logicalToCoordinate === 'function'
        ? refineIntegerLogicalIndex(rawLogical, coordinate, (idx) => timeScale.logicalToCoordinate(idx as any))
        : rawLogical;

    return logicalIndexToTime(bars, logical);
  }, []);

  const priceToCoordinate = useCallback((price: number): number | null => {
    if (!Number.isFinite(price)) return null;
    const activeSeries = chartTypeRef.current === 'line' ? lineSeriesRef.current : candlestickSeriesRef.current;
    if (!activeSeries) return null;
    const coord = activeSeries.priceToCoordinate(price);
    return typeof coord === 'number' && Number.isFinite(coord) ? coord : null;
  }, []);

  const coordinateToPrice = useCallback((coordinate: number): number | null => {
    if (!Number.isFinite(coordinate)) return null;
    const activeSeries = chartTypeRef.current === 'line' ? lineSeriesRef.current : candlestickSeriesRef.current;
    if (!activeSeries) return null;
    const p = activeSeries.coordinateToPrice(coordinate);
    return typeof p === 'number' && Number.isFinite(p) ? p : null;
  }, []);

  const getBars = useCallback((): BarData[] => {
    return barsRef.current;
  }, []);

  const getBarIndexAtTime = useCallback((time: number): number | null => {
    const bars = barsRef.current;
    if (!bars || bars.length === 0) return null;

    let low = 0;
    let high = bars.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (bars[mid].time === time) return mid;
      if (bars[mid].time < time) low = mid + 1;
      else high = mid - 1;
    }

    if (time >= bars[0].time && time <= bars[bars.length - 1].time) {
      const cand1 = Math.max(0, Math.min(bars.length - 1, high));
      const cand2 = Math.max(0, Math.min(bars.length - 1, low));
      const diff1 = Math.abs(bars[cand1].time - time);
      const diff2 = Math.abs(bars[cand2].time - time);
      return diff1 <= diff2 ? cand1 : cand2;
    }
    return null;
  }, []);

  return {
    chartInstance: chartRef.current,
    candlestickSeries: candlestickSeriesRef.current,
    lineSeries: lineSeriesRef.current,
    volumeSeries: volumeSeriesRef.current,
    emaSeries: emaSeriesRef.current,
    chartType: currentChartType,
    setChartType,
    isReady,
    theme: currentTheme,
    setTheme,
    timeToCoordinate,
    priceToCoordinate,
    coordinateToTime,
    coordinateToPrice,
    setData,
    focusDataAndRange,
    updateBar,
    fitContent,
    currentEma,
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
    zoomTimeScale,
    zoomTimeScaleFromRange,
    captureZoomBaseline,
  };
}
