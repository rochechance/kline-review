import React from 'react';
import { LeftToolbar, LeftToolbarProps } from './LeftToolbar';

export interface TradingViewLayoutProps extends LeftToolbarProps {
  children?: React.ReactNode;
  bottomDrawerSlot?: React.ReactNode;
  className?: string;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
}

export const TradingViewLayout: React.FC<TradingViewLayoutProps> = ({
  activeTool = 'crosshair',
  onSelectTool,
  onClearDrawings,
  onDeleteSelected,
  onSmartDelete,
  selectedId,
  selectedDrawingId,
  canUndo,
  onUndo,
  isTradingDrawerOpen,
  onToggleTradingDrawer,
  theme = 'light',
  onToggleTheme,
  onAddDrawing,
  visibleBars,
  currentPrice,
  onRandomKLine,
  onSkipSlice,
  chartType,
  onToggleChartType,
  autoJumpToExit,
  onToggleAutoJumpToExit,
  autoRandomAfterTrade,
  onToggleAutoRandomAfterTrade,
  symbolGapFilter,
  onToggleSymbolGapFilter,
  children,
  bottomDrawerSlot,
  className = '',
}) => {
  const isDark = theme === 'dark';

  return (
    <div
      className={`fixed inset-0 w-full h-full max-w-full flex flex-col ${
        isDark ? 'dark bg-[#000000] text-[#d1d4dc]' : 'bg-white text-[#131722]'
      } overflow-hidden font-sans select-none ${className}`}
    >
      <div className={`flex flex-1 min-h-0 relative overflow-hidden ${isDark ? 'bg-[#000000]' : 'bg-white'}`}>
        <LeftToolbar
          activeTool={activeTool}
          onSelectTool={onSelectTool}
          onClearDrawings={onClearDrawings}
          onDeleteSelected={onDeleteSelected}
          onSmartDelete={onSmartDelete}
          selectedId={selectedId}
          selectedDrawingId={selectedDrawingId}
          canUndo={canUndo}
          onUndo={onUndo}
          isTradingDrawerOpen={isTradingDrawerOpen}
          onToggleTradingDrawer={onToggleTradingDrawer}
          theme={theme}
          onToggleTheme={onToggleTheme}
          onAddDrawing={onAddDrawing}
          visibleBars={visibleBars}
          currentPrice={currentPrice}
          onRandomKLine={onRandomKLine}
          onSkipSlice={onSkipSlice ?? onRandomKLine}
          chartType={chartType}
          onToggleChartType={onToggleChartType}
          autoJumpToExit={autoJumpToExit}
          onToggleAutoJumpToExit={onToggleAutoJumpToExit}
          autoRandomAfterTrade={autoRandomAfterTrade}
          onToggleAutoRandomAfterTrade={onToggleAutoRandomAfterTrade}
          symbolGapFilter={symbolGapFilter}
          onToggleSymbolGapFilter={onToggleSymbolGapFilter}
        />

        <main className={`flex-1 relative overflow-hidden ${isDark ? 'bg-[#000000]' : 'bg-white'} flex flex-col`}>
          {children}
        </main>
      </div>

      {bottomDrawerSlot}
    </div>
  );
};
