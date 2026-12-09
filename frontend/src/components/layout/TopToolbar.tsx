import React, { useState, useRef, useEffect } from 'react';
import {
  RotateCcw,
  CandlestickChart,
  BarChart2,
  TrendingUp,
  Activity,
  ChevronDown,
  ArrowLeftRight,
  Maximize2,
  Plus,
  Cloud,
  Settings,
} from 'lucide-react';

export interface TopToolbarProps {
  activeSymbol?: string;
  onSymbolChange?: (symbol: string) => void;
  availableSymbols?: string[];
  activeResolution?: string;
  onResolutionChange?: (resolution: string) => void;
  isReplayActive?: boolean;
  onToggleReplay?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  isOrderPanelOpen?: boolean;
  onToggleOrderPanel?: () => void;
  chartStyle?: string;
  onChartStyleChange?: (style: string) => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  activeSymbol = 'BTC',
  onSymbolChange,
  availableSymbols,
  activeResolution = '5m',
  onResolutionChange,
  isReplayActive = false,
  onToggleReplay,
  onUndo: _onUndo,
  onRedo: _onRedo,
  isOrderPanelOpen = true,
  onToggleOrderPanel,
  chartStyle = 'candles',
  onChartStyleChange,
}) => {
  const [isSymbolDropdownOpen, setIsSymbolDropdownOpen] = useState(false);
  const [isStyleDropdownOpen, setIsStyleDropdownOpen] = useState(false);
  const symbolDropdownRef = useRef<HTMLDivElement>(null);
  const styleDropdownRef = useRef<HTMLDivElement>(null);

  const symbolsToDisplay =
    availableSymbols && availableSymbols.length > 0
      ? Array.from(new Set(availableSymbols))
      : Array.from(new Set([activeSymbol.replace('1!', ''), 'MES', 'ES', 'NQ', 'BTC_USDT'].filter(Boolean)));

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (symbolDropdownRef.current && !symbolDropdownRef.current.contains(e.target as Node)) {
        setIsSymbolDropdownOpen(false);
      }
      if (styleDropdownRef.current && !styleDropdownRef.current.contains(e.target as Node)) {
        setIsStyleDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  return (
    <header className="h-[38px] bg-white border-b border-[#e0e3eb] flex items-center justify-between px-2 text-[13px] text-[#131722] select-none flex-shrink-0 z-20">
      {/* Left section: Symbol, Timeframes, Indicators, Replay */}
      <div className="flex items-center space-x-1 h-full">
        {/* Symbol badge / button & dropdown */}
        <div className="relative" ref={symbolDropdownRef}>
          <button
            type="button"
            data-testid="symbol-search-btn"
            onClick={() => setIsSymbolDropdownOpen((prev) => !prev)}
            className="flex items-center space-x-1.5 px-2 py-1 rounded hover:bg-[#f0f3fa] transition-colors font-bold text-[#131722]"
            title="Search Symbol"
          >
            <span>{activeSymbol}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#787b86] transition-transform ${
                isSymbolDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isSymbolDropdownOpen && (
            <div
              data-testid="symbol-dropdown"
              className="absolute left-0 top-full mt-1 w-64 bg-white border border-[#e0e3eb] rounded-lg shadow-xl py-1 z-50 text-xs font-normal"
            >
              <div className="px-3 py-1.5 text-[11px] font-semibold text-[#787b86] uppercase tracking-wider border-b border-[#e0e3eb] flex items-center justify-between">
                <span>Instruments</span>
                <span className="text-[10px] text-[#787b86]">{symbolsToDisplay.length} available</span>
              </div>
              <div className="max-h-60 overflow-y-auto py-1">
                {symbolsToDisplay.map((sym) => {
                  const isSelected =
                    sym.toUpperCase() === activeSymbol.replace('1!', '').toUpperCase();
                  return (
                    <button
                      key={sym}
                      type="button"
                      data-testid={`symbol-option-${sym}`}
                      onClick={() => {
                        onSymbolChange?.(sym);
                        setIsSymbolDropdownOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 flex items-center justify-between hover:bg-[#f0f3fa] transition-colors ${
                        isSelected ? 'bg-[#f0f3fa] text-[#2962ff] font-semibold' : 'text-[#131722]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold">{sym}</span>
                        <span className="text-[10px] text-[#787b86]">
                          {sym === 'BTC' || sym === 'ETH' || sym.includes('USDT') ? 'BINANCE' : 'CME'}
                        </span>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#e0e3eb] text-[#787b86] uppercase">
                        {sym === 'BTC' || sym === 'ETH' || sym.includes('USDT') ? 'CRYPTO' : 'FUTURES'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Timeframe Buttons: 5m and 15m */}
        <div className="flex items-center space-x-0.5 px-0.5">
          {['5m', '15m'].map((tf) => {
            const isActive = activeResolution === tf;
            return (
              <button
                key={tf}
                type="button"
                data-testid={`timeframe-btn-${tf}`}
                onClick={() => onResolutionChange?.(tf)}
                className={`px-2 py-0.5 rounded text-[13px] font-semibold transition-colors ${
                  isActive
                    ? 'text-[#2962ff] bg-[#eef3fd]'
                    : 'text-[#131722] hover:bg-[#f0f3fa]'
                }`}
                title={`Switch to ${tf}`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <div className="w-[1px] h-4 bg-[#e0e3eb] mx-0.5" />

        {/* 1:1 Compare / Add Symbol button (Image 8 match) */}
        <button
          type="button"
          className="p-1 hover:bg-[#f0f3fa] rounded text-[#50535e] hover:text-[#131722] transition-colors"
          title="Compare or Add Symbol"
        >
          <Plus className="w-4 h-4 stroke-[2]" />
        </button>

        <div className="w-[1px] h-4 bg-[#e0e3eb] mx-0.5" />

        {/* Chart Style (Candles / Bars / Line / Area) Dropdown */}
        <div className="relative" ref={styleDropdownRef}>
          <button
            type="button"
            data-testid="chart-style-dropdown-btn"
            onClick={() => setIsStyleDropdownOpen((prev) => !prev)}
            className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[#f0f3fa] text-[#131722] text-[12px] font-medium"
            title="Chart Style"
          >
            {chartStyle === 'bars' && <BarChart2 className="w-4 h-4 text-[#787b86]" />}
            {chartStyle === 'line' && <TrendingUp className="w-4 h-4 text-[#787b86]" />}
            {chartStyle === 'area' && <Activity className="w-4 h-4 text-[#787b86]" />}
            {chartStyle === 'candles' && <CandlestickChart className="w-4 h-4 text-[#787b86]" />}
            <span className="capitalize">{chartStyle}</span>
            <ChevronDown className="w-3 h-3 text-[#787b86]" />
          </button>

          {isStyleDropdownOpen && (
            <div
              data-testid="chart-style-menu"
              className="absolute left-0 top-full mt-1 w-36 bg-white border border-[#e0e3eb] rounded-lg shadow-xl py-1 z-50 text-xs"
            >
              {[
                { id: 'candles', label: 'Candles', icon: CandlestickChart },
                { id: 'bars', label: 'Bars', icon: BarChart2 },
                { id: 'line', label: 'Line', icon: TrendingUp },
                { id: 'area', label: 'Area', icon: Activity },
              ].map((item) => {
                const Icon = item.icon;
                const isSelected = chartStyle === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onChartStyleChange?.(item.id);
                      setIsStyleDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[#f0f3fa] transition-colors ${
                      isSelected ? 'text-[#2962ff] font-semibold bg-[#eef3fd]' : 'text-[#131722]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="w-[1px] h-4 bg-[#e0e3eb] mx-0.5" />

        {/* 1:1 fx Indicators button (Screenshot 7 match) */}
        <button
          type="button"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#f0f3fa] hover:bg-[#e4e9f2] text-[#131722] text-[13px] transition-colors"
          title="Indicators & Metrics"
        >
          <span className="font-serif italic font-bold text-[14px] text-[#2962ff]">
            fx
          </span>
          <span className="font-semibold text-[#131722] text-[13px]">
            Indicators
          </span>
        </button>
      </div>

      {/* Right section: Unnamed ∨, Cloud, Settings, Fullscreen, Trade, Replay (Image 9 match) */}
      <div className="flex items-center space-x-1.5 h-full">
        {/* Layout name dropdown (Image 9 match) */}
        <button
          type="button"
          className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[#f0f3fa] text-[#131722] font-semibold text-[13px] transition-colors"
          title="Save layout / Manage layouts"
        >
          <span>Unnamed</span>
          <ChevronDown className="w-3.5 h-3.5 text-[#787b86]" />
        </button>

        {/* Cloud sync icon (Image 9 match) */}
        <button
          type="button"
          className="p-1 rounded hover:bg-[#f0f3fa] text-[#787b86] hover:text-[#131722] transition-colors"
          title="Layout saved to cloud"
        >
          <Cloud className="w-4 h-4" />
        </button>

        {/* Settings gear icon (Image 9 match) */}
        <button
          type="button"
          className="p-1 rounded hover:bg-[#f0f3fa] text-[#787b86] hover:text-[#131722] transition-colors"
          title="Chart Settings"
        >
          <Settings className="w-4 h-4" />
        </button>

        {/* Fullscreen toggle button (Image 9 match) */}
        <button
          type="button"
          onClick={() => {
            if (!document.fullscreenElement) {
              document.documentElement.requestFullscreen().catch(() => {});
            } else {
              document.exitFullscreen().catch(() => {});
            }
          }}
          className="p-1 rounded hover:bg-[#f0f3fa] text-[#787b86] hover:text-[#131722] transition-colors"
          title="Fullscreen (全屏模式)"
        >
          <Maximize2 className="w-4 h-4" />
        </button>

        {/* Trade Panel Toggle button */}
        <button
          type="button"
          onClick={onToggleOrderPanel}
          className={`flex items-center gap-1 px-2.5 py-1 rounded text-[12px] font-semibold border transition-colors ${
            isOrderPanelOpen
              ? 'bg-[#eef3fd] text-[#2962ff] border-[#2962ff]'
              : 'bg-white text-[#131722] border-[#e0e3eb] hover:bg-[#f0f3fa]'
          }`}
          title="Toggle Trade Panel"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span>Trade</span>
          <ChevronDown className="w-3 h-3 text-[#787b86]" />
        </button>

        {/* Replay button (replacing Upgrade) */}
        <button
          type="button"
          data-testid="replay-toggle-btn"
          onClick={onToggleReplay}
          className={`flex items-center space-x-1.5 px-3 py-1 rounded-md text-[12px] font-semibold transition-colors shadow-sm ${
            isReplayActive
              ? 'bg-[#1848cc] text-white shadow-inner ring-2 ring-[#2962ff]/30'
              : 'bg-[#2962ff] text-white hover:bg-[#1e53e5]'
          }`}
          title="Bar Replay (Shift+R)"
        >
          <RotateCcw className="w-3.5 h-3.5 text-white" />
          <span>Replay</span>
        </button>
      </div>
    </header>
  );
};
