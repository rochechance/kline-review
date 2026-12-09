import React, { useState, useRef, useEffect, useCallback } from 'react';
import { IChartApi } from 'lightweight-charts';
import { DrawingItem, normalizeDrawingType } from '../../utils/vectorSerializer';
import { getSymbolTickSize, getSymbolDecimals } from '../../utils/symbolUtils';
import { calculateEMA } from '../../hooks/useChart';
import { useChartRenderSync } from '../../hooks/useChartRenderSync';
import { BarData } from '../../services/api';
import { Trendline } from './tools/Trendline';
import { HorizontalRay } from './tools/HorizontalRay';
import { RectangleBox } from './tools/RectangleBox';
import { PositionTool } from './tools/PositionTool';

export interface DrawingOverlayProps {
  drawings: DrawingItem[];
  activeTool: string;
  onSelectTool?: (tool: string) => void;
  onAddDrawing?: (drawing: DrawingItem) => void;
  onUpdateDrawing?: (drawing: DrawingItem) => void;
  onDeleteDrawing?: (id: string) => void;
  onSelectDrawing?: (id: string | null) => void;
  selectedDrawingId?: string | null;
  timeToCoordinate: (time: number) => number | null;
  priceToCoordinate: (price: number) => number | null;
  coordinateToTime: (coordinate: number) => number | null;
  coordinateToPrice: (coordinate: number) => number | null;
  chart?: IChartApi | null;
  bars?: Array<BarData> | Array<{ time: number; open?: number; high?: number; low?: number; close?: number; volume?: number }>;
  symbol?: string;
  timeframe?: string;
  chartType?: 'candlestick' | 'line';
  theme?: 'light' | 'dark';
  onShowToast?: (message: string, durationMs?: number) => void;
  className?: string;
}

interface DraftPoint {
  x: number;
  y: number;
  time: number;
  price: number;
}

interface DrawingDraft {
  start: DraftPoint;
  current: DraftPoint;
}

interface InlineTextEditorState {
  id?: string;
  x: number;
  y: number;
  time: number;
  price: number;
  text: string;
}

interface ActiveDrawingDrag {
  drawingId: string;
  mode: 'move-whole' | 'move-anchor';
  anchorIndex?: number;
  initialDrawing: DrawingItem;
  initialCoords: Array<{ x: number; y: number }>;
  startX: number;
  startY: number;
  startLocalX: number;
  startLocalY: number;
  moved: boolean;
  isText?: boolean;
}

interface RangeExportPoint {
  time: number;
  x: number;
  y?: number;
  price: number;
  barIndex: number;
}

interface MiddleRulerPoint {
  x: number;
  y: number;
  price: number | null;
  barIndex: number | null;
}

interface MiddleRulerState {
  start: MiddleRulerPoint;
  current: MiddleRulerPoint;
}

