import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Clock,
  RotateCcw,
  Maximize2,
  Minimize2,
  ChevronDown,
  ArrowUpDown,
  RefreshCw,
  Sun,
  Moon,
  Zap,
  Check,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';
import { ChartContainer, ChartReadyParams } from '../chart/ChartContainer';
import { BarData, fetchBars, fetchSymbols, SymbolInfo } from '../../services/api';
import {
  TRADING_SESSIONS,
  SessionId,
  getBeijingTime,
  detectTradingSession,
  getSymbolDisplayName,
  BeijingTimeInfo,
} from '../../utils/sessionConfig';
import { getSymbolConfig } from '../../utils/symbolUtils';

export interface LiveSessionDualChartProps {
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onSwitchToReplayMode?: () => void;
}

const TIMEFRAME_OPTIONS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

export const LiveSessionDualChart: React.FC<LiveSessionDualChartProps> = ({
  theme = 'dark',
  onToggleTheme,
  onSwitchToReplayMode,
}) => {
  const isDark = theme === 'dark';

  // 1. Beijing Time state (updated every second)
  const [beijingTime, setBeijingTime] = useState<BeijingTimeInfo>(() => getBeijingTime());

  // 2. Active Session state & Auto-Follow toggle
  const [autoFollowSession, setAutoFollowSession] = useState<boolean>(true);
  const [selectedSessionId, setSelectedSessionId] = useState<SessionId>(() => {
    return detectTradingSession(getBeijingTime().totalMinutes);
  });

  // 3. Current active symbols for Top & Bottom charts
  const [topSymbol, setTopSymbol] = useState<string>(() => TRADING_SESSIONS[selectedSessionId].topSymbol);
  const [bottomSymbol, setBottomSymbol] = useState<string>(() => TRADING_SESSIONS[selectedSessionId].bottomSymbol);

  // Available symbols from backend
  const [availableSymbols, setAvailableSymbols] = useState<string[]>([
    'JP225',
    'USDJPY',
    'GER30',
    'EURUSD',
    'SPX500',
    'XAUUSD',
    'BTCUSDT',
    'ETHUSDT',
    'NQ',
    'YM',
    'ES',
    'DEUIDXEUR',
  ]);

  // 4. Timeframe state
  const [topTimeframe, setTopTimeframe] = useState<string>('5m');
  const [bottomTimeframe, setBottomTimeframe] = useState<string>('5m');
  const [syncTimeframe, setSyncTimeframe] = useState<boolean>(false);

  // 5. Chart Data state
  const [topBars, setTopBars] = useState<BarData[]>([]);
  const [bottomBars, setBottomBars] = useState<BarData[]>([]);
  const [isTopLoading, setIsTopLoading] = useState<boolean>(false);
  const [isBottomLoading, setIsBottomLoading] = useState<boolean>(false);
  const [topError, setTopError] = useState<string | null>(null);
  const [bottomError, setBottomError] = useState<string | null>(null);

  // 6. Split view ratio (percentage height for top chart: 20 to 80, or 100/0 for fullscreen)
  const [splitRatio, setSplitRatio] = useState<number>(50);
  const [fullscreenPanel, setFullscreenPanel] = useState<'none' | 'top' | 'bottom'>('none');
  const containerRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef<boolean>(false);

  // Dropdown open states
  const [isTopDropdownOpen, setIsTopDropdownOpen] = useState(false);
  const [isBottomDropdownOpen, setIsBottomDropdownOpen] = useState(false);
  const topDropdownRef = useRef<HTMLDivElement>(null);
  const bottomDropdownRef = useRef<HTMLDivElement>(null);

  // Chart ready refs
  const topChartParamsRef = useRef<ChartReadyParams | null>(null);
  const bottomChartParamsRef = useRef<ChartReadyParams | null>(null);

  // Fetch available symbols on mount
  useEffect(() => {
    let isMounted = true;
    fetchSymbols()
      .then((symbols: SymbolInfo[]) => {
        if (!isMounted || !symbols || symbols.length === 0) return;
        const symList = symbols.map((s) => s.symbol);
        // Prepend recommended session symbols if not already present
        const priority = ['JP225', 'USDJPY', 'GER30', 'EURUSD', 'SPX500', 'XAUUSD'];
        const merged = Array.from(new Set([...priority, ...symList]));
        setAvailableSymbols(merged);
      })
      .catch((err) => {
        console.warn('Failed to fetch backend symbols for dual chart:', err);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (topDropdownRef.current && !topDropdownRef.current.contains(e.target as Node)) {
        setIsTopDropdownOpen(false);
      }
      if (bottomDropdownRef.current && !bottomDropdownRef.current.contains(e.target as Node)) {
        setIsBottomDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Live Beijing clock ticking & session auto-follow
  useEffect(() => {
    const timer = setInterval(() => {
      const now = getBeijingTime();
      setBeijingTime(now);

      if (autoFollowSession) {
        const detected = detectTradingSession(now.totalMinutes);
        if (detected !== selectedSessionId) {
          setSelectedSessionId(detected);
          setTopSymbol(TRADING_SESSIONS[detected].topSymbol);
          setBottomSymbol(TRADING_SESSIONS[detected].bottomSymbol);
        }
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [autoFollowSession, selectedSessionId]);

  // Handle manual session selection
  const handleSelectSession = useCallback((sessionId: SessionId) => {
    setSelectedSessionId(sessionId);
    const session = TRADING_SESSIONS[sessionId];
    setTopSymbol(session.topSymbol);
    setBottomSymbol(session.bottomSymbol);
  }, []);

  // Load top chart bars
  const loadTopBars = useCallback(async () => {
    setIsTopLoading(true);
    setTopError(null);
    try {
      const data = await fetchBars(topSymbol, topTimeframe, undefined, { limit: 600 });
      if (Array.isArray(data) && data.length > 0) {
        setTopBars(data);
      } else {
        setTopError(`暂无 ${topSymbol} 数据`);
      }
    } catch (err: any) {
      console.error(`Failed to load bars for ${topSymbol}:`, err);
      setTopError(err?.message || '加载行情失败');
    } finally {
      setIsTopLoading(false);
    }
  }, [topSymbol, topTimeframe]);

  // Load bottom chart bars
  const loadBottomBars = useCallback(async () => {
    setIsBottomLoading(true);
    setBottomError(null);
    try {
      const data = await fetchBars(bottomSymbol, bottomTimeframe, undefined, { limit: 600 });
      if (Array.isArray(data) && data.length > 0) {
        setBottomBars(data);
      } else {
        setBottomError(`暂无 ${bottomSymbol} 数据`);
      }
    } catch (err: any) {
      console.error(`Failed to load bars for ${bottomSymbol}:`, err);
      setBottomError(err?.message || '加载行情失败');
    } finally {
      setIsBottomLoading(false);
    }
  }, [bottomSymbol, bottomTimeframe]);

  useEffect(() => {
    loadTopBars();
  }, [loadTopBars]);

  useEffect(() => {
    loadBottomBars();
  }, [loadBottomBars]);

  // Periodic poll to simulate live market data updates every 5s
  useEffect(() => {
    const pollInterval = setInterval(() => {
      // Background re-fetch top bars
      fetchBars(topSymbol, topTimeframe, undefined, { limit: 600 })
        .then((data) => {
          if (Array.isArray(data) && data.length > 0) {
            setTopBars(data);
          }
        })
        .catch(() => {});

      // Background re-fetch bottom bars
      fetchBars(bottomSymbol, bottomTimeframe, undefined, { limit: 600 })
        .then((data) => {
          if (Array.isArray(data) && data.length > 0) {
            setBottomBars(data);
          }
        })
        .catch(() => {});
    }, 5000);

    return () => clearInterval(pollInterval);
  }, [topSymbol, topTimeframe, bottomSymbol, bottomTimeframe]);

  // Handle Dragging Splitter
  const handleSplitterMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isDraggingRef.current = true;

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const relativeY = moveEvent.clientY - rect.top;
      const pct = (relativeY / rect.height) * 100;
      // Clamp between 20% and 80%
      const clamped = Math.max(20, Math.min(80, Math.round(pct)));
      setSplitRatio(clamped);
      setFullscreenPanel('none');
    };

    const onMouseUp = () => {
      isDraggingRef.current = false;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, []);

  const handleSplitterTouchStart = useCallback((_e: React.TouchEvent) => {
    isDraggingRef.current = true;

    const onTouchMove = (moveEvent: TouchEvent) => {
      if (!isDraggingRef.current || !containerRef.current || !moveEvent.touches[0]) return;
      const rect = containerRef.current.getBoundingClientRect();
      const relativeY = moveEvent.touches[0].clientY - rect.top;
      const pct = (relativeY / rect.height) * 100;
      const clamped = Math.max(20, Math.min(80, Math.round(pct)));
      setSplitRatio(clamped);
      setFullscreenPanel('none');
    };

    const onTouchEnd = () => {
      isDraggingRef.current = false;
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };

    window.addEventListener('touchmove', onTouchMove);
    window.addEventListener('touchend', onTouchEnd);
  }, []);

  // Timeframe change handlers with sync support
  const handleTopTimeframeChange = useCallback(
    (tf: string) => {
      setTopTimeframe(tf);
      if (syncTimeframe) {
        setBottomTimeframe(tf);
      }
    },
    [syncTimeframe]
  );

  const handleBottomTimeframeChange = useCallback(
    (tf: string) => {
      setBottomTimeframe(tf);
      if (syncTimeframe) {
        setTopTimeframe(tf);
      }
    },
    [syncTimeframe]
  );

  // Latest stats calculation for Top & Bottom
  const topStats = useMemo(() => {
    if (!topBars || topBars.length === 0) return null;
    const last = topBars[topBars.length - 1];
    const prev = topBars.length > 1 ? topBars[topBars.length - 2] : last;
    const change = last.close - prev.close;
    const changePct = prev.close > 0 ? (change / prev.close) * 100 : 0;
    const cfg = getSymbolConfig(topSymbol);
    return {
      price: last.close.toFixed(cfg.decimals),
      change: change >= 0 ? `+${change.toFixed(cfg.decimals)}` : change.toFixed(cfg.decimals),
      changePct: changePct >= 0 ? `+${changePct.toFixed(2)}%` : `${changePct.toFixed(2)}%`,
      isUp: change >= 0,
      high: last.high.toFixed(cfg.decimals),
      low: last.low.toFixed(cfg.decimals),
      volume: last.volume ? Math.round(last.volume).toLocaleString() : '0',
    };
  }, [topBars, topSymbol]);

  const bottomStats = useMemo(() => {
    if (!bottomBars || bottomBars.length === 0) return null;
    const last = bottomBars[bottomBars.length - 1];
    const prev = bottomBars.length > 1 ? bottomBars[bottomBars.length - 2] : last;
    const change = last.close - prev.close;
    const changePct = prev.close > 0 ? (change / prev.close) * 100 : 0;
    const cfg = getSymbolConfig(bottomSymbol);
    return {
      price: last.close.toFixed(cfg.decimals),
      change: change >= 0 ? `+${change.toFixed(cfg.decimals)}` : change.toFixed(cfg.decimals),
      changePct: changePct >= 0 ? `+${changePct.toFixed(2)}%` : `${changePct.toFixed(2)}%`,
      isUp: change >= 0,
      high: last.high.toFixed(cfg.decimals),
      low: last.low.toFixed(cfg.decimals),
      volume: last.volume ? Math.round(last.volume).toLocaleString() : '0',
    };
  }, [bottomBars, bottomSymbol]);

  // Actual heights based on fullscreen
  const effectiveTopHeight = fullscreenPanel === 'top' ? '100%' : fullscreenPanel === 'bottom' ? '0%' : `${splitRatio}%`;
  const effectiveBottomHeight =
    fullscreenPanel === 'bottom' ? '100%' : fullscreenPanel === 'top' ? '0%' : `${100 - splitRatio}%`;

  return (
    <div
      className={`fixed inset-0 w-full h-full flex flex-col font-sans select-none overflow-hidden ${
        isDark ? 'bg-[#000000] text-[#d1d4dc]' : 'bg-[#f8f9fc] text-[#131722]'
      }`}
    >
      {/* =========================================================================
          TOP BANNER: Beijing Time, Session Switcher, Live Mode Controls
      ========================================================================== */}
      <header
        className={`h-11 px-3 border-b flex items-center justify-between z-30 flex-shrink-0 text-xs ${
          isDark ? 'bg-[#0d0e12] border-[#242731]' : 'bg-white border-[#e0e3eb] shadow-sm'
        }`}
      >
        {/* Left: Branding & Beijing Live Clock */}
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-1.5 font-bold tracking-wide">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[13px] text-emerald-400 font-extrabold">PA05 实盘监控</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'bg-[#1e222d] text-[#848e9c]' : 'bg-gray-100 text-gray-600'}`}>
              垂直双屏
            </span>
          </div>

          <div
            className={`flex items-center space-x-1 px-2.5 py-1 rounded-md border font-mono ${
              isDark ? 'bg-[#141720] border-[#2a2e39] text-[#e0e3eb]' : 'bg-gray-50 border-gray-200 text-gray-800'
            }`}
            title="北京时间 (UTC+8) - 实盘自动联动基准时钟"
          >
            <Clock className="w-3.5 h-3.5 text-blue-400" />
            <span className="font-semibold text-blue-400">北京时间:</span>
            <span className="font-bold tracking-wider">{beijingTime.fullTimeStr}</span>
            <span className="text-[10px] text-[#787b86]">UTC+8</span>
          </div>

          {/* Auto Follow Session Toggle */}
          <button
            type="button"
            data-testid="toggle-auto-follow"
            onClick={() => setAutoFollowSession((prev) => !prev)}
            className={`flex items-center space-x-1 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-all ${
              autoFollowSession
                ? isDark
                  ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-400'
                  : 'bg-emerald-50 border-emerald-400 text-emerald-700'
                : isDark
                ? 'bg-[#181a20] border-[#2d313d] text-[#787b86] hover:text-[#d1d4dc]'
                : 'bg-gray-100 border-gray-300 text-gray-600 hover:text-black'
            }`}
            title="开启后将根据当前北京时间自动切入亚盘、欧盘或美盘的默认品种对"
          >
            <Zap className={`w-3 h-3 ${autoFollowSession ? 'text-emerald-400' : 'text-gray-400'}`} />
            <span>自动切时段: {autoFollowSession ? '开启' : '锁定'}</span>
          </button>
        </div>

        {/* Center: 3-Segment Session Switcher Buttons */}
        <div className="flex items-center space-x-1.5">
          {(['asian', 'european', 'us'] as SessionId[]).map((sid) => {
            const s = TRADING_SESSIONS[sid];
            const isSelected = selectedSessionId === sid;
            const isCurrentLive = detectTradingSession(beijingTime.totalMinutes) === sid;

            return (
              <button
                key={sid}
                type="button"
                data-testid={`session-btn-${sid}`}
                onClick={() => handleSelectSession(sid)}
                className={`relative flex items-center space-x-1.5 px-3 py-1 rounded-md border font-medium text-xs transition-all ${
                  isSelected
                    ? isDark
                      ? 'bg-[#1e222d] border-[#3875f6] text-white shadow-sm'
                      : 'bg-blue-50 border-blue-500 text-blue-700 shadow-sm'
                    : isDark
                    ? 'bg-[#12141a] border-[#242731] text-[#909399] hover:bg-[#181a22] hover:text-white'
                    : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50 hover:text-black'
                }`}
                title={`${s.name} (${s.timeRange}): ${s.topSymbol} + ${s.bottomSymbol}\n${s.description}`}
              >
                {isCurrentLive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping absolute -top-0.5 -right-0.5" />
                )}
                <span className="font-bold">{s.tag}</span>
                <span className="font-mono text-[11px] opacity-75">{s.timeRange}</span>
                <span className={`text-[10px] px-1 py-0.2 rounded font-mono font-bold ${
                  isSelected
                    ? isDark ? 'bg-blue-900/60 text-blue-300' : 'bg-blue-200 text-blue-800'
                    : isDark ? 'bg-[#1a1d24] text-[#80848f]' : 'bg-gray-100 text-gray-600'
                }`}>
                  {s.topSymbol}+{s.bottomSymbol}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right: Layout ratio presets, Refresh, Mode Switch & Theme */}
        <div className="flex items-center space-x-2">
          {/* Ratio presets */}
          <div className="flex items-center space-x-1 border-r pr-2 border-gray-700/40">
            <button
              type="button"
              onClick={() => {
                setSplitRatio(50);
                setFullscreenPanel('none');
              }}
              className={`px-2 py-0.5 rounded text-[11px] ${
                splitRatio === 50 && fullscreenPanel === 'none'
                  ? 'bg-blue-600 text-white font-bold'
                  : isDark
                  ? 'bg-[#181b22] text-[#848e9c] hover:text-white'
                  : 'bg-gray-100 text-gray-700 hover:text-black'
              }`}
              title="1:1 上下均分"
            >
              1:1
            </button>
            <button
              type="button"
              onClick={() => {
                setSplitRatio(70);
                setFullscreenPanel('none');
              }}
              className={`px-2 py-0.5 rounded text-[11px] ${
                splitRatio === 70 && fullscreenPanel === 'none'
                  ? 'bg-blue-600 text-white font-bold'
                  : isDark
                  ? 'bg-[#181b22] text-[#848e9c] hover:text-white'
                  : 'bg-gray-100 text-gray-700 hover:text-black'
              }`}
              title="7:3 上大下小"
            >
              7:3
            </button>
            <button
              type="button"
              onClick={() => {
                setSplitRatio(30);
                setFullscreenPanel('none');
              }}
              className={`px-2 py-0.5 rounded text-[11px] ${
                splitRatio === 30 && fullscreenPanel === 'none'
                  ? 'bg-blue-600 text-white font-bold'
                  : isDark
                  ? 'bg-[#181b22] text-[#848e9c] hover:text-white'
                  : 'bg-gray-100 text-gray-700 hover:text-black'
              }`}
              title="3:7 上小下大"
            >
              3:7
            </button>
          </div>

          {/* Sync Timeframe Toggle */}
          <button
            type="button"
            onClick={() => setSyncTimeframe((prev) => !prev)}
            className={`px-2 py-1 rounded text-[11px] font-medium border flex items-center space-x-1 ${
              syncTimeframe
                ? 'bg-blue-600/20 border-blue-500 text-blue-400 font-bold'
                : isDark
                ? 'bg-[#181b22] border-[#2a2e39] text-[#848e9c]'
                : 'bg-gray-100 border-gray-300 text-gray-600'
            }`}
            title="开启时，切换任一图表周期，两个图表将同步切换"
          >
            <span>周期同步</span>
            <span className="text-[9px]">{syncTimeframe ? '开' : '关'}</span>
          </button>

          {/* Refresh Data */}
          <button
            type="button"
            data-testid="refresh-dual-charts-btn"
            onClick={() => {
              loadTopBars();
              loadBottomBars();
            }}
            className={`p-1.5 rounded hover:bg-gray-700/20 text-[#848e9c] hover:text-white transition-colors`}
            title="立刻刷新双屏行情"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isTopLoading || isBottomLoading ? 'animate-spin text-blue-400' : ''}`} />
          </button>

          {/* Switch to Replay mode button */}
          {onSwitchToReplayMode && (
            <button
              type="button"
              data-testid="switch-to-replay-btn"
              onClick={onSwitchToReplayMode}
              className={`px-2.5 py-1 rounded font-medium text-xs flex items-center space-x-1 border transition-colors ${
                isDark
                  ? 'bg-[#181b22] border-[#2e3342] text-[#848e9c] hover:bg-[#202430] hover:text-white'
                  : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
              }`}
              title="切换到单图复盘盲盒训练模式"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>复盘训练</span>
            </button>
          )}

          {/* Toggle Theme */}
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              className={`p-1.5 rounded hover:bg-gray-700/20 text-[#848e9c] hover:text-white transition-colors`}
              title="切换日间 / 夜间主题"
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-gray-700" />}
            </button>
          )}
        </div>
      </header>

      {/* =========================================================================
          MAIN DUAL CHART CONTAINER (Vertical Split)
      ========================================================================== */}
      <div ref={containerRef} className="flex-1 flex flex-col relative w-full h-full overflow-hidden">
        {/* ---------------------------------------------------------------------
            TOP CHART PANEL
        ---------------------------------------------------------------------- */}
        <div
          data-testid="top-chart-panel"
          style={{ height: effectiveTopHeight }}
          className={`flex flex-col relative w-full overflow-hidden transition-all duration-75 ${
            fullscreenPanel === 'bottom' ? 'hidden' : ''
          }`}
        >
          {/* Top Chart Header Toolbar */}
          <div
            className={`h-9 px-3 border-b flex items-center justify-between z-20 flex-shrink-0 text-xs ${
              isDark ? 'bg-[#111318] border-[#1e222d]' : 'bg-white border-[#e0e3eb]'
            }`}
          >
            {/* Top Left: Symbol Selector & Timeframe */}
            <div className="flex items-center space-x-2">
              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/30">
                上屏 · 主力
              </span>

              {/* Symbol selector dropdown */}
              <div className="relative" ref={topDropdownRef}>
                <button
                  type="button"
                  data-testid="top-symbol-btn"
                  onClick={() => setIsTopDropdownOpen((p) => !p)}
                  className={`flex items-center space-x-1.5 px-2 py-1 rounded font-bold text-xs border transition-colors ${
                    isDark
                      ? 'bg-[#1a1d26] border-[#2b2f3d] text-white hover:bg-[#222634]'
                      : 'bg-gray-100 border-gray-300 text-gray-900 hover:bg-gray-200'
                  }`}
                  title="点击切换上屏品种"
                >
                  <span>{getSymbolDisplayName(topSymbol)}</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-[#787b86] transition-transform ${isTopDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isTopDropdownOpen && (
                  <div
                    className={`absolute left-0 top-full mt-1 w-64 rounded-lg shadow-xl py-1 z-50 text-xs border max-h-72 overflow-y-auto ${
                      isDark ? 'bg-[#181b24] border-[#2d3242] text-[#d1d4dc]' : 'bg-white border-gray-300 text-gray-800'
                    }`}
                  >
                    <div className="px-3 py-1 font-semibold text-[10px] text-[#787b86] uppercase tracking-wider border-b border-gray-700/30">
                      选择上屏交易品种
                    </div>
                    {availableSymbols.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          setTopSymbol(sym);
                          setIsTopDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 flex items-center justify-between hover:bg-blue-600/20 hover:text-blue-400 transition-colors ${
                          sym === topSymbol ? 'bg-blue-600/10 text-blue-400 font-bold' : ''
                        }`}
                      >
                        <span>{getSymbolDisplayName(sym)}</span>
                        {sym === topSymbol && <Check className="w-3.5 h-3.5 text-blue-400" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Top Timeframe buttons */}
              <div className="flex items-center space-x-0.5 border-l pl-2 border-gray-700/40">
                {TIMEFRAME_OPTIONS.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => handleTopTimeframeChange(tf)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      tf === topTimeframe
                        ? 'bg-blue-600 text-white font-bold'
                        : isDark
                        ? 'text-[#848e9c] hover:bg-[#1a1d26] hover:text-white'
                        : 'text-gray-600 hover:bg-gray-100 hover:text-black'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            {/* Top Right: Price Stats & Maximize button */}
            <div className="flex items-center space-x-3 font-mono">
              {topStats && (
                <div className="flex items-center space-x-2 text-xs">
                  <span className="text-[#848e9c]">最新:</span>
                  <span className="font-extrabold text-[13px] text-white tracking-wide">{topStats.price}</span>
                  <span
                    className={`flex items-center font-bold text-[11px] ${
                      topStats.isUp ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {topStats.isUp ? <TrendingUp className="w-3 h-3 mr-0.5" /> : <TrendingDown className="w-3 h-3 mr-0.5" />}
                    {topStats.changePct}
                  </span>
                  <span className="text-[10px] text-[#787b86] hidden sm:inline">
                    高: {topStats.high} 低: {topStats.low}
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={() => setFullscreenPanel((p) => (p === 'top' ? 'none' : 'top'))}
                className="p-1 rounded text-[#848e9c] hover:text-white hover:bg-gray-700/20"
                title={fullscreenPanel === 'top' ? '退出上屏全屏' : '上屏最大化'}
              >
                {fullscreenPanel === 'top' ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Top Chart Canvas */}
          <div className="flex-1 relative w-full h-full overflow-hidden">
            {isTopLoading && topBars.length === 0 && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 text-[#848e9c] text-xs">
                <RefreshCw className="w-4 h-4 animate-spin mr-2 text-blue-400" />
                正在加载 {topSymbol} 行情...
              </div>
            )}
            {topError && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 text-rose-400 text-xs p-4">
                <span>{topError}</span>
                <button
                  type="button"
                  onClick={loadTopBars}
                  className="mt-2 px-3 py-1 rounded bg-blue-600 text-white font-bold hover:bg-blue-700"
                >
                  重试
                </button>
              </div>
            )}
            <ChartContainer
              bars={topBars}
              symbol={topSymbol}
              chartType="candlestick"
              theme={theme}
              onChartReady={(params) => {
                topChartParamsRef.current = params;
              }}
              autoFitOnDataChange={false}
              className="w-full h-full"
            />
          </div>
        </div>

        {/* ---------------------------------------------------------------------
            HORIZONTAL SPLITTER (Draggable Divider)
        ---------------------------------------------------------------------- */}
        {fullscreenPanel === 'none' && (
          <div
            data-testid="dual-chart-splitter"
            onMouseDown={handleSplitterMouseDown}
            onTouchStart={handleSplitterTouchStart}
            onDoubleClick={() => setSplitRatio(50)}
            className={`group h-2.5 relative flex items-center justify-center cursor-row-resize select-none z-30 transition-colors ${
              isDark ? 'bg-[#181a22] hover:bg-[#2962ff]/40 border-y border-[#262b38]' : 'bg-[#e4e7eb] hover:bg-[#2962ff]/40 border-y border-gray-300'
            }`}
            title="按住鼠标拖拽调整上下图表高度比例，双击快速重置 1:1"
          >
            {/* Center Grab Handle & Ratio Badge */}
            <div
              className={`px-3 py-0.5 rounded-full text-[9px] font-mono font-bold flex items-center space-x-1.5 shadow-sm transition-transform group-hover:scale-105 ${
                isDark ? 'bg-[#262b38] text-[#848e9c] group-hover:text-white group-hover:bg-[#2962ff]' : 'bg-white text-gray-700 group-hover:text-white group-hover:bg-[#2962ff]'
              }`}
            >
              <ArrowUpDown className="w-2.5 h-2.5" />
              <span>{splitRatio}% : {100 - splitRatio}%</span>
            </div>
          </div>
        )}

        {/* ---------------------------------------------------------------------
            BOTTOM CHART PANEL
        ---------------------------------------------------------------------- */}
        <div
          data-testid="bottom-chart-panel"
          style={{ height: effectiveBottomHeight }}
          className={`flex flex-col relative w-full overflow-hidden transition-all duration-75 ${
            fullscreenPanel === 'top' ? 'hidden' : ''
          }`}
        >
          {/* Bottom Chart Header Toolbar */}
          <div
            className={`h-9 px-3 border-b flex items-center justify-between z-20 flex-shrink-0 text-xs ${
              isDark ? 'bg-[#111318] border-[#1e222d]' : 'bg-white border-[#e0e3eb]'
            }`}
          >
            {/* Bottom Left: Symbol Selector & Timeframe */}
            <div className="flex items-center space-x-2">
              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                下屏 · 联动
              </span>

              {/* Symbol selector dropdown */}
              <div className="relative" ref={bottomDropdownRef}>
                <button
                  type="button"
                  data-testid="bottom-symbol-btn"
                  onClick={() => setIsBottomDropdownOpen((p) => !p)}
                  className={`flex items-center space-x-1.5 px-2 py-1 rounded font-bold text-xs border transition-colors ${
                    isDark
                      ? 'bg-[#1a1d26] border-[#2b2f3d] text-white hover:bg-[#222634]'
                      : 'bg-gray-100 border-gray-300 text-gray-900 hover:bg-gray-200'
                  }`}
                  title="点击切换下屏品种"
                >
                  <span>{getSymbolDisplayName(bottomSymbol)}</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-[#787b86] transition-transform ${isBottomDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isBottomDropdownOpen && (
                  <div
                    className={`absolute left-0 top-full mt-1 w-64 rounded-lg shadow-xl py-1 z-50 text-xs border max-h-72 overflow-y-auto ${
                      isDark ? 'bg-[#181b24] border-[#2d3242] text-[#d1d4dc]' : 'bg-white border-gray-300 text-gray-800'
                    }`}
                  >
                    <div className="px-3 py-1 font-semibold text-[10px] text-[#787b86] uppercase tracking-wider border-b border-gray-700/30">
                      选择下屏交易品种
                    </div>
                    {availableSymbols.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          setBottomSymbol(sym);
                          setIsBottomDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 flex items-center justify-between hover:bg-emerald-600/20 hover:text-emerald-400 transition-colors ${
                          sym === bottomSymbol ? 'bg-emerald-600/10 text-emerald-400 font-bold' : ''
                        }`}
                      >
                        <span>{getSymbolDisplayName(sym)}</span>
                        {sym === bottomSymbol && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Bottom Timeframe buttons */}
              <div className="flex items-center space-x-0.5 border-l pl-2 border-gray-700/40">
                {TIMEFRAME_OPTIONS.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => handleBottomTimeframeChange(tf)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      tf === bottomTimeframe
                        ? 'bg-emerald-600 text-white font-bold'
                        : isDark
                        ? 'text-[#848e9c] hover:bg-[#1a1d26] hover:text-white'
                        : 'text-gray-600 hover:bg-gray-100 hover:text-black'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            {/* Bottom Right: Price Stats & Maximize button */}
            <div className="flex items-center space-x-3 font-mono">
              {bottomStats && (
                <div className="flex items-center space-x-2 text-xs">
                  <span className="text-[#848e9c]">最新:</span>
                  <span className="font-extrabold text-[13px] text-white tracking-wide">{bottomStats.price}</span>
                  <span
                    className={`flex items-center font-bold text-[11px] ${
                      bottomStats.isUp ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {bottomStats.isUp ? <TrendingUp className="w-3 h-3 mr-0.5" /> : <TrendingDown className="w-3 h-3 mr-0.5" />}
                    {bottomStats.changePct}
                  </span>
                  <span className="text-[10px] text-[#787b86] hidden sm:inline">
                    高: {bottomStats.high} 低: {bottomStats.low}
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={() => setFullscreenPanel((p) => (p === 'bottom' ? 'none' : 'bottom'))}
                className="p-1 rounded text-[#848e9c] hover:text-white hover:bg-gray-700/20"
                title={fullscreenPanel === 'bottom' ? '退出下屏全屏' : '下屏最大化'}
              >
                {fullscreenPanel === 'bottom' ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Bottom Chart Canvas */}
          <div className="flex-1 relative w-full h-full overflow-hidden">
            {isBottomLoading && bottomBars.length === 0 && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 text-[#848e9c] text-xs">
                <RefreshCw className="w-4 h-4 animate-spin mr-2 text-emerald-400" />
                正在加载 {bottomSymbol} 行情...
              </div>
            )}
            {bottomError && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 text-rose-400 text-xs p-4">
                <span>{bottomError}</span>
                <button
                  type="button"
                  onClick={loadBottomBars}
                  className="mt-2 px-3 py-1 rounded bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                >
                  重试
                </button>
              </div>
            )}
            <ChartContainer
              bars={bottomBars}
              symbol={bottomSymbol}
              chartType="candlestick"
              theme={theme}
              onChartReady={(params) => {
                bottomChartParamsRef.current = params;
              }}
              autoFitOnDataChange={false}
              className="w-full h-full"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
