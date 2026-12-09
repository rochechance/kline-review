import React from 'react';
import {
  Crosshair,
  TrendingUp,
  Minus,
  AlignJustify,
  Trash2,
  Undo2,
  ClipboardList,
  Moon,
  Sun,
  Dices,
  ClipboardCopy,
  LineChart,
  CandlestickChart,
  FastForward,
  Shuffle,
  SkipForward,
  Layers,
  Infinity as InfinityIcon,
  SplitSquareHorizontal,
} from 'lucide-react';
import { VoiceMemoPlugin } from '../../plugins/voice-memo';
import { useIsPhone } from '../../hooks/useIsPhone';
import type { DrawingItem } from '../../utils/vectorSerializer';
import type { SymbolGapFilter } from '../../utils/symbolUtils';

export interface LeftToolbarProps {
  activeTool?: string;
  onSelectTool?: (tool: string) => void;
  onClearDrawings?: () => void;
  onDeleteSelected?: () => void;
  onSmartDelete?: () => void;
  selectedId?: string | null;
  selectedDrawingId?: string | null;
  canUndo?: boolean;
  onUndo?: () => void;
  isTradingDrawerOpen?: boolean;
  onToggleTradingDrawer?: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onAddDrawing?: (drawing: DrawingItem) => void;
  visibleBars?: Array<{ time: number; open?: number; high?: number; low?: number; close?: number }>;
  currentPrice?: number;
  onRandomKLine?: () => void;
  onSkipSlice?: () => void;
  chartType?: 'candlestick' | 'line';
  onToggleChartType?: () => void;
  autoJumpToExit?: boolean;
  onToggleAutoJumpToExit?: () => void;
  autoRandomAfterTrade?: boolean;
  onToggleAutoRandomAfterTrade?: () => void;
  symbolGapFilter?: SymbolGapFilter;
  onToggleSymbolGapFilter?: () => void;
}

interface ToolItem {
  id: string;
  name: string;
  icon: React.ComponentType<{ className?: string }>;
  testId: string;
  shortcut?: string;
}

const PRIMARY_TOOLS: ToolItem[] = [
  { id: 'crosshair', name: 'Crosshair', icon: Crosshair, testId: 'left-tool-crosshair' },
  { id: 'trendline', name: 'Trendline', icon: TrendingUp, testId: 'left-tool-trendline', shortcut: 'Q' },
  { id: 'horizontal-ray', name: 'Horizontal Ray', icon: Minus, testId: 'left-tool-horizontal-ray', shortcut: 'W' },
  { id: 'fibonacci', name: 'Fib Retracement', icon: AlignJustify, testId: 'left-tool-fibonacci', shortcut: 'E' },
  {
    id: 'range-export',
    name: '区间数据导出 (两点框选)',
    icon: ClipboardCopy,
    testId: 'left-tool-range-export',
    shortcut: 'Alt+R',
  },
];