export const DrawingOverlay: React.FC<DrawingOverlayProps> = ({
  drawings,
  activeTool = 'crosshair',
  onSelectTool,
  onAddDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onSelectDrawing,
  selectedDrawingId,
  timeToCoordinate,
  priceToCoordinate,
  coordinateToTime,
  coordinateToPrice,
  chart,
  bars = [],
  symbol,
  timeframe = '5m',
  chartType = 'candlestick',
  theme = 'light',
  onShowToast,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const isDrawingRef = useRef(false);
  const drawInputSourceRef = useRef<'pointer' | 'mouse' | 'touch' | null>(null);
  const lastPointerEventTimeRef = useRef<number>(0);
  const [inlineTextEditor, setInlineTextEditor] = useState<InlineTextEditorState | null>(null);
  const [dragPreview, setDragPreview] = useState<DrawingItem | null>(null);
  const activeDragRef = useRef<ActiveDrawingDrag | null>(null);
  const pendingDragUpdateRef = useRef<DrawingItem | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const justFinishedDragRef = useRef(false);
  const justFinishedDragTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeToCoordinateRef = useRef(timeToCoordinate);
  timeToCoordinateRef.current = timeToCoordinate;
  const priceToCoordinateRef = useRef(priceToCoordinate);
  priceToCoordinateRef.current = priceToCoordinate;
  const coordinateToTimeRef = useRef(coordinateToTime);
  coordinateToTimeRef.current = coordinateToTime;
  const coordinateToPriceRef = useRef(coordinateToPrice);
  coordinateToPriceRef.current = coordinateToPrice;
  const onUpdateDrawingRef = useRef(onUpdateDrawing);
  onUpdateDrawingRef.current = onUpdateDrawing;
  const onSelectDrawingRef = useRef(onSelectDrawing);
  onSelectDrawingRef.current = onSelectDrawing;

  const clearJustFinishedDragTimer = useCallback(() => {
    if (justFinishedDragTimerRef.current !== null) {
      clearTimeout(justFinishedDragTimerRef.current);
      justFinishedDragTimerRef.current = null;
    }
  }, []);

  // Range export tool state
  const [rangeExportStart, setRangeExportStart] = useState<RangeExportPoint | null>(null);
  const rangeExportStartRef = useRef<RangeExportPoint | null>(null);
  const [rangeExportHover, setRangeExportHover] = useState<RangeExportPoint | null>(null);
  const isSelectingRangeRef = useRef<boolean>(false);
  const pointerDownPtRef = useRef<DraftPoint | null>(null);

  // MT5-style middle-mouse temporary dashed measurement ruler state
  const [middleRuler, setMiddleRuler] = useState<MiddleRulerState | null>(null);
  const middleRulerActiveRef = useRef(false);
  const inlineTextEditorRef = useRef(inlineTextEditor);
  inlineTextEditorRef.current = inlineTextEditor;

  useEffect(() => {
    return () => {
      clearJustFinishedDragTimer();
      if (draftRafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(draftRafIdRef.current);
        draftRafIdRef.current = null;
      }
    };
  }, [clearJustFinishedDragTimer]);

  useEffect(() => {
    if (activeTool !== 'range-export') {
      rangeExportStartRef.current = null;
      setRangeExportStart(null);
      setRangeExportHover(null);
      isSelectingRangeRef.current = false;
      pointerDownPtRef.current = null;
    }
  }, [activeTool]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeTool === 'range-export') {
        rangeExportStartRef.current = null;
        setRangeExportStart(null);
        setRangeExportHover(null);
        isSelectingRangeRef.current = false;
        pointerDownPtRef.current = null;
        onSelectTool?.('crosshair');
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('keydown', handleEsc);
    };
  }, [activeTool, onSelectTool]);

  const copyToClipboard = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      console.warn('navigator.clipboard.writeText failed, using fallback:', err);
    }
    try {
      if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        textarea.style.top = '-9999px';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const success = document.execCommand('copy');
        document.body.removeChild(textarea);
        return success;
      }
    } catch (err) {
      console.error('execCommand fallback copy failed:', err);
    }
    return false;
  }, []);

  const findNearestBar = useCallback(
    (x: number, clickTime?: number | null): { bar: BarData; index: number; x: number } | null => {
      if (!bars || bars.length === 0) return null;

      const targetTime = clickTime ?? coordinateToTime(x);
      if (targetTime !== null && Number.isFinite(targetTime)) {
        let low = 0;
        let high = bars.length - 1;
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          if (bars[mid].time < targetTime) {
            low = mid + 1;
          } else if (bars[mid].time > targetTime) {
            high = mid - 1;
          } else {
            const barX = timeToCoordinate(bars[mid].time) ?? x;
            return { bar: bars[mid] as BarData, index: mid, x: barX };
          }
        }
        let bestIdx = Math.max(0, Math.min(bars.length - 1, low));
        if (high >= 0 && high < bars.length) {
          if (Math.abs(bars[high].time - targetTime) < Math.abs(bars[bestIdx].time - targetTime)) {
            bestIdx = high;
          }
        }
        const barX = timeToCoordinate(bars[bestIdx].time) ?? x;
        return { bar: bars[bestIdx] as BarData, index: bestIdx, x: barX };
      }

      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < bars.length; i++) {
        const bx = timeToCoordinate(bars[i].time);
        if (bx !== null) {
          const dist = Math.abs(bx - x);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
      }
      const barX = timeToCoordinate(bars[bestIdx].time) ?? x;
      return { bar: bars[bestIdx] as BarData, index: bestIdx, x: barX };
    },
    [bars, coordinateToTime, timeToCoordinate]
  );

  const findNearestBarRef = useRef(findNearestBar);
  findNearestBarRef.current = findNearestBar;
  const chartRef = useRef(chart);
  chartRef.current = chart;

  // MT5-style middle-mouse press-and-hold temporary dashed measurement ruler
  useEffect(() => {
    const clearMiddleRuler = () => {
      if (!middleRulerActiveRef.current) return;
      middleRulerActiveRef.current = false;
      setMiddleRuler(null);
    };

    const resolvePrice = (y: number, rectHeight: number): number | null => {
      const raw = coordinateToPriceRef.current(y);
      if (raw !== null && Number.isFinite(raw)) return raw;
      if (rectHeight > 0) {
        const clampedY = Math.max(0, Math.min(rectHeight, y));
        const clamped = coordinateToPriceRef.current(clampedY);
        if (clamped !== null && Number.isFinite(clamped)) return clamped;
      }
      return null;
    };

    const resolveBarIndex = (x: number): number | null => {
      const timeScale = chartRef.current?.timeScale?.();
      if (timeScale && typeof timeScale.coordinateToLogical === 'function') {
        const logical = timeScale.coordinateToLogical(x);
        if (typeof logical === 'number' && Number.isFinite(logical)) {
          return Math.round(logical);
        }
      }
      const nearest = findNearestBarRef.current(x);
      return nearest ? nearest.index : null;
    };

    const handleWindowMiddleDown = (e: MouseEvent | PointerEvent) => {
      if (e.button !== 1) return;
      if (inlineTextEditorRef.current) return;

      const target = e.target as HTMLElement | null;
      if (target?.closest?.('button, input, select, textarea')) return;

      const container = containerRef.current;
      const svg = svgRef.current;
      if (!container || !svg) return;

      const rect = svg.getBoundingClientRect();
      const hasLayoutBox = rect.width > 0 && rect.height > 0;
      const inChartBounds =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      const insideParent =
        container.contains(target) ||
        Boolean(container.parentElement && target && container.parentElement.contains(target));

      if (hasLayoutBox) {
        if (!inChartBounds || (target && !insideParent)) return;
      } else if (!insideParent) {
        return;
      }

      // Only preventDefault on mousedown (not pointerdown) so browser autoscroll is blocked
      // without suppressing compatibility mouse events.
      if (e.type === 'mousedown') {
        e.preventDefault();
      }

      // If pointerdown already activated the ruler for this press, don't reset start on mousedown.
      if (middleRulerActiveRef.current) return;

      const x = e.clientX - (rect.left || 0);
      const y = e.clientY - (rect.top || 0);
      const startPoint: MiddleRulerPoint = {
        x,
        y,
        price: resolvePrice(y, rect.height),
        barIndex: resolveBarIndex(x),
      };

      middleRulerActiveRef.current = true;
      setMiddleRuler({ start: startPoint, current: startPoint });
    };

    const handleWindowMove = (e: MouseEvent | PointerEvent) => {
      if (!middleRulerActiveRef.current) return;
      const svg = svgRef.current;
      if (!svg) return;

      const rect = svg.getBoundingClientRect();
      const x = e.clientX - (rect.left || 0);
      const y = e.clientY - (rect.top || 0);

      const price = resolvePrice(y, rect.height);
      const barIndex = resolveBarIndex(x);
      setMiddleRuler((prev) => {
        if (!prev) return null;
        return {
          start: prev.start,
          current: {
            x,
            y,
            price: price !== null ? price : prev.current.price,
            barIndex: barIndex !== null ? barIndex : prev.current.barIndex,
          },
        };
      });
    };

    const handleWindowUp = (e: MouseEvent | PointerEvent) => {
      if (!middleRulerActiveRef.current) return;
      if (
        e.type === 'pointercancel' ||
        e.button === 1 ||
        (typeof e.buttons === 'number' && (e.buttons & 4) === 0)
      ) {
        clearMiddleRuler();
      }
    };

    const handleWindowAuxClick = (e: MouseEvent) => {
      if (e.button !== 1) return;
      const container = containerRef.current;
      const target = e.target as HTMLElement | null;
      const insideParent =
        container &&
        (container.contains(target) ||
          Boolean(container.parentElement && target && container.parentElement.contains(target)));
      if (middleRulerActiveRef.current || insideParent) {
        e.preventDefault();
      }
    };

    window.addEventListener('pointerdown', handleWindowMiddleDown, { capture: true });
    window.addEventListener('mousedown', handleWindowMiddleDown, { capture: true });
    window.addEventListener('pointermove', handleWindowMove, { capture: true });
    window.addEventListener('mousemove', handleWindowMove, { capture: true });
    window.addEventListener('mouseup', handleWindowUp, { capture: true });
    window.addEventListener('pointerup', handleWindowUp, { capture: true });
    window.addEventListener('pointercancel', handleWindowUp, { capture: true });
    window.addEventListener('auxclick', handleWindowAuxClick, { capture: true });
    window.addEventListener('blur', clearMiddleRuler);

    return () => {
      window.removeEventListener('pointerdown', handleWindowMiddleDown, { capture: true });
      window.removeEventListener('mousedown', handleWindowMiddleDown, { capture: true });
      window.removeEventListener('pointermove', handleWindowMove, { capture: true });
      window.removeEventListener('mousemove', handleWindowMove, { capture: true });
      window.removeEventListener('mouseup', handleWindowUp, { capture: true });
      window.removeEventListener('pointerup', handleWindowUp, { capture: true });
      window.removeEventListener('pointercancel', handleWindowUp, { capture: true });
      window.removeEventListener('auxclick', handleWindowAuxClick, { capture: true });
      window.removeEventListener('blur', clearMiddleRuler);
    };
  }, []);

  const executeRangeExport = useCallback(
    async (startPt: RangeExportPoint, endPt: RangeExportPoint) => {
      if (!bars || bars.length === 0) return;

      const minIdx = Math.min(startPt.barIndex, endPt.barIndex);
      const maxIdx = Math.max(startPt.barIndex, endPt.barIndex);
      const count = maxIdx - minIdx + 1;
      if (count < 2) return;

      const selectedBars = bars.slice(minIdx, maxIdx + 1) as BarData[];
      if (selectedBars.length < 2) return;

      const fullEmaPoints = calculateEMA(bars as BarData[], 20);
      const emaMap = new Map<number, number>();
      fullEmaPoints.forEach((e) => {
        emaMap.set(Number(e.time), e.value);
      });

      const decimals = getSymbolDecimals(symbol);
      const isLineChart = chartType === 'line';

      // Single concise Markdown table optimized for AI (ChatGPT / Claude / Gemini) parsing and indexing
      const lines: string[] = [];
      if (isLineChart) {
        lines.push('| Bar | Close | EMA20 |');
        lines.push('|:---:|:---:|:---:|');
      } else {
        lines.push('| Bar | Open | High | Low | Close | EMA20 |');
        lines.push('|:---:|:---:|:---:|:---:|:---:|:---:|');
      }

      selectedBars.forEach((bar, idx) => {
        const barNo = minIdx + idx + 1;
        const c = (bar.close !== undefined ? bar.close : 0).toFixed(decimals);
        const emaVal = emaMap.get(bar.time);
        const emaStr = emaVal !== undefined ? emaVal.toFixed(decimals) : c;

        if (isLineChart) {
          lines.push(`| ${barNo} | ${c} | ${emaStr} |`);
        } else {
          const o = (bar.open !== undefined ? bar.open : bar.close).toFixed(decimals);
          const h = (bar.high !== undefined ? bar.high : bar.close).toFixed(decimals);
          const l = (bar.low !== undefined ? bar.low : bar.close).toFixed(decimals);
          lines.push(`| ${barNo} | ${o} | ${h} | ${l} | ${c} | ${emaStr} |`);
        }
      });

      const exportText = lines.join('\n');
      const ok = await copyToClipboard(exportText);
      if (ok) {
        const dataLabel = isLineChart ? '折线图数据' : 'K线数据';
        onShowToast?.(`已复制 ${selectedBars.length} 根 ${symbol || ''} (${timeframe}) ${dataLabel}到剪贴板`, 3000);
      } else {
        onShowToast?.(
          isLineChart ? '复制折线图数据失败，请检查剪贴板权限' : '复制 K 线数据失败，请检查剪贴板权限',
          3500
        );
      }
    },
    [bars, symbol, timeframe, chartType, copyToClipboard, onShowToast]
  );

  const getEditorPosition = useCallback((x: number, y: number) => {
    const containerWidth =
      svgRef.current?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 800) || 800;
    const containerHeight =
      svgRef.current?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 600) || 600;

    const editorWidth = Math.min(280, Math.max(220, containerWidth - 24));
    const minX = 12;
    const maxX = Math.max(minX, containerWidth - editorWidth - 12);
    const clampedX = Math.min(Math.max(minX, x - 20), maxX);

    let targetY = y - 48;
    if (y < 60) {
      targetY = y + 16;
    }
    const minY = 12;
    const maxY = Math.max(minY, containerHeight - 56);
    const clampedY = Math.min(Math.max(minY, targetY), maxY);

    return { x: clampedX, y: clampedY, width: editorWidth };
  }, []);

  const getFallbackTime = useCallback((): number => {
    if (bars && bars.length > 0) {
      return bars[bars.length - 1].time;
    }
    return Math.floor(Date.now() / 1000);
  }, [bars]);

  // Re-project SVG elements in the exact same animation frame as Lightweight Charts canvas paints
  useChartRenderSync(chart, svgRef);

  const [isDrawing, setIsDrawing] = useState(false);
  const [draft, setDraft] = useState<DrawingDraft | null>(null);
  const draftRafIdRef = useRef<number | null>(null);
  const pendingDraftPtRef = useRef<DraftPoint | null>(null);

  const isCrosshair = activeTool === 'crosshair';
  const isEraser = activeTool === 'eraser';
  const canInteractWithDrawings = isCrosshair || isEraser;
  const isInteractiveDrawingTool = [
    'trendline',
    'horizontal-ray',
    'ray',
    'rect',
    'rectangle',
    'position',
    'risk-reward',
    'fibonacci',
    'text',
    'measure',
    'range-export',
  ].includes(activeTool);

  useEffect(() => {
    if (!isCrosshair) {
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      activeDragRef.current = null;
      pendingDragUpdateRef.current = null;
      setDragPreview(null);
    }
    if (!isInteractiveDrawingTool) {
      if (draftRafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(draftRafIdRef.current);
        draftRafIdRef.current = null;
      }
      isDrawingRef.current = false;
      drawInputSourceRef.current = null;
      pendingDraftPtRef.current = null;
      setIsDrawing(false);
      setDraft(null);
    }
  }, [isCrosshair, isInteractiveDrawingTool]);

  const getSvgCoordinates = useCallback(
    (e: any): DraftPoint | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();

      const touch = e.touches?.[0] || e.changedTouches?.[0];
      const clientX = touch ? touch.clientX : typeof e.clientX === 'number' ? e.clientX : 0;
      const clientY = touch ? touch.clientY : typeof e.clientY === 'number' ? e.clientY : 0;

      const x = clientX - (rect.left || 0);
      const y = clientY - (rect.top || 0);

      const rawPrice = coordinateToPrice(y);
      if (rawPrice === null || !Number.isFinite(rawPrice)) return null;
      const rawTime = coordinateToTime(x);
      const time = rawTime !== null && Number.isFinite(rawTime) ? rawTime : getFallbackTime();

      return { x, y, time, price: rawPrice };
    },
    [coordinateToTime, coordinateToPrice, getFallbackTime]
  );

  const finishDrawing = useCallback(
    (endPoint?: DraftPoint) => {
      if (draftRafIdRef.current !== null) {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(draftRafIdRef.current);
        }
        draftRafIdRef.current = null;
      }

      // Synchronous ref guard prevents double-commit when both pointerup and mouseup fire
      if (!isDrawingRef.current || !draft) return;
      isDrawingRef.current = false;

      const pt = endPoint || draft.current;
      const { start } = draft;
      const dx = Math.abs(pt.x - start.x);
      const dy = Math.abs(pt.y - start.y);

      const isRay = activeTool === 'horizontal-ray' || activeTool === 'ray';
      const isRect = activeTool === 'rect' || activeTool === 'rectangle';
      const isPosition = activeTool === 'position' || activeTool === 'risk-reward';
      const isText = activeTool === 'text';

      if (isText) {
        setInlineTextEditor({
          x: start.x,
          y: start.y,
          time: start.time,
          price: start.price,
          text: '',
        });
        setIsDrawing(false);
        setDraft(null);
        return;
      }

      // Allow completion if dragged > 3px, or if single-click ray tool
      if (dx > 3 || dy > 3 || isRay) {
        const newId = `d_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const currentBarIndex = bars && bars.length > 0 ? bars.length : 1;
        const currentBarTime = bars && bars.length > 0 ? bars[bars.length - 1].time : Math.floor(Date.now() / 1000);
        let newDrawing: DrawingItem | null = null;

        if (activeTool === 'trendline') {
          newDrawing = {
            id: newId,
            type: 'trendline',
            points: [
              { time: start.time, price: start.price },
              { time: pt.time, price: pt.price },
            ],
            properties: { color: '#2962ff', lineWidth: 2 },
            createdBarIndex: currentBarIndex,
            createdTime: currentBarTime,
          };
        } else if (isRay) {
          newDrawing = {
            id: newId,
            type: 'ray',
            points: [{ time: start.time, price: start.price }],
            properties: { color: '#2962ff', lineWidth: 2 },
            createdBarIndex: currentBarIndex,
            createdTime: currentBarTime,
          };
        } else if (isRect) {
          newDrawing = {
            id: newId,
            type: 'rect',
            points: [
              { time: start.time, price: start.price },
              { time: pt.time, price: pt.price },
            ],
            properties: {
              strokeColor: '#2962ff',
              fillColor: 'rgba(41, 98, 255, 0.2)',
              lineWidth: 1.5,
            },
            createdBarIndex: currentBarIndex,
            createdTime: currentBarTime,
          };
        } else if (isPosition) {
          const entryPrice = start.price;
          const targetPrice = pt.price;
          const isLong = targetPrice >= entryPrice;
          const defaultRiskDist = Math.abs(targetPrice - entryPrice) * 0.5 || (entryPrice * 0.01);
          const stopPrice = isLong ? entryPrice - defaultRiskDist : entryPrice + defaultRiskDist;
          const risk = Math.abs(entryPrice - stopPrice);
          const reward = Math.abs(targetPrice - entryPrice);
          const rr = risk > 0 ? Number((reward / risk).toFixed(2)) : 2.0;

          newDrawing = {
            id: newId,
            type: 'position',
            points: [
              { time: start.time, price: entryPrice },
              { time: pt.time, price: targetPrice },
              { time: pt.time, price: stopPrice },
            ],
            properties: {
              direction: isLong ? 'long' : 'short',
              entryPrice,
              targetPrice,
              stopPrice,
              riskRewardRatio: rr,
            },
            createdBarIndex: currentBarIndex,
            createdTime: currentBarTime,
          };
        } else if (activeTool === 'fibonacci') {
          newDrawing = {
            id: newId,
            type: 'fibonacci',
            points: [
              { time: start.time, price: start.price },
              { time: pt.time, price: pt.price },
            ],
            properties: {
              color: '#2962ff',
            },
            createdBarIndex: currentBarIndex,
            createdTime: currentBarTime,
          };
        } else if (activeTool === 'measure') {
          newDrawing = {
            id: newId,
            type: 'measure',
            points: [
              { time: start.time, price: start.price },
              { time: pt.time, price: pt.price },
            ],
            properties: {
              color: '#2962ff',
            },
            createdBarIndex: currentBarIndex,
            createdTime: currentBarTime,
          };
        }

        if (newDrawing && onAddDrawing) {
          onAddDrawing(newDrawing);
        }
      }

      setIsDrawing(false);
      setDraft(null);
    },
    [draft, activeTool, onAddDrawing, bars]
  );

  const handlePointerDown = (
    e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement> | React.TouchEvent<SVGSVGElement>
  ) => {
    if (inlineTextEditor) return;
    if (isDrawingRef.current) return;
    if (!isInteractiveDrawingTool) return;
    if ('button' in e && typeof e.button === 'number' && e.button !== 0) return;

    // Deduplicate pointer/mouse/touch compatibility events when a real pointer event just fired
    const now = Date.now();
    if (e.type === 'pointerdown') {
      drawInputSourceRef.current = 'pointer';
      lastPointerEventTimeRef.current = now;
    } else if (e.type === 'mousedown' || e.type === 'touchstart') {
      if (drawInputSourceRef.current === 'pointer' || now - lastPointerEventTimeRef.current < 800) {
        return;
      }
      drawInputSourceRef.current = e.type === 'mousedown' ? 'mouse' : 'touch';
    }
    pendingDraftPtRef.current = null;

    const pt = getSvgCoordinates(e);
    if (!pt) return;

    if (activeTool === 'range-export') {
      const nearest = findNearestBar(pt.x, pt.time);
      if (!nearest) return;

      const currentStart = rangeExportStartRef.current;
      if (!currentStart) {
        // First point clicked
        const startPoint: RangeExportPoint = {
          time: nearest.bar.time,
          x: nearest.x,
          y: pt.y,
          price: nearest.bar.close,
          barIndex: nearest.index,
        };
        rangeExportStartRef.current = startPoint;
        setRangeExportStart(startPoint);
        setRangeExportHover(startPoint);
        pointerDownPtRef.current = pt;
        isSelectingRangeRef.current = true;
      } else {
        // Second point clicked
        // Enforce that ending bar CANNOT be the same bar as the starting bar
        if (nearest.index === currentStart.barIndex) {
          return;
        }

        const endPoint: RangeExportPoint = {
          time: nearest.bar.time,
          x: nearest.x,
          y: pt.y,
          price: nearest.bar.close,
          barIndex: nearest.index,
        };
        rangeExportStartRef.current = null;
        setRangeExportStart(null);
        setRangeExportHover(null);
        isSelectingRangeRef.current = false;
        pointerDownPtRef.current = null;
        executeRangeExport(currentStart, endPoint);
        onSelectTool?.('crosshair');
      }
      return;
    }

    try {
      if ('pointerId' in e) {
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      }
    } catch {}

    isDrawingRef.current = true;
    setIsDrawing(true);
    setDraft({ start: pt, current: pt });
  };

  const handlePointerMove = (
    e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement> | React.TouchEvent<SVGSVGElement>
  ) => {
    if (inlineTextEditor) return;
    if (e.type === 'pointermove') {
      lastPointerEventTimeRef.current = Date.now();
    } else if (
      (e.type === 'mousemove' || e.type === 'touchmove') &&
      (drawInputSourceRef.current === 'pointer' || Date.now() - lastPointerEventTimeRef.current < 800)
    ) {
      return;
    }

    if (activeTool === 'range-export') {
      const pt = getSvgCoordinates(e);
      if (pt) {
        const nearest = findNearestBar(pt.x, pt.time);
        if (nearest) {
          setRangeExportHover({
            time: nearest.bar.time,
            x: nearest.x,
            y: pt.y,
            price: nearest.bar.close,
            barIndex: nearest.index,
          });
        }
      }
      return;
    }

    if (!isDrawingRef.current || !draft) return;
    const pt = getSvgCoordinates(e);
    if (!pt) return;

    pendingDraftPtRef.current = pt;
    if (draftRafIdRef.current === null) {
      if (typeof requestAnimationFrame === 'function') {
        draftRafIdRef.current = requestAnimationFrame(() => {
          draftRafIdRef.current = null;
          if (pendingDraftPtRef.current) {
            const nextPt = pendingDraftPtRef.current;
            setDraft((prev) => (prev ? { ...prev, current: nextPt } : null));
          }
        });
      } else {
        setDraft((prev) => (prev ? { ...prev, current: pt } : null));
      }
    }
  };

  const handlePointerUp = (
    e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement> | React.TouchEvent<SVGSVGElement>
  ) => {
    if (
      (e.type === 'mouseup' || e.type === 'touchend') &&
      (drawInputSourceRef.current === 'pointer' || Date.now() - lastPointerEventTimeRef.current < 800)
    ) {
      return;
    }
    drawInputSourceRef.current = null;

    if (activeTool === 'range-export') {
      const currentStart = rangeExportStartRef.current;
      if (isSelectingRangeRef.current && currentStart) {
        const pt = getSvgCoordinates(e);
        if (pt && pointerDownPtRef.current) {
          const dist = Math.hypot(pt.x - pointerDownPtRef.current.x, pt.y - pointerDownPtRef.current.y);
          const nearest = findNearestBar(pt.x, pt.time);
          if (nearest && nearest.index !== currentStart.barIndex && dist > 15) {
            // Drag-and-release completed
            const endPoint: RangeExportPoint = {
              time: nearest.bar.time,
              x: nearest.x,
              price: nearest.bar.close,
              barIndex: nearest.index,
            };
            rangeExportStartRef.current = null;
            setRangeExportStart(null);
            setRangeExportHover(null);
            isSelectingRangeRef.current = false;
            pointerDownPtRef.current = null;
            executeRangeExport(currentStart, endPoint);
            onSelectTool?.('crosshair');
            return;
          }
        }
        isSelectingRangeRef.current = false;
      }
      return;
    }

    try {
      if ('pointerId' in e) {
        (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
      }
    } catch {}
    if (draftRafIdRef.current !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(draftRafIdRef.current);
      }
      draftRafIdRef.current = null;
    }
    if (inlineTextEditor) return;
    const finalPt = getSvgCoordinates(e) || pendingDraftPtRef.current || draft?.current;
    pendingDraftPtRef.current = null;
    finishDrawing(finalPt);
  };

      const handlePointerCancel = (
    e?: React.PointerEvent<SVGSVGElement> | React.TouchEvent<SVGSVGElement>
  ) => {
    drawInputSourceRef.current = null;
    pendingDraftPtRef.current = null;
    if (activeTool === 'range-export') {
      isSelectingRangeRef.current = false;
      return;
    }
    try {
      if (e && 'pointerId' in e) {
        (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
      }
    } catch {}
    if (draftRafIdRef.current !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(draftRafIdRef.current);
      }
      draftRafIdRef.current = null;
    }
    isDrawingRef.current = false;
    setIsDrawing(false);
    setDraft(null);
  };

  const cancelInlineText = useCallback(() => {
    setInlineTextEditor(null);
    if (activeTool === 'text') {
      onSelectTool?.('crosshair');
    }
  }, [activeTool, onSelectTool]);

  const commitInlineText = useCallback(() => {
    if (!inlineTextEditor) return;
    const trimmed = inlineTextEditor.text.trim();
    if (!trimmed) {
      if (inlineTextEditor.id && onDeleteDrawing) {
        onDeleteDrawing(inlineTextEditor.id);
      }
      setInlineTextEditor(null);
      if (activeTool === 'text') {
        onSelectTool?.('crosshair');
      }
      return;
    }

    if (inlineTextEditor.id) {
      const existing = drawings.find((d) => d.id === inlineTextEditor.id);
      if (existing && onUpdateDrawing) {
        onUpdateDrawing({
          ...existing,
          properties: {
            ...existing.properties,
            text: trimmed,
          },
        });
      }
    } else {
      const newId = `d_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const currentBarIndex = bars && bars.length > 0 ? bars.length : 1;
      const currentBarTime = bars && bars.length > 0 ? bars[bars.length - 1].time : Math.floor(Date.now() / 1000);
      onAddDrawing?.({
        id: newId,
        type: 'text',
        points: [{ time: inlineTextEditor.time, price: inlineTextEditor.price }],
        properties: {
          text: trimmed,
        },
        createdBarIndex: currentBarIndex,
        createdTime: currentBarTime,
      });
    }
    setInlineTextEditor(null);
    onSelectTool?.('crosshair');
  }, [inlineTextEditor, drawings, onUpdateDrawing, onDeleteDrawing, onAddDrawing, bars, activeTool, onSelectTool]);

  const inlineEditorSessionKey = inlineTextEditor
    ? `${inlineTextEditor.id ?? 'new'}_${inlineTextEditor.x}_${inlineTextEditor.y}`
    : null;

  useEffect(() => {
    if (inlineEditorSessionKey) {
      const timer = setTimeout(() => {
        inlineInputRef.current?.focus();
        inlineInputRef.current?.select();
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [inlineEditorSessionKey]);

  // Capture mouse release even if released outside the SVG canvas
  useEffect(() => {
    if (!isDrawing) return;

    const handleWindowPointerUp = (e: PointerEvent) => {
      if (inlineTextEditor) return;
      let pt: DraftPoint | undefined;
      const svg = svgRef.current;
      if (svg) {
        const rect = svg.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const rawPrice = coordinateToPriceRef.current(y);
        if (rawPrice !== null && Number.isFinite(rawPrice)) {
          const rawTime = coordinateToTimeRef.current(x);
          const time = rawTime !== null && Number.isFinite(rawTime) ? rawTime : getFallbackTime();
          pt = { x, y, time, price: rawPrice };
        }
      }
      finishDrawing(pt);
    };

    const handleWindowPointerCancel = () => {
      isDrawingRef.current = false;
      setIsDrawing(false);
      setDraft(null);
    };

    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
    };
  }, [isDrawing, inlineTextEditor, finishDrawing, getFallbackTime]);

  const computeDraggedDrawing = useCallback(
    (activeDrag: ActiveDrawingDrag, clientX: number, clientY: number): DrawingItem => {
      const coordToTime = coordinateToTimeRef.current;
      const coordToPrice = coordinateToPriceRef.current;
      const safeTime = (x: number, fallback: number): number => {
        const v = coordToTime(x);
        return v !== null && Number.isFinite(v) ? v : fallback;
      };
      const safePrice = (y: number, fallback: number): number => {
        const v = coordToPrice(y);
        return v !== null && Number.isFinite(v) ? v : fallback;
      };

      const deltaX = clientX - activeDrag.startX;
      const deltaY = clientY - activeDrag.startY;
      const { initialDrawing, initialCoords, mode, anchorIndex } = activeDrag;
      const type = normalizeDrawingType(initialDrawing.type);

      if (type === 'trendline') {
        const p0 = initialDrawing.points[0];
        const p1 = initialDrawing.points[1];
        const c0 = initialCoords[0] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };
        const c1 = initialCoords[1] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };

        if (mode === 'move-whole') {
          const newX0 = c0.x + deltaX;
          const newY0 = c0.y + deltaY;
          const newX1 = c1.x + deltaX;
          const newY1 = c1.y + deltaY;
          return {
            ...initialDrawing,
            points: [
              {
                time: safeTime(newX0, p0.time),
                price: safePrice(newY0, p0.price),
              },
              {
                time: safeTime(newX1, p1.time),
                price: safePrice(newY1, p1.price),
              },
            ],
          };
        } else if (anchorIndex === 0) {
          const newX0 = c0.x + deltaX;
          const newY0 = c0.y + deltaY;
          return {
            ...initialDrawing,
            points: [
              {
                time: safeTime(newX0, p0.time),
                price: safePrice(newY0, p0.price),
              },
              p1,
            ],
          };
        } else {
          const newX1 = c1.x + deltaX;
          const newY1 = c1.y + deltaY;
          return {
            ...initialDrawing,
            points: [
              p0,
              {
                time: safeTime(newX1, p1.time),
                price: safePrice(newY1, p1.price),
              },
            ],
          };
        }
      }

      if (type === 'ray') {
        const p0 = initialDrawing.points[0];
        const c0 = initialCoords[0] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };
        const newX = c0.x + deltaX;
        const newY = c0.y + deltaY;
        return {
          ...initialDrawing,
          points: [
            {
              time: safeTime(newX, p0.time),
              price: safePrice(newY, p0.price),
            },
          ],
        };
      }

      if (type === 'rect') {
        const p0 = initialDrawing.points[0];
        const p1 = initialDrawing.points[1];
        const c0 = initialCoords[0] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };
        const c1 = initialCoords[1] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };

        if (mode === 'move-whole') {
          const newX0 = c0.x + deltaX;
          const newY0 = c0.y + deltaY;
          const newX1 = c1.x + deltaX;
          const newY1 = c1.y + deltaY;
          return {
            ...initialDrawing,
            points: [
              {
                time: safeTime(newX0, p0.time),
                price: safePrice(newY0, p0.price),
              },
              {
                time: safeTime(newX1, p1.time),
                price: safePrice(newY1, p1.price),
              },
            ],
          };
        } else if (anchorIndex === 0) {
          return {
            ...initialDrawing,
            points: [
              {
                time: safeTime(c0.x + deltaX, p0.time),
                price: safePrice(c0.y + deltaY, p0.price),
              },
              p1,
            ],
          };
        } else if (anchorIndex === 1) {
          return {
            ...initialDrawing,
            points: [
              p0,
              {
                time: safeTime(c1.x + deltaX, p1.time),
                price: safePrice(c1.y + deltaY, p1.price),
              },
            ],
          };
        } else if (anchorIndex === 2) {
          // Corner (x1, y2)
          return {
            ...initialDrawing,
            points: [
              {
                time: safeTime(c0.x + deltaX, p0.time),
                price: p0.price,
              },
              {
                time: p1.time,
                price: safePrice(c1.y + deltaY, p1.price),
              },
            ],
          };
        } else {
          // Corner (x2, y1)
          return {
            ...initialDrawing,
            points: [
              {
                time: p0.time,
                price: safePrice(c0.y + deltaY, p0.price),
              },
              {
                time: safeTime(c1.x + deltaX, p1.time),
                price: p1.price,
              },
            ],
          };
        }
      }

      if (type === 'position') {
        const MIN_POSITION_WIDTH = 100;
        const p0 = initialDrawing.points[0];
        const p1 = initialDrawing.points[1];
        const p2 = initialDrawing.points[2];
        const c0 = initialCoords[0] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };
        const c1 = initialCoords[1] || { x: activeDrag.startLocalX + 140, y: activeDrag.startLocalY - 40 };
        const c2 = initialCoords[2] || { x: activeDrag.startLocalX + 140, y: activeDrag.startLocalY + 30 };

        if (mode === 'move-whole') {
          const newEntryTime = safeTime(c0.x + deltaX, p0.time);
          const newEntryPrice = safePrice(c0.y + deltaY, p0.price);
          const newEndTime = safeTime(c1.x + deltaX, p1 ? p1.time : newEntryTime);
          const newTargetPrice = safePrice(c1.y + deltaY, p1 ? p1.price : newEntryPrice * 1.01);
          const newStopPrice = safePrice(c2.y + deltaY, p2 ? p2.price : newEntryPrice * 0.99);

          const risk = Math.abs(newEntryPrice - newStopPrice);
          const reward = Math.abs(newTargetPrice - newEntryPrice);
          const rr = risk > 0 ? Number((reward / risk).toFixed(2)) : 2.0;

          return {
            ...initialDrawing,
            points: [
              { time: newEntryTime, price: newEntryPrice },
              { time: newEndTime, price: newTargetPrice },
              { time: newEndTime, price: newStopPrice },
            ],
            properties: {
              ...initialDrawing.properties,
              entryPrice: newEntryPrice,
              targetPrice: newTargetPrice,
              stopPrice: newStopPrice,
              riskRewardRatio: rr,
            },
          };
        } else if (anchorIndex === 0) {
          // Entry handle
          const newEntryTime = safeTime(c0.x + deltaX, p0.time);
          const newEntryPrice = safePrice(c0.y + deltaY, p0.price);
          const targetPrice = p1 ? p1.price : (initialDrawing.properties?.targetPrice ?? newEntryPrice * 1.01);
          const stopPrice = p2 ? p2.price : (initialDrawing.properties?.stopPrice ?? newEntryPrice * 0.99);
          const risk = Math.abs(newEntryPrice - stopPrice);
          const reward = Math.abs(targetPrice - newEntryPrice);
          const rr = risk > 0 ? Number((reward / risk).toFixed(2)) : 2.0;

          return {
            ...initialDrawing,
            points: [
              { time: newEntryTime, price: newEntryPrice },
              p1 || { time: newEntryTime, price: targetPrice },
              p2 || { time: newEntryTime, price: stopPrice },
            ],
            properties: {
              ...initialDrawing.properties,
              entryPrice: newEntryPrice,
              riskRewardRatio: rr,
            },
          };
        } else if (anchorIndex === 1) {
          // Target handle: only update price, keep time unchanged
          const preservedTime = p1 ? p1.time : p0.time;
          const preservedStopTime = p2 ? p2.time : preservedTime;
          const newTargetPrice = safePrice(c1.y + deltaY, p1 ? p1.price : p0.price * 1.01);
          const entryPrice = p0.price;
          const stopPrice = p2 ? p2.price : (initialDrawing.properties?.stopPrice ?? entryPrice * 0.99);
          const risk = Math.abs(entryPrice - stopPrice);
          const reward = Math.abs(newTargetPrice - entryPrice);
          const rr = risk > 0 ? Number((reward / risk).toFixed(2)) : 2.0;

          return {
            ...initialDrawing,
            points: [
              p0,
              { time: preservedTime, price: newTargetPrice },
              { time: preservedStopTime, price: stopPrice },
            ],
            properties: {
              ...initialDrawing.properties,
              direction: newTargetPrice >= entryPrice ? 'long' : 'short',
              targetPrice: newTargetPrice,
              riskRewardRatio: rr,
            },
          };
        } else if (anchorIndex === 2) {
          // Stop handle: only update price, keep time unchanged
          const preservedTargetTime = p1 ? p1.time : p0.time;
          const preservedStopTime = p2 ? p2.time : preservedTargetTime;
          const newStopPrice = safePrice(c2.y + deltaY, p2 ? p2.price : p0.price * 0.99);
          const entryPrice = p0.price;
          const targetPrice = p1 ? p1.price : (initialDrawing.properties?.targetPrice ?? entryPrice * 1.01);
          const risk = Math.abs(entryPrice - newStopPrice);
          const reward = Math.abs(targetPrice - entryPrice);
          const rr = risk > 0 ? Number((reward / risk).toFixed(2)) : 2.0;

          return {
            ...initialDrawing,
            points: [
              p0,
              { time: preservedTargetTime, price: targetPrice },
              { time: preservedStopTime, price: newStopPrice },
            ],
            properties: {
              ...initialDrawing.properties,
              direction: newStopPrice <= entryPrice ? 'long' : 'short',
              stopPrice: newStopPrice,
              riskRewardRatio: rr,
            },
          };
        } else {
          // Duration handle (anchorIndex === 3): enforce minimum width and never cross startX
          const clampedEndX = Math.max(c0.x + MIN_POSITION_WIDTH, c1.x + deltaX);
          const rawEndTime = safeTime(clampedEndX, p1 ? p1.time : p0.time);
          const newEndTime = Math.max(p0.time, rawEndTime);
          return {
            ...initialDrawing,
            points: [
              p0,
              { time: newEndTime, price: p1 ? p1.price : p0.price * 1.01 },
              { time: newEndTime, price: p2 ? p2.price : p0.price * 0.99 },
            ],
          };
        }
      }

      if (type === 'fibonacci' || type === 'measure') {
        const p0 = initialDrawing.points[0];
        const p1 = initialDrawing.points[1];
        const c0 = initialCoords[0] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };
        const c1 = initialCoords[1] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };

        if (mode === 'move-whole') {
          return {
            ...initialDrawing,
            points: [
              {
                time: safeTime(c0.x + deltaX, p0.time),
                price: safePrice(c0.y + deltaY, p0.price),
              },
              {
                time: safeTime(c1.x + deltaX, p1.time),
                price: safePrice(c1.y + deltaY, p1.price),
              },
            ],
          };
        } else if (anchorIndex === 0) {
          return {
            ...initialDrawing,
            points: [
              {
                time: safeTime(c0.x + deltaX, p0.time),
                price: safePrice(c0.y + deltaY, p0.price),
              },
              p1,
            ],
          };
        } else {
          return {
            ...initialDrawing,
            points: [
              p0,
              {
                time: safeTime(c1.x + deltaX, p1.time),
                price: safePrice(c1.y + deltaY, p1.price),
              },
            ],
          };
        }
      }

      if (type === 'text') {
        const p0 = initialDrawing.points[0];
        const c0 = initialCoords[0] || { x: activeDrag.startLocalX, y: activeDrag.startLocalY };
        return {
          ...initialDrawing,
          points: [
            {
              time: safeTime(c0.x + deltaX, p0.time),
              price: safePrice(c0.y + deltaY, p0.price),
            },
          ],
        };
      }

      return initialDrawing;
    },
    []
  );

  const handleDrawingDragStart = useCallback(
    (
      e: React.PointerEvent | React.MouseEvent,
      drawing: DrawingItem,
      mode: 'move-whole' | 'move-anchor',
      anchorIndex?: number,
      isText?: boolean
    ) => {
      if (inlineTextEditor) return;
      if (isEraser) {
        e.stopPropagation();
        if (e.type === 'pointerdown') {
          onDeleteDrawing?.(drawing.id);
        }
        return;
      }
      if (!isCrosshair) return;
      if (e.button !== 0 && (e as any).button !== undefined && (e as any).button !== 0) return;
      e.stopPropagation();

      try {
        (e.currentTarget as Element)?.setPointerCapture?.((e as any).pointerId);
      } catch {}

      // Prevent double-triggering when browser fires both pointerdown and mousedown
      if (e.type === 'mousedown' && activeDragRef.current?.drawingId === drawing.id) {
        return;
      }

      const svgRect = svgRef.current?.getBoundingClientRect();
      const localX = svgRect ? e.clientX - svgRect.left : e.clientX;
      const localY = svgRect ? e.clientY - svgRect.top : e.clientY;

      const type = normalizeDrawingType(drawing.type);
      let initialCoords: Array<{ x: number; y: number }> = [];

      if (type === 'position') {
        const entryPt = drawing.points[0];
        const targetPt = drawing.points[1];
        const stopPt = drawing.points[2];
        const startX = timeToCoordinate(entryPt.time) ?? localX;
        const entryY = priceToCoordinate(entryPt.price) ?? localY;
        const endX = targetPt ? timeToCoordinate(targetPt.time) ?? startX + 140 : startX + 140;
        const entryPrice = drawing.properties?.entryPrice ?? entryPt.price;
        const targetPrice = drawing.properties?.targetPrice ?? (targetPt ? targetPt.price : entryPrice * 1.01);
        const stopPrice = drawing.properties?.stopPrice ?? (stopPt ? stopPt.price : entryPrice * 0.99);
        const targetY = priceToCoordinate(targetPrice) ?? entryY - 40;
        const stopY = priceToCoordinate(stopPrice) ?? entryY + 30;

        initialCoords = [
          { x: startX, y: entryY },
          { x: endX, y: targetY },
          { x: endX, y: stopY },
        ];
      } else {
        initialCoords = drawing.points.map((pt) => ({
          x: timeToCoordinate(pt.time) ?? localX,
          y: priceToCoordinate(pt.price) ?? localY,
        }));
      }

      clearJustFinishedDragTimer();
      justFinishedDragRef.current = false;

      activeDragRef.current = {
        drawingId: drawing.id,
        mode,
        anchorIndex,
        initialDrawing: typeof structuredClone === 'function' ? structuredClone(drawing) : JSON.parse(JSON.stringify(drawing)),
        initialCoords,
        startX: e.clientX,
        startY: e.clientY,
        startLocalX: localX,
        startLocalY: localY,
        moved: false,
        isText,
      };
    },
    [inlineTextEditor, isEraser, isCrosshair, onDeleteDrawing, timeToCoordinate, priceToCoordinate, clearJustFinishedDragTimer]
  );

  const handleDragMove = useCallback(
    (clientX: number, clientY: number) => {
      const activeDrag = activeDragRef.current;
      if (!activeDrag) return;

      const deltaX = clientX - activeDrag.startX;
      const deltaY = clientY - activeDrag.startY;

      if (!activeDrag.moved) {
        if (Math.hypot(deltaX, deltaY) >= 4) {
          activeDrag.moved = true;
        } else {
          return;
        }
      }

      const updated = computeDraggedDrawing(activeDrag, clientX, clientY);
      pendingDragUpdateRef.current = updated;

      if (rafIdRef.current === null) {
        if (typeof requestAnimationFrame === 'function') {
          rafIdRef.current = requestAnimationFrame(() => {
            rafIdRef.current = null;
            if (pendingDragUpdateRef.current) {
              setDragPreview(pendingDragUpdateRef.current);
            }
          });
        } else {
          setDragPreview(updated);
        }
      }
    },
    [computeDraggedDrawing]
  );

  const handleDragEnd = useCallback(() => {
    const activeDrag = activeDragRef.current;
    if (!activeDrag) return;

    if (rafIdRef.current !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
      }
      rafIdRef.current = null;
    }

    const didMove = activeDrag.moved;
    const finalDrawing = pendingDragUpdateRef.current;

    activeDragRef.current = null;
    pendingDragUpdateRef.current = null;
    setDragPreview(null);

    if (didMove) {
      justFinishedDragRef.current = true;
      clearJustFinishedDragTimer();
      justFinishedDragTimerRef.current = setTimeout(() => {
        justFinishedDragRef.current = false;
        justFinishedDragTimerRef.current = null;
      }, 120);

      if (finalDrawing) {
        onUpdateDrawingRef.current?.(finalDrawing);
      }
      onSelectDrawingRef.current?.(activeDrag.drawingId);
    } else {
      // Movement < 4px (a click / tap)
      onSelectDrawingRef.current?.(activeDrag.drawingId);
      if (activeDrag.isText && activeDrag.initialDrawing.points.length >= 1) {
        const pt0 = activeDrag.initialDrawing.points[0];
        const coord0 = activeDrag.initialCoords[0];
        const x = coord0?.x ?? activeDrag.startLocalX;
        const y = coord0?.y ?? activeDrag.startLocalY;
        const textVal = String(activeDrag.initialDrawing.properties?.text || '');
        if (textVal) {
          setInlineTextEditor({
            id: activeDrag.initialDrawing.id,
            x,
            y,
            time: pt0.time,
            price: pt0.price,
            text: textVal,
          });
        }
      }
    }
  }, [clearJustFinishedDragTimer]);

  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!activeDragRef.current) return;
      handleDragMove(e.clientX, e.clientY);
    };

    const handleWindowPointerUp = () => {
      if (!activeDragRef.current) return;
      handleDragEnd();
    };

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (!activeDragRef.current) return;
      handleDragMove(e.clientX, e.clientY);
    };

    const handleWindowMouseUp = () => {
      if (!activeDragRef.current) return;
      handleDragEnd();
    };

    const supportsPointer = typeof window !== 'undefined' && 'PointerEvent' in window;
    if (supportsPointer) {
      window.addEventListener('pointermove', handleWindowPointerMove);
      window.addEventListener('pointerup', handleWindowPointerUp);
      window.addEventListener('pointercancel', handleWindowPointerUp);
    } else {
      window.addEventListener('mousemove', handleWindowMouseMove);
      window.addEventListener('mouseup', handleWindowMouseUp);
    }

    return () => {
      if (supportsPointer) {
        window.removeEventListener('pointermove', handleWindowPointerMove);
        window.removeEventListener('pointerup', handleWindowPointerUp);
        window.removeEventListener('pointercancel', handleWindowPointerUp);
      } else {
        window.removeEventListener('mousemove', handleWindowMouseMove);
        window.removeEventListener('mouseup', handleWindowMouseUp);
      }
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [handleDragMove, handleDragEnd]);

  const handleDrawingClick = (id: string) => {
    if (justFinishedDragRef.current) return;
    if (isEraser) {
      onDeleteDrawing?.(id);
    } else if (isCrosshair) {
      onSelectDrawing?.(id);
    }
  };

  const inlineGroupInteractionClass = canInteractWithDrawings
    ? isCrosshair
      ? 'cursor-move pointer-events-auto'
      : 'cursor-pointer pointer-events-auto'
    : 'pointer-events-none cursor-crosshair';
  const inlineShapeCursorClass = canInteractWithDrawings
    ? isCrosshair
      ? 'cursor-move'
      : 'cursor-pointer'
    : undefined;
  const inlineAnchorClass = isCrosshair
    ? 'cursor-nwse-resize hover:scale-125 transition-transform'
    : canInteractWithDrawings
    ? 'cursor-pointer'
    : 'pointer-events-none';

  const tickSize = getSymbolTickSize(symbol);

  return (
    <div
      ref={containerRef}
      data-testid="drawing-overlay-container"
      className={`absolute inset-0 ${
        isCrosshair && !inlineTextEditor ? (middleRuler ? 'z-30' : 'z-10') : 'z-40'
      } ${inlineTextEditor ? 'touch-auto' : 'touch-none select-none'} ${
        isCrosshair && !inlineTextEditor ? 'pointer-events-none' : 'pointer-events-auto cursor-crosshair'
      } ${className}`}
      style={{
        touchAction: inlineTextEditor ? 'auto' : 'none',
        ...(isCrosshair && !inlineTextEditor ? {} : { zIndex: 40 }),
      }}
      onTouchStart={(e) => {
        if (inlineTextEditor) return;
        if (isInteractiveDrawingTool) {
          e.stopPropagation();
        }
      }}
    >
      {/* Inline Text Editor popup for new text notes or double-click edits */}
      {inlineTextEditor && (() => {
        const pos = getEditorPosition(inlineTextEditor.x, inlineTextEditor.y);
        return (
          <>
            {/* Click-outside backdrop */}
            <div
              data-testid="inline-text-editor-backdrop"
              className="absolute inset-0 z-40 bg-black/5 pointer-events-auto cursor-default"
              style={{ touchAction: 'auto' }}
              onClick={(e) => {
                e.stopPropagation();
                commitInlineText();
              }}
            />
            <div
              data-testid="inline-text-editor"
              className="absolute z-50 flex items-center bg-white dark:bg-[#1e222d] rounded-lg shadow-xl border-2 border-[#2962ff] px-3 py-2 gap-2 pointer-events-auto select-text"
              style={{
                left: `${pos.x}px`,
                top: `${pos.y}px`,
                width: `${pos.width}px`,
                maxWidth: 'calc(100% - 24px)',
                touchAction: 'auto',
                userSelect: 'text',
                WebkitUserSelect: 'text',
              }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onMouseUp={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
            >
              <input
                ref={inlineInputRef}
                data-testid="inline-text-input"
                type="text"
                value={inlineTextEditor.text}
                onChange={(e) =>
                  setInlineTextEditor((prev) =>
                    prev ? { ...prev, text: e.target.value } : null
                  )
                }
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || (e as any).isComposing || e.keyCode === 229) {
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitInlineText();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelInlineText();
                  }
                }}
                placeholder="输入标注文字..."
                className="text-sm text-[#131722] dark:text-[#d1d4dc] font-medium outline-none bg-transparent flex-1 min-w-0 placeholder:text-[#868993] select-text"
                style={{
                  touchAction: 'auto',
                  userSelect: 'text',
                  WebkitUserSelect: 'text',
                }}
                autoFocus
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                data-testid="inline-text-commit"
                onClick={commitInlineText}
                className="min-w-[28px] h-7 px-2 flex items-center justify-center rounded text-white bg-[#2962ff] hover:bg-[#1e53e5] text-xs font-bold transition-colors cursor-pointer select-none active:scale-95"
                title="确认 (Enter)"
                aria-label="确认"
              >
                ✓
              </button>
              <button
                type="button"
                data-testid="inline-text-cancel"
                onClick={cancelInlineText}
                className="min-w-[28px] h-7 px-2 flex items-center justify-center rounded text-[#787b86] hover:bg-[#f0f3fa] dark:hover:bg-[#2a2e39] text-xs font-bold transition-colors cursor-pointer select-none active:scale-95"
                title="取消 (Esc)"
                aria-label="取消"
              >
                ✕
              </button>
            </div>
          </>
        );
      })()}

      <svg
        ref={svgRef}
        data-testid="drawing-overlay-svg"
        className={`w-full h-full touch-none select-none ${inlineTextEditor ? 'pointer-events-none' : ''}`}
        style={{ touchAction: 'none' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onMouseDown={handlePointerDown}
        onMouseMove={handlePointerMove}
        onMouseUp={handlePointerUp}
        onTouchStart={handlePointerDown}
        onTouchMove={handlePointerMove}
        onTouchEnd={handlePointerUp}
        onTouchCancel={handlePointerCancel}
      >
        {/* Render committed drawings */}
        {drawings
          .filter((drawing) => {
            const explicitCreatedTime = (drawing as any).createdTime;
            if (bars && bars.length > 0 && explicitCreatedTime != null) {
              return explicitCreatedTime <= bars[bars.length - 1].time;
            }
            if (drawing.createdBarIndex !== undefined && drawing.createdBarIndex !== null) {
              return drawing.createdBarIndex <= (bars?.length || 1);
            }
            const fallbackPointTime = drawing.points?.[0]?.time;
            if (bars && bars.length > 0 && fallbackPointTime != null) {
              return fallbackPointTime <= bars[bars.length - 1].time;
            }
            return true;
          })
          .map((drawing) => {
          const effectiveDrawing = (dragPreview && dragPreview.id === drawing.id) ? dragPreview : drawing;
          const type = normalizeDrawingType(effectiveDrawing.type);
          const isSelected = selectedDrawingId === effectiveDrawing.id;

          if (type === 'trendline' && effectiveDrawing.points.length >= 2) {
            const x1 = timeToCoordinate(effectiveDrawing.points[0].time);
            const y1 = priceToCoordinate(effectiveDrawing.points[0].price);
            const x2 = timeToCoordinate(effectiveDrawing.points[1].time);
            const y2 = priceToCoordinate(effectiveDrawing.points[1].price);

            if (x1 === null || y1 === null || x2 === null || y2 === null || !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return null;

            return (
              <Trendline
                key={effectiveDrawing.id}
                id={effectiveDrawing.id}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                color={effectiveDrawing.properties?.color}
                lineWidth={effectiveDrawing.properties?.lineWidth}
                lineStyle={effectiveDrawing.properties?.lineStyle}
                selected={isSelected}
                interactive={canInteractWithDrawings}
                draggable={isCrosshair}
                onSelect={() => handleDrawingClick(effectiveDrawing.id)}
                onDragStart={(e, mode, anchorIndex) =>
                  handleDrawingDragStart(e, effectiveDrawing, mode, anchorIndex)
                }
              />
            );
          }

          if (type === 'ray' && effectiveDrawing.points.length >= 1) {
            const x = timeToCoordinate(effectiveDrawing.points[0].time);
            const y = priceToCoordinate(effectiveDrawing.points[0].price);

            if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;

            return (
              <HorizontalRay
                key={effectiveDrawing.id}
                id={effectiveDrawing.id}
                x={x}
                y={y}
                width={svgRef.current?.clientWidth || 2500}
                color={effectiveDrawing.properties?.color}
                lineWidth={effectiveDrawing.properties?.lineWidth}
                lineStyle={effectiveDrawing.properties?.lineStyle}
                selected={isSelected}
                interactive={canInteractWithDrawings}
                draggable={isCrosshair}
                onSelect={() => handleDrawingClick(effectiveDrawing.id)}
                onDragStart={(e, mode, anchorIndex) =>
                  handleDrawingDragStart(e, effectiveDrawing, mode, anchorIndex)
                }
              />
            );
          }

          if (type === 'rect' && effectiveDrawing.points.length >= 2) {
            const x1 = timeToCoordinate(effectiveDrawing.points[0].time);
            const y1 = priceToCoordinate(effectiveDrawing.points[0].price);
            const x2 = timeToCoordinate(effectiveDrawing.points[1].time);
            const y2 = priceToCoordinate(effectiveDrawing.points[1].price);

            if (x1 === null || y1 === null || x2 === null || y2 === null || !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return null;

            return (
              <RectangleBox
                key={effectiveDrawing.id}
                id={effectiveDrawing.id}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                strokeColor={effectiveDrawing.properties?.strokeColor}
                fillColor={effectiveDrawing.properties?.fillColor}
                lineWidth={effectiveDrawing.properties?.lineWidth}
                selected={isSelected}
                interactive={canInteractWithDrawings}
                draggable={isCrosshair}
                onSelect={() => handleDrawingClick(effectiveDrawing.id)}
                onDragStart={(e, mode, anchorIndex) =>
                  handleDrawingDragStart(e, effectiveDrawing, mode, anchorIndex)
                }
              />
            );
          }

          if (type === 'position' && effectiveDrawing.points.length >= 1) {
            const entryPt = effectiveDrawing.points[0];
            const targetPt = effectiveDrawing.points[1];
            const stopPt = effectiveDrawing.points[2];

            const startX = timeToCoordinate(entryPt.time);
            const entryY = priceToCoordinate(entryPt.price);

            if (startX === null || entryY === null || !Number.isFinite(startX) || !Number.isFinite(entryY)) return null;

            const rawEndX = targetPt
              ? timeToCoordinate(targetPt.time)
              : null;
            const endX =
              rawEndX !== null && Number.isFinite(rawEndX)
                ? Math.max(rawEndX, startX + 100)
                : startX + 140;

            const entryPrice = effectiveDrawing.properties?.entryPrice ?? entryPt.price;
            const targetPrice =
              effectiveDrawing.properties?.targetPrice ??
              (targetPt ? targetPt.price : entryPrice * 1.01);
            const stopPrice =
              effectiveDrawing.properties?.stopPrice ??
              (stopPt ? stopPt.price : entryPrice * 0.99);

            if (!Number.isFinite(entryPrice) || !Number.isFinite(targetPrice) || !Number.isFinite(stopPrice)) return null;

            const rawTargetY = priceToCoordinate(targetPrice);
            const rawStopY = priceToCoordinate(stopPrice);
            const targetY = rawTargetY !== null && Number.isFinite(rawTargetY) ? rawTargetY : entryY - 40;
            const stopY = rawStopY !== null && Number.isFinite(rawStopY) ? rawStopY : entryY + 30;
            if (!Number.isFinite(targetY) || !Number.isFinite(stopY)) return null;

            return (
              <PositionTool
                key={effectiveDrawing.id}
                id={effectiveDrawing.id}
                startX={startX}
                endX={endX}
                entryY={entryY}
                targetY={targetY}
                stopY={stopY}
                entryPrice={entryPrice}
                targetPrice={targetPrice}
                stopPrice={stopPrice}
                direction={effectiveDrawing.properties?.direction}
                selected={isSelected}
                interactive={canInteractWithDrawings}
                draggable={isCrosshair}
                onSelect={() => handleDrawingClick(effectiveDrawing.id)}
                onDragStart={(e, mode, anchorIndex) =>
                  handleDrawingDragStart(e, effectiveDrawing, mode, anchorIndex)
                }
              />
            );
          }

          if (type === 'fibonacci' && effectiveDrawing.points.length >= 2) {
            const x1 = timeToCoordinate(effectiveDrawing.points[0].time);
            const y1 = priceToCoordinate(effectiveDrawing.points[0].price);
            const x2 = timeToCoordinate(effectiveDrawing.points[1].time);
            const y2 = priceToCoordinate(effectiveDrawing.points[1].price);

            if (x1 === null || y1 === null || x2 === null || y2 === null || !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return null;

            const levels = [0, 1, 2];
            const p1 = effectiveDrawing.points[0].price;
            const p2 = effectiveDrawing.points[1].price;
            const leftX = Math.min(x1, x2);
            const rightX = Math.max(x1, x2, leftX + 300);

            return (
              <g
                key={effectiveDrawing.id}
                data-testid={`drawing-fibonacci-${effectiveDrawing.id}`}
                onClick={
                  canInteractWithDrawings
                    ? (e) => {
                        e.stopPropagation();
                        handleDrawingClick(effectiveDrawing.id);
                      }
                    : undefined
                }
                onPointerDown={
                  canInteractWithDrawings
                    ? (e) => handleDrawingDragStart(e, effectiveDrawing, 'move-whole')
                    : undefined
                }
                onMouseDown={
                  canInteractWithDrawings
                    ? (e) => handleDrawingDragStart(e as any, effectiveDrawing, 'move-whole')
                    : undefined
                }
                className={inlineGroupInteractionClass}
              >
                {levels.map((lvl) => {
                  const price = p1 + (p2 - p1) * lvl;
                  const rawY = priceToCoordinate(price);
                  const y = rawY !== null && Number.isFinite(rawY) ? rawY : (y1 + (y2 - y1) * lvl);
                  if (!Number.isFinite(y)) return null;
                  return (
                    <g key={lvl}>
                      <line
                        x1={leftX}
                        y1={y}
                        x2={rightX}
                        y2={y}
                        stroke="transparent"
                        strokeWidth={16}
                        className={inlineShapeCursorClass}
                      />
                      <line
                        x1={leftX}
                        y1={y}
                        x2={rightX}
                        y2={y}
                        stroke="#2962ff"
                        strokeWidth={isSelected ? 2 : 1.5}
                        data-testid={`drawing-fibonacci-line-${lvl}`}
                        className={inlineShapeCursorClass}
                      />
                    </g>
                  );
                })}
                {/* Anchor handles when selected */}
                {isSelected && (
                  <>
                    <g
                      className={inlineAnchorClass}
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                      data-testid={`drawing-fibonacci-anchor-${effectiveDrawing.id}-0`}
                      onPointerDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e, effectiveDrawing, 'move-anchor', 0);
                            }
                          : undefined
                      }
                      onMouseDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e as any, effectiveDrawing, 'move-anchor', 0);
                            }
                          : undefined
                      }
                    >
                      <circle cx={x1} cy={y1} r={12} fill="transparent" />
                      <circle cx={x1} cy={y1} r={5} fill="#ffffff" stroke="#2962ff" strokeWidth={2} />
                    </g>
                    <g
                      className={inlineAnchorClass}
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                      data-testid={`drawing-fibonacci-anchor-${effectiveDrawing.id}-1`}
                      onPointerDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e, effectiveDrawing, 'move-anchor', 1);
                            }
                          : undefined
                      }
                      onMouseDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e as any, effectiveDrawing, 'move-anchor', 1);
                            }
                          : undefined
                      }
                    >
                      <circle cx={x2} cy={y2} r={12} fill="transparent" />
                      <circle cx={x2} cy={y2} r={5} fill="#ffffff" stroke="#2962ff" strokeWidth={2} />
                    </g>
                  </>
                )}
              </g>
            );
          }

          if (type === 'text' && effectiveDrawing.points.length >= 1) {
            const x = timeToCoordinate(effectiveDrawing.points[0].time);
            const y = priceToCoordinate(effectiveDrawing.points[0].price);
            if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;

            const textVal = String(effectiveDrawing.properties?.text || '');
            if (!textVal) return null;

            const openEditor = () => {
              setInlineTextEditor({
                id: effectiveDrawing.id,
                x,
                y,
                time: effectiveDrawing.points[0].time,
                price: effectiveDrawing.points[0].price,
                text: textVal,
              });
            };

            const textWidth = Array.from(textVal).reduce((acc, char) => {
              return acc + (char.charCodeAt(0) > 255 ? 12 : 7.5);
            }, 0);
            const hitWidth = Math.max(36, Math.ceil(textWidth + 8));
            const hitHeight = 22;

            const customColor = effectiveDrawing.properties?.color;
            const defaultTextColor = theme === 'dark' ? '#d1d4dc' : '#131722';
            const textColor = isSelected ? '#2962ff' : (customColor && !(theme === 'dark' && customColor === '#131722') ? customColor : defaultTextColor);
            const canClickText = canInteractWithDrawings || activeTool === 'text';

            return (
              <g
                key={effectiveDrawing.id}
                data-testid={`drawing-text-${effectiveDrawing.id}`}
                onClick={
                  canClickText
                    ? (e) => {
                        e.stopPropagation();
                        if (isEraser) {
                          onDeleteDrawing?.(effectiveDrawing.id);
                        } else {
                          if (justFinishedDragRef.current) return;
                          onSelectDrawing?.(effectiveDrawing.id);
                          openEditor();
                        }
                      }
                    : undefined
                }
                onDoubleClick={
                  canClickText
                    ? (e) => {
                        e.stopPropagation();
                        if (!isEraser) {
                          onSelectDrawing?.(effectiveDrawing.id);
                          openEditor();
                        }
                      }
                    : undefined
                }
                onPointerDown={
                  canInteractWithDrawings
                    ? (e) => {
                        e.stopPropagation();
                        if (isEraser) return;
                        handleDrawingDragStart(e, effectiveDrawing, 'move-whole', undefined, true);
                      }
                    : undefined
                }
                onMouseDown={
                  canInteractWithDrawings
                    ? (e) => {
                        e.stopPropagation();
                        if (isEraser) return;
                        handleDrawingDragStart(e as any, effectiveDrawing, 'move-whole', undefined, true);
                      }
                    : undefined
                }
                className={`select-none ${inlineGroupInteractionClass}`}
              >
                {/* Transparent hit target bounding box for smooth dragging/clicking without visible card */}
                <rect
                  x={x - 4}
                  y={y - 16}
                  width={hitWidth}
                  height={hitHeight}
                  fill="transparent"
                  pointerEvents={canInteractWithDrawings ? 'all' : 'none'}
                  className={inlineShapeCursorClass}
                  data-testid={`drawing-text-card-${effectiveDrawing.id}`}
                />
                {/* Pure text element: clean without anchor dot, leader line, or border box */}
                <text
                  x={x}
                  y={y}
                  fill={textColor}
                  fontSize={12}
                  fontWeight={isSelected ? '600' : '500'}
                  textDecoration={isSelected ? 'underline' : 'none'}
                  style={{
                    filter: isSelected ? 'drop-shadow(0 0 2px rgba(41, 98, 255, 0.4))' : undefined,
                  }}
                  className={inlineShapeCursorClass ? `${inlineShapeCursorClass} select-none` : 'select-none'}
                >
                  {textVal}
                </text>
              </g>
            );
          }

          if (type === 'measure' && effectiveDrawing.points.length >= 2) {
            const x1 = timeToCoordinate(effectiveDrawing.points[0].time);
            const y1 = priceToCoordinate(effectiveDrawing.points[0].price);
            const x2 = timeToCoordinate(effectiveDrawing.points[1].time);
            const y2 = priceToCoordinate(effectiveDrawing.points[1].price);

            if (x1 === null || y1 === null || x2 === null || y2 === null || !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return null;

            const p1 = effectiveDrawing.points[0].price;
            const p2 = effectiveDrawing.points[1].price;
            const diffPrice = p2 - p1;
            const diffPct = p1 !== 0 ? (diffPrice / p1) * 100 : 0;
            const ticks = Math.round(diffPrice / tickSize);

            return (
              <g
                key={effectiveDrawing.id}
                data-testid={`drawing-measure-${effectiveDrawing.id}`}
                onClick={
                  canInteractWithDrawings
                    ? (e) => {
                        e.stopPropagation();
                        handleDrawingClick(effectiveDrawing.id);
                      }
                    : undefined
                }
                onPointerDown={
                  canInteractWithDrawings
                    ? (e) => handleDrawingDragStart(e, effectiveDrawing, 'move-whole')
                    : undefined
                }
                onMouseDown={
                  canInteractWithDrawings
                    ? (e) => handleDrawingDragStart(e as any, effectiveDrawing, 'move-whole')
                    : undefined
                }
                className={inlineGroupInteractionClass}
              >
                <rect
                  x={Math.min(x1, x2)}
                  y={Math.min(y1, y2)}
                  width={Math.abs(x2 - x1)}
                  height={Math.abs(y2 - y1)}
                  fill="rgba(41, 98, 255, 0.15)"
                  stroke="#2962ff"
                  strokeWidth={isSelected ? 2 : 1}
                  strokeDasharray="3,3"
                  className={inlineShapeCursorClass}
                />
                <rect
                  x={Math.max(x1, x2) + 8}
                  y={y2 - 15}
                  width={140}
                  height={38}
                  rx={4}
                  fill="#131722"
                  fillOpacity={0.9}
                  className={inlineShapeCursorClass}
                />
                <text
                  x={Math.max(x1, x2) + 14}
                  y={y2}
                  fill="#ffffff"
                  fontSize={10}
                  fontWeight="bold"
                  className={inlineShapeCursorClass}
                >
                  Δ {diffPrice.toFixed(2)} ({diffPct.toFixed(2)}%)
                </text>
                <text
                  x={Math.max(x1, x2) + 14}
                  y={y2 + 14}
                  fill="#787b86"
                  fontSize={9}
                  className={inlineShapeCursorClass}
                >
                  {ticks} Ticks
                </text>
                {/* Anchor handles when selected */}
                {isSelected && (
                  <>
                    <g
                      className={inlineAnchorClass}
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                      data-testid={`drawing-measure-anchor-${effectiveDrawing.id}-0`}
                      onPointerDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e, effectiveDrawing, 'move-anchor', 0);
                            }
                          : undefined
                      }
                      onMouseDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e as any, effectiveDrawing, 'move-anchor', 0);
                            }
                          : undefined
                      }
                    >
                      <circle cx={x1} cy={y1} r={12} fill="transparent" />
                      <circle cx={x1} cy={y1} r={5} fill="#ffffff" stroke="#2962ff" strokeWidth={2} />
                    </g>
                    <g
                      className={inlineAnchorClass}
                      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                      data-testid={`drawing-measure-anchor-${effectiveDrawing.id}-1`}
                      onPointerDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e, effectiveDrawing, 'move-anchor', 1);
                            }
                          : undefined
                      }
                      onMouseDown={
                        canInteractWithDrawings
                          ? (e) => {
                              e.stopPropagation();
                              handleDrawingDragStart(e as any, effectiveDrawing, 'move-anchor', 1);
                            }
                          : undefined
                      }
                    >
                      <circle cx={x2} cy={y2} r={12} fill="transparent" />
                      <circle cx={x2} cy={y2} r={5} fill="#ffffff" stroke="#2962ff" strokeWidth={2} />
                    </g>
                  </>
                )}
              </g>
            );
          }

          return null;
        })}

        {/* Live drafting preview during creation */}
        {isDrawing && draft && (
          <g className="drawing-draft opacity-80 pointer-events-none">
            {activeTool === 'trendline' && (
              <line
                x1={draft.start.x}
                y1={draft.start.y}
                x2={draft.current.x}
                y2={draft.current.y}
                stroke="#2962ff"
                strokeWidth={2}
                strokeDasharray="4,4"
              />
            )}
            {(activeTool === 'horizontal-ray' || activeTool === 'ray') && (
              <line
                x1={draft.start.x}
                y1={draft.start.y}
                x2={Math.max(svgRef.current?.clientWidth || 2500, draft.start.x + 1000)}
                y2={draft.start.y}
                stroke="#2962ff"
                strokeWidth={2}
                strokeDasharray="4,4"
              />
            )}
            {(activeTool === 'rect' || activeTool === 'rectangle') && (
              <rect
                x={Math.min(draft.start.x, draft.current.x)}
                y={Math.min(draft.start.y, draft.current.y)}
                width={Math.abs(draft.current.x - draft.start.x)}
                height={Math.abs(draft.current.y - draft.start.y)}
                stroke="#2962ff"
                fill="rgba(41, 98, 255, 0.2)"
                strokeWidth={1.5}
                strokeDasharray="4,4"
              />
            )}
            {(activeTool === 'position' || activeTool === 'risk-reward') && (
              <rect
                x={Math.min(draft.start.x, draft.current.x)}
                y={Math.min(draft.start.y, draft.current.y)}
                width={Math.max(Math.abs(draft.current.x - draft.start.x), 100)}
                height={Math.abs(draft.current.y - draft.start.y)}
                stroke="#2962ff"
                fill="rgba(41, 98, 255, 0.12)"
                strokeWidth={1}
                strokeDasharray="3,3"
              />
            )}
            {activeTool === 'measure' && (
              <rect
                x={Math.min(draft.start.x, draft.current.x)}
                y={Math.min(draft.start.y, draft.current.y)}
                width={Math.abs(draft.current.x - draft.start.x)}
                height={Math.abs(draft.current.y - draft.start.y)}
                stroke="#2962ff"
                fill="rgba(41, 98, 255, 0.18)"
                strokeWidth={1.5}
                strokeDasharray="4,4"
              />
            )}
            {activeTool === 'fibonacci' && (
              <>
                {[0, 1, 2].map((lvl) => {
                  const y = draft.start.y + (draft.current.y - draft.start.y) * lvl;
                  const leftX = Math.min(draft.start.x, draft.current.x);
                  const rightX = Math.max(draft.start.x, draft.current.x, leftX + 200);
                  return (
                    <line
                      key={lvl}
                      x1={leftX}
                      y1={y}
                      x2={rightX}
                      y2={y}
                      stroke="#2962ff"
                      strokeWidth={1.5}
                    />
                  );
                })}
              </>
            )}
          </g>
        )}

        {/* Interactive Range Export Crosshair & Highlight Preview */}
        {activeTool === 'range-export' && rangeExportHover && (() => {
          const hoverX = timeToCoordinate(rangeExportHover.time) ?? rangeExportHover.x;
          const hoverY = rangeExportHover.y ?? 200;
          const currentStart = rangeExportStart;

          const containerWidth =
            svgRef.current?.getBoundingClientRect().width || svgRef.current?.clientWidth || 800;
          const hoverPrice = coordinateToPrice ? coordinateToPrice(hoverY) : null;
          const displayPrice =
            hoverPrice !== null && Number.isFinite(hoverPrice)
              ? hoverPrice
              : rangeExportHover.price;
          const priceDecimals = getSymbolDecimals(symbol);
          const priceStr = displayPrice.toFixed(priceDecimals);
          const badgeWidth = Math.max(60, priceStr.length * 7.5 + 16);
          const priceBadgeX = Math.max(badgeWidth / 2 + 10, containerWidth - badgeWidth / 2 - 4);

          if (!currentStart) {
            // State 1: Hovering before first click -> show active crosshair + Bar Number badge
            return (
              <g className="range-export-crosshair" pointerEvents="none">
                {/* Vertical dashed line */}
                <line
                  x1={hoverX}
                  y1={0}
                  x2={hoverX}
                  y2="100%"
                  stroke="#2962ff"
                  strokeWidth={1.5}
                  strokeDasharray="3,3"
                />
                {/* Horizontal dashed line */}
                <line
                  x1={0}
                  y1={hoverY}
                  x2="100%"
                  y2={hoverY}
                  stroke="#2962ff"
                  strokeWidth={1}
                  strokeDasharray="3,3"
                  opacity={0.6}
                />
                {/* Price badge on horizontal crosshair */}
                <g transform={`translate(${priceBadgeX}, ${hoverY})`}>
                  <rect
                    x={-badgeWidth / 2}
                    y={-11}
                    width={badgeWidth}
                    height={22}
                    rx={3}
                    fill="#2962ff"
                    stroke="#ffffff"
                    strokeWidth={1}
                    filter="drop-shadow(0px 2px 4px rgba(0,0,0,0.4))"
                  />
                  <text
                    x={0}
                    y={4}
                    fill="#ffffff"
                    fontSize={11}
                    fontWeight="bold"
                    textAnchor="middle"
                    letterSpacing="0.2px"
                  >
                    {priceStr}
                  </text>
                </g>
                {/* Snapped Bar index badge */}
                <g transform={`translate(${hoverX}, ${Math.max(24, Math.min(hoverY - 18, 520))})`}>
                  <rect
                    x={-42}
                    y={-12}
                    width={84}
                    height={24}
                    rx={4}
                    fill="#1e222d"
                    stroke="#2962ff"
                    strokeWidth={1.5}
                    filter="drop-shadow(0px 2px 4px rgba(0,0,0,0.5))"
                  />
                  <text
                    x={0}
                    y={4}
                    fill="#2962ff"
                    fontSize={11}
                    fontWeight="bold"
                    textAnchor="middle"
                  >
                    {`Bar ${rangeExportHover.barIndex + 1}`}
                  </text>
                </g>
              </g>
            );
          }

          // State 2: First point selected, hovering to second point
          const startX = timeToCoordinate(currentStart.time) ?? currentStart.x;
          const leftX = Math.min(startX, hoverX);
          const width = Math.max(2, Math.abs(hoverX - startX));
          const minIdx = Math.min(currentStart.barIndex, rangeExportHover.barIndex);
          const maxIdx = Math.max(currentStart.barIndex, rangeExportHover.barIndex);
          const count = maxIdx - minIdx + 1;
          const tagX = leftX + width / 2;
          const tagY = 55;

          return (
            <g className="range-export-highlight" pointerEvents="none">
              <rect
                x={leftX}
                y={0}
                width={width}
                height="100%"
                fill="rgba(41, 98, 255, 0.16)"
                stroke="#2962ff"
                strokeWidth={1.5}
                strokeDasharray="4,4"
              />
              {/* Start anchor line */}
              <line x1={startX} y1={0} x2={startX} y2="100%" stroke="#2962ff" strokeWidth={2} />
              {/* Current hover crosshair lines */}
              <line x1={hoverX} y1={0} x2={hoverX} y2="100%" stroke="#2962ff" strokeWidth={1.5} strokeDasharray="3,3" />
              <line x1={0} y1={hoverY} x2="100%" y2={hoverY} stroke="#2962ff" strokeWidth={1} strokeDasharray="3,3" opacity={0.6} />

              {/* Price badge on horizontal crosshair */}
              <g transform={`translate(${priceBadgeX}, ${hoverY})`}>
                <rect
                  x={-badgeWidth / 2}
                  y={-11}
                  width={badgeWidth}
                  height={22}
                  rx={3}
                  fill="#2962ff"
                  stroke="#ffffff"
                  strokeWidth={1}
                  filter="drop-shadow(0px 2px 4px rgba(0,0,0,0.4))"
                />
                <text
                  x={0}
                  y={4}
                  fill="#ffffff"
                  fontSize={11}
                  fontWeight="bold"
                  textAnchor="middle"
                  letterSpacing="0.2px"
                >
                  {priceStr}
                </text>
              </g>

              {/* Start Bar badge */}
              <g transform={`translate(${startX}, 20)`}>
                <rect x={-36} y={-10} width={72} height={20} rx={3} fill="#2962ff" />
                <text x={0} y={4} fill="#ffffff" fontSize={10} fontWeight="bold" textAnchor="middle">
                  {`Bar ${currentStart.barIndex + 1}`}
                </text>
              </g>

              {/* Hover Bar badge */}
              <g transform={`translate(${hoverX}, ${Math.max(24, Math.min(hoverY - 18, 520))})`}>
                <rect x={-36} y={-10} width={72} height={20} rx={3} fill="#1e222d" stroke="#2962ff" strokeWidth={1} />
                <text x={0} y={4} fill="#2962ff" fontSize={10} fontWeight="bold" textAnchor="middle">
                  {`Bar ${rangeExportHover.barIndex + 1}`}
                </text>
              </g>

              {/* Selection summary tag */}
              <g transform={`translate(${tagX}, ${tagY})`}>
                <rect
                  x={-75}
                  y={-14}
                  width={150}
                  height={28}
                  rx={14}
                  fill="#2962ff"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  filter="drop-shadow(0px 2px 4px rgba(0,0,0,0.3))"
                />
                <text
                  x={0}
                  y={4}
                  fill="#ffffff"
                  fontSize={11}
                  fontWeight="bold"
                  textAnchor="middle"
                >
                  {`Bar ${minIdx + 1} ~ ${maxIdx + 1} (${count} bars)`}
                </text>
              </g>
            </g>
          );
        })()}

        {/* MT5-style Middle-Mouse Temporary Dashed Measurement Ruler */}
        {middleRuler && (() => {
          const { start, current } = middleRuler;
          const decimals = getSymbolDecimals(symbol);
          const hasPrice =
            start.price !== null &&
            current.price !== null &&
            Number.isFinite(start.price) &&
            Number.isFinite(current.price);

          let priceSegment = '';
          if (hasPrice) {
            const priceDiff = (current.price as number) - (start.price as number);
            const pctDiff =
              (start.price as number) !== 0
                ? (priceDiff / Math.abs(start.price as number)) * 100
                : 0;

            const absPriceStr = Math.abs(priceDiff).toFixed(decimals);
            const priceSign = Number(absPriceStr) === 0 ? '' : priceDiff > 0 ? '+' : '-';
            const priceText = `${priceSign}${absPriceStr}`;

            const absPctStr = Math.abs(pctDiff).toFixed(2);
            const pctSign = Number(absPctStr) === 0 ? '' : pctDiff > 0 ? '+' : '-';
            const pctText = `${pctSign}${absPctStr}%`;
            priceSegment = `${priceText} (${pctText})`;
          }

          const barCount =
            start.barIndex !== null && current.barIndex !== null
              ? Math.abs(current.barIndex - start.barIndex)
              : null;
          const labelText =
            barCount !== null && priceSegment
              ? `${barCount} 根 | ${priceSegment}`
              : barCount !== null
              ? `${barCount} 根`
              : priceSegment || '测距';

          const isDark = theme === 'dark';
          const lineColor = isDark ? '#60a5fa' : '#2962ff';
          const dotStroke = isDark ? '#0f172a' : '#ffffff';
          const pillBg = isDark ? 'rgba(30, 34, 45, 0.94)' : 'rgba(19, 23, 34, 0.92)';
          const pillBorder = isDark ? '#60a5fa' : '#2962ff';

          const svgWidth = svgRef.current?.clientWidth || 800;
          const svgHeight = svgRef.current?.clientHeight || 600;
          const pillWidth = Math.max(132, Math.round(labelText.length * 7.2 + 20));
          const pillHeight = 24;

          let pillX = current.x + 14;
          if (pillX + pillWidth > svgWidth - 8) {
            pillX = Math.max(8, current.x - pillWidth - 14);
          }
          let pillY = current.y - 32;
          if (pillY < 8) {
            pillY = Math.min(Math.max(8, svgHeight - pillHeight - 8), current.y + 14);
          }

          return (
            <g data-testid="middle-mouse-ruler" pointerEvents="none">
              <line
                data-testid="middle-mouse-ruler-line"
                x1={start.x}
                y1={start.y}
                x2={current.x}
                y2={current.y}
                stroke={lineColor}
                strokeWidth={1.5}
                strokeDasharray="5 4"
              />
              <circle
                cx={start.x}
                cy={start.y}
                r={3.5}
                fill={lineColor}
                stroke={dotStroke}
                strokeWidth={1}
              />
              <circle
                cx={current.x}
                cy={current.y}
                r={3.5}
                fill={lineColor}
                stroke={dotStroke}
                strokeWidth={1}
              />
              <g data-testid="middle-mouse-ruler-readout" transform={`translate(${pillX}, ${pillY})`}>
                <rect
                  x={0}
                  y={0}
                  width={pillWidth}
                  height={pillHeight}
                  rx={4}
                  fill={pillBg}
                  stroke={pillBorder}
                  strokeWidth={1}
                />
                <text
                  x={pillWidth / 2}
                  y={16}
                  fill="#ffffff"
                  fontSize={11}
                  fontWeight={600}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
                  textAnchor="middle"
                >
                  {labelText}
                </text>
              </g>
            </g>
          );
        })()}
      </svg>
    </div>
  );
};
