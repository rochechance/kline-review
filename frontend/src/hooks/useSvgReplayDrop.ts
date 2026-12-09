import React, { useCallback } from 'react';
import type { BarData } from '../services/api';
import { parseSvgReplayData } from '../utils/svgReplayImporter';
import { replayStore } from '../stores/replayStore';
import { drawingStore } from '../stores/useDrawingStore';
import { tradingStore } from '../stores/tradingStore';

export interface UseSvgReplayDropOptions {
  setBars: (bars: BarData[]) => void;
  setChartBars: (bars: BarData[]) => void;
  setSymbol: (symbol: string) => void;
  setResolution: (resolution: string) => void;
  symbolRef: React.MutableRefObject<string>;
  resolutionRef: React.MutableRefObject<string>;
  isFreshLoadRef: React.MutableRefObject<boolean>;
  skipNextAutoLoadRef: React.MutableRefObject<boolean>;
  showToast?: (message: string, durationMs: number) => void;
}

export interface UseSvgReplayDropResult {
  handleImportSvgReplay: (svgContent: string) => boolean;
  handleDragOver: (e: React.DragEvent) => void;
  handleDrop: (e: React.DragEvent) => Promise<void>;
}

/**
 * Encapsulates drag & drop event handlers and SVG file parsing/loading for replay sessions.
 */
export function useSvgReplayDrop(options: UseSvgReplayDropOptions): UseSvgReplayDropResult {
  const {
    setBars,
    setChartBars,
    setSymbol,
    setResolution,
    symbolRef,
    resolutionRef,
    isFreshLoadRef,
    skipNextAutoLoadRef,
    showToast,
  } = options;

  const handleImportSvgReplay = useCallback(
    (svgContent: string): boolean => {
      const parsed = parseSvgReplayData(svgContent);
      if (!parsed || parsed.bars.length === 0) {
        showToast?.('SVG 文件中未找到有效的复盘数据', 3000);
        return false;
      }

      const initialCut =
        parsed.replayWindow && parsed.replayWindow.beforeCount > 0
          ? Math.min(parsed.bars.length, parsed.replayWindow.displayStartIndex + 1)
          : 1;

      isFreshLoadRef.current = true;
      setBars(parsed.bars);
      setChartBars(parsed.bars.slice(0, initialCut));
      replayStore.initialize(parsed.bars, initialCut);

      if (
        (parsed.symbol && parsed.symbol !== symbolRef.current) ||
        (parsed.timeframe && parsed.timeframe !== resolutionRef.current)
      ) {
        skipNextAutoLoadRef.current = true;
      }
      if (parsed.symbol) {
        setSymbol(parsed.symbol);
      }
      if (parsed.timeframe) {
        setResolution(parsed.timeframe);
      }

      drawingStore.setDrawings(parsed.drawings || [], false);

      if (parsed.trade) {
        tradingStore.importTrade(parsed.trade);
      }

      showToast?.(
        `已载入复盘数据：${parsed.symbol} ${parsed.bars.length} 根 K 线，包含 ${parsed.drawings.length} 个标注！按空格或点击“下一根”开始回放。`,
        5000
      );
      return true;
    },
    [
      setBars,
      setChartBars,
      setSymbol,
      setResolution,
      symbolRef,
      resolutionRef,
      isFreshLoadRef,
      skipNextAutoLoadRef,
      showToast,
    ]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        if (file.name.toLowerCase().endsWith('.svg') || file.type.toLowerCase().includes('svg')) {
          try {
            const text = await file.text();
            handleImportSvgReplay(text);
          } catch (err) {
            console.warn('[useSvgReplayDrop] Failed to read dropped SVG file:', err);
          }
        }
      }
    },
    [handleImportSvgReplay]
  );

  return {
    handleImportSvgReplay,
    handleDragOver,
    handleDrop,
  };
}