export const LeftToolbar: React.FC<LeftToolbarProps> = ({
  activeTool = 'crosshair',
  onSelectTool,
  onClearDrawings,
  onDeleteSelected,
  onSmartDelete,
  selectedId,
  selectedDrawingId,
  canUndo = false,
  onUndo,
  isTradingDrawerOpen = false,
  onToggleTradingDrawer,
  theme = 'light',
  onToggleTheme,
  onAddDrawing,
  visibleBars = [],
  currentPrice = 0,
  onRandomKLine,
  onSkipSlice,
  chartType = 'candlestick',
  onToggleChartType,
  autoJumpToExit = false,
  onToggleAutoJumpToExit,
  autoRandomAfterTrade = false,
  onToggleAutoRandomAfterTrade,
  symbolGapFilter = 'all',
  onToggleSymbolGapFilter,
}) => {
  const isDark = theme === 'dark';
  const isPhone = useIsPhone();
  const currentSelectedId = selectedId ?? selectedDrawingId ?? null;
  const hasSelectedDrawing = Boolean(currentSelectedId);

  const handleTrashClick = () => {
    if (onSmartDelete) {
      onSmartDelete();
    } else if (hasSelectedDrawing) {
      if (onDeleteSelected) {
        onDeleteSelected();
      } else if (onClearDrawings) {
        onClearDrawings();
      }
    } else {
      onClearDrawings?.();
    }
  };

  return (
    <aside
      data-testid="left-toolbar"
      data-compact-phone={isPhone ? 'true' : 'false'}
      className={`w-[45px] h-full ${
        isDark ? 'bg-[#000000] border-r border-[#2a2e39] text-[#787b86]' : 'bg-white border-r border-[#e0e3eb] text-[#50535e]'
      } flex flex-col items-center py-2 ${isPhone ? 'space-y-1.5' : 'space-y-0.5'} select-none flex-shrink-0 transition-colors duration-200`}
    >
      {!isPhone && (
        <>
          {PRIMARY_TOOLS.map((tool) => {
            const Icon = tool.icon;
            const isActive = activeTool === tool.id;
            const accessibleLabel = `${tool.name}${tool.shortcut ? ` (${tool.shortcut})` : ''}`;
            return (
              <button
                key={tool.id}
                type="button"
                data-testid={tool.testId}
                aria-label={accessibleLabel}
                onClick={() => onSelectTool?.(tool.id)}
                className={`w-8 h-8 rounded flex items-center justify-center transition-colors group relative ${
                  isActive
                    ? isDark
                      ? 'bg-[#2a2e39] text-[#2962ff]'
                      : 'bg-[#eef3fd] text-[#2962ff]'
                    : isDark
                    ? 'hover:text-[#d1d4dc] hover:bg-[#1e222d]'
                    : 'hover:text-[#131722] hover:bg-[#f0f3fa]'
                }`}
                title={accessibleLabel}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}

          <div className={`w-5 h-[1px] ${isDark ? 'bg-[#2a2e39]' : 'bg-[#e0e3eb]'} my-1`} />
        </>
      )}

      {/* Trading Records / Paper Trading Drawer button (Moved to left sidebar) */}
      <button
        type="button"
        data-testid="left-tool-trading-records"
        onClick={onToggleTradingDrawer}
        className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
          isTradingDrawerOpen
            ? isDark
              ? 'bg-[#2a2e39] text-[#2962ff]'
              : 'bg-[#eef3fd] text-[#2962ff]'
            : isDark
            ? 'hover:text-[#d1d4dc] hover:bg-[#1e222d]'
            : 'hover:text-[#131722] hover:bg-[#f0f3fa]'
        }`}
        title="交易记录 (Trading Records / Paper Trading)"
      >
        <ClipboardList className="w-4 h-4" />
      </button>

      {/* Chart Style Toggle: Candlestick / Line Chart */}
      {!isPhone && (
        <button
          type="button"
          data-testid="left-tool-chart-type-toggle"
          onClick={onToggleChartType}
          className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
            chartType === 'line'
              ? isDark
                ? 'bg-[#2a2e39] text-[#2962ff]'
                : 'bg-[#eef3fd] text-[#2962ff]'
              : isDark
              ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#1e222d]'
              : 'text-[#50535e] hover:text-[#131722] hover:bg-[#f0f3fa]'
          }`}
          title={chartType === 'line' ? '切换为 K 线图 (Candlestick) (Alt+L)' : '切换为折线图 (Line Chart) (Alt+L)'}
        >
          {chartType === 'line' ? <CandlestickChart className="w-4 h-4 text-[#2962ff]" /> : <LineChart className="w-4 h-4" />}
        </button>
      )}

      {/* Auto Jump to TP/SL on Entry Toggle */}
      <button
        type="button"
        data-testid="left-tool-auto-jump-exit"
        aria-pressed={Boolean(autoJumpToExit)}
        aria-label={
          autoJumpToExit
            ? '入场直达止盈/止损：已开启 (Auto Jump to TP/SL on Entry: ON)'
            : '入场直达止盈/止损：已关闭 (Auto Jump to TP/SL on Entry: OFF)'
        }
        onClick={onToggleAutoJumpToExit}
        className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
          autoJumpToExit
            ? isDark
              ? 'bg-[#2a2e39] text-[#2962ff]'
              : 'bg-[#eef3fd] text-[#2962ff]'
            : isDark
            ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#1e222d]'
            : 'text-[#50535e] hover:text-[#131722] hover:bg-[#f0f3fa]'
        }`}
        title={
          autoJumpToExit
            ? '入场直达止盈/止损：已开启 — 点击关闭 (Jump-to-Exit on Entry: ON)'
            : '入场直达止盈/止损：已关闭 — 点击开启 (Jump-to-Exit on Entry: OFF)'
        }
      >
        <FastForward className="w-4 h-4" />
      </button>

      {/* Auto Random New Chart After Trade Close Toggle */}
      <button
        type="button"
        data-testid="left-tool-auto-random-after-trade"
        aria-pressed={Boolean(autoRandomAfterTrade)}
        aria-label={
          autoRandomAfterTrade
            ? '平仓后自动随机新 K 线：已开启 (Auto-Random After Trade: ON)'
            : '平仓后自动随机新 K 线：已关闭 (Auto-Random After Trade: OFF)'
        }
        onClick={onToggleAutoRandomAfterTrade}
        className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
          autoRandomAfterTrade
            ? isDark
              ? 'bg-[#2a2e39] text-[#2962ff]'
              : 'bg-[#eef3fd] text-[#2962ff]'
            : isDark
            ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#1e222d]'
            : 'text-[#50535e] hover:text-[#131722] hover:bg-[#f0f3fa]'
        }`}
        title={
          autoRandomAfterTrade
            ? '平仓后自动随机新 K 线：已开启 — 点击关闭 (Auto-Random After Trade: ON)'
            : '平仓后自动随机新 K 线：已关闭 — 点击开启 (Auto-Random After Trade: OFF)'
        }
      >
        <Shuffle className="w-4 h-4" />
      </button>

      {/* Symbol Gap Category Filter Toggle (All -> Continuous 24h -> Session Gap) */}
      {!isPhone && (
        <button
          type="button"
          data-testid="left-tool-symbol-gap-filter"
          data-gap-filter={symbolGapFilter}
          aria-pressed={symbolGapFilter !== 'all'}
          aria-label={
            symbolGapFilter === 'continuous'
              ? '品种类别：无跳空 (24h 流畅) — 点击切换为有日内跳空 (Symbol Filter: Continuous 24h)'
              : symbolGapFilter === 'session_gap'
              ? '品种类别：有日内跳空 — 点击切换为全部品种 (Symbol Filter: Session Gap)'
              : '品种类别：全部品种 — 点击切换为无跳空 (Symbol Filter: All)'
          }
          onClick={onToggleSymbolGapFilter}
          className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
            symbolGapFilter !== 'all'
              ? isDark
                ? 'bg-[#2a2e39] text-[#2962ff]'
                : 'bg-[#eef3fd] text-[#2962ff]'
              : isDark
              ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#1e222d]'
              : 'text-[#50535e] hover:text-[#131722] hover:bg-[#f0f3fa]'
          }`}
          title={
            symbolGapFilter === 'continuous'
              ? '品种类别：无跳空 (24h 流畅) — 点击切换为有日内跳空 (Symbol Filter: Continuous 24h)'
              : symbolGapFilter === 'session_gap'
              ? '品种类别：有日内跳空 — 点击切换为全部品种 (Symbol Filter: Session Gap)'
              : '品种类别：全部品种 — 点击切换为无跳空 (Symbol Filter: All)'
          }
        >
          {symbolGapFilter === 'continuous' ? (
            <InfinityIcon className="w-4 h-4" />
          ) : symbolGapFilter === 'session_gap' ? (
            <SplitSquareHorizontal className="w-4 h-4" />
          ) : (
            <Layers className="w-4 h-4" />
          )}
        </button>
      )}

      {/* Spacer to push utility/bottom tools to the bottom-left corner */}
      <div className="flex-1" />

      {/* Bottom Functional Area (左侧侧边栏左下角: 随机K线, 跳过此题, 语音记录, 日夜模式, 撤销, 垃圾桶) */}
      <div className={`flex flex-col items-center ${isPhone ? 'space-y-1.5' : 'space-y-0.5'} w-full`}>
        {/* Skip Current Slice / Question Button (Pass / X) */}
        {!isPhone && (
          <button
            type="button"
            data-testid="left-tool-skip-question"
            onClick={onSkipSlice ?? onRandomKLine}
            className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
              isDark
                ? 'text-[#d1d4dc] hover:text-white hover:bg-[#1e222d]'
                : 'text-[#50535e] hover:text-[#131722] hover:bg-[#f0f3fa]'
            }`}
            title="跳过此题 (Pass / X) — 随机换新图，不记录脏数据"
          >
            <SkipForward className="w-4 h-4 text-[#e6a23c]" />
          </button>
        )}

        {/* Random K-Line Button */}
        <button
          type="button"
          data-testid="left-tool-random-kline"
          onClick={onRandomKLine}
          className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
            isDark
              ? 'text-[#d1d4dc] hover:text-white hover:bg-[#1e222d]'
              : 'text-[#50535e] hover:text-[#131722] hover:bg-[#f0f3fa]'
          }`}
          title="随机 K 线 (刷新随机当前图表)"
        >
          <Dices className="w-4 h-4" />
        </button>

        {!isPhone && (
          <>
            <div className={`w-5 h-[1px] ${isDark ? 'bg-[#2a2e39]' : 'bg-[#e0e3eb]'} my-1`} />

            {/* Voice Memo Recording Button - Positioned at bottom-left corner replacing text annotation */}
            <VoiceMemoPlugin
              position="toolbar"
              theme={theme}
              onAddDrawing={onAddDrawing}
              visibleBars={visibleBars}
              currentPrice={currentPrice}
              testId="left-tool-voice-memo"
            />

            <div className={`w-5 h-[1px] ${isDark ? 'bg-[#2a2e39]' : 'bg-[#e0e3eb]'} my-1`} />
          </>
        )}

        {/* Theme Toggle Button (Day B&W / Night Red-Green) */}
        <button
          type="button"
          data-testid="left-tool-theme-toggle"
          onClick={onToggleTheme}
          className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
            isDark
              ? 'text-[#d1d4dc] hover:text-white hover:bg-[#1e222d]'
              : 'text-[#50535e] hover:text-[#131722] hover:bg-[#f0f3fa]'
          }`}
          title={isDark ? '切换到白天模式 (黑白K线)' : '切换到暗夜模式 (红绿K线)'}
        >
          {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {!isPhone && (
          <>
            <div className={`w-5 h-[1px] ${isDark ? 'bg-[#2a2e39]' : 'bg-[#e0e3eb]'} my-1`} />

            {/* Undo Drawing Button */}
            <button
              type="button"
              data-testid="left-tool-undo"
              disabled={!canUndo}
              onClick={onUndo}
              className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                !canUndo
                  ? 'opacity-40 cursor-not-allowed text-[#787b86]'
                  : isDark
                  ? 'hover:text-[#d1d4dc] hover:bg-[#1e222d] text-[#787b86]'
                  : 'hover:text-[#131722] hover:bg-[#f0f3fa] text-[#50535e]'
              }`}
              title={canUndo ? '撤销 (Ctrl+Z)' : '无可撤销画图'}
            >
              <Undo2 className="w-4 h-4" />
            </button>

            {/* Smart Trash / Delete Button */}
            <button
              type="button"
              data-testid="left-tool-clear"
              onClick={handleTrashClick}
              className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                hasSelectedDrawing
                  ? 'text-[#f23645] bg-[#f23645]/10 hover:bg-[#f23645]/20'
                  : isDark
                  ? 'text-[#787b86] hover:text-[#f23645] hover:bg-[#1e222d]'
                  : 'text-[#50535e] hover:text-[#f23645] hover:bg-[#f0f3fa]'
              }`}
              title={
                hasSelectedDrawing
                  ? '删除选中的画图标记 (Delete / Backspace)'
                  : '清空所有画图标记'
              }
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </aside>
  );
};
