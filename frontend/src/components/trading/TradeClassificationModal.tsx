import React, { useState, useEffect } from 'react';
import { Tag, Plus, Check, X, ArrowRight, TrendingUp, TrendingDown } from 'lucide-react';
import { useTradingStore, ClosedTradeItem } from '../../stores/tradingStore';
import { formatSymbolPrice } from '../../utils/symbolUtils';

export const PRESET_TRADE_TAGS = [
  'AI',
  'H1',
  'H2',
  'H3',
  'TR',
  'L1',
  'L2',
  'L3',
] as const;

export const PRESET_TAG_ROWS = [
  ['AI', 'H1', 'H2', 'H3'],
  ['TR', 'L1', 'L2', 'L3'],
] as const;

export const TAG_DESCRIPTIONS: Record<string, string> = {
  AI: 'Always In (顺势趋势)',
  H1: 'High 1 (顺势回踩第一买点)',
  H2: 'High 2 (顺势回踩第二买点，高胜率)',
  H3: 'High 3 (楔形突破回踩买点)',
  TR: 'Trading Range (震荡区间)',
  L1: 'Low 1 (顺势反弹第一卖点)',
  L2: 'Low 2 (顺势反弹第二卖点，高胜率)',
  L3: 'Low 3 (楔形跌破反弹卖点)',
};

export interface TradeClassificationModalProps {
  trade?: ClosedTradeItem | null;
  isOpen?: boolean;
  onConfirm?: (tags: string[]) => void;
  onSkip?: () => void;
  theme?: 'light' | 'dark';
  autoRandomAfterTrade?: boolean;
}

export const TradeClassificationModal: React.FC<TradeClassificationModalProps> = ({
  trade: propsTrade,
  isOpen: propsIsOpen,
  onConfirm: propsOnConfirm,
  onSkip: propsOnSkip,
  autoRandomAfterTrade = false,
}) => {
  const storeIsOpen = useTradingStore((state) => state.isTagModalOpen);
  const storeTrade = useTradingStore((state) => state.selectedTradeForTag);
  const saveTradeTags = useTradingStore((state) => state.saveTradeTags);
  const skipTradeTag = useTradingStore((state) => state.skipTradeTag);

  const isModalOpen = propsIsOpen !== undefined ? propsIsOpen : storeIsOpen;
  const activeTrade = propsTrade !== undefined ? propsTrade : storeTrade;

  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTags, setCustomTags] = useState<string[]>([]);
  const [inputCustomTag, setInputCustomTag] = useState<string>('');

  // Sync state whenever activeTrade or modal open state changes
  useEffect(() => {
    if (isModalOpen && activeTrade) {
      const rawTags = activeTrade.tags && activeTrade.tags.length > 0
        ? [...activeTrade.tags]
        : [];
      const initialTags = Array.from(
        new Set(
          rawTags.map((t) => {
            const preset = PRESET_TRADE_TAGS.find((p) => p.toLowerCase() === t.toLowerCase());
            return preset ?? t;
          })
        )
      );
      setSelectedTags(initialTags);

      // Extract any custom tags not in preset list (case-insensitive)
      const nonPreset = initialTags.filter(
        (t) => !PRESET_TRADE_TAGS.some((p) => p.toLowerCase() === t.toLowerCase())
      );
      setCustomTags(nonPreset);
      setInputCustomTag('');
    } else {
      setSelectedTags([]);
      setCustomTags([]);
      setInputCustomTag('');
    }
  }, [activeTrade, isModalOpen]);

  // Bind Escape key and block global replay hotkeys while modal is open
  useEffect(() => {
    if (!isModalOpen || !activeTrade) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (propsOnSkip) {
          propsOnSkip();
        } else {
          skipTradeTag(activeTrade.id);
        }
        return;
      }

      const isBlockedGlobalKey =
        e.key === ' ' ||
        e.code === 'Space' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowLeft';

      if (isBlockedGlobalKey) {
        const target = e.target as HTMLElement | null;
        const isEditable =
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable);
        if (!isEditable) {
          e.preventDefault();
        }
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isModalOpen, activeTrade, propsOnSkip, skipTradeTag]);

  if (!isModalOpen || !activeTrade) {
    return null;
  }

  const isLong = activeTrade.side === 'long';
  const isProfit = activeTrade.pnl >= 0;

  const handleToggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const resolveCanonicalTag = (raw: string): string => {
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    const matchedPreset = PRESET_TRADE_TAGS.find((t) => t.toLowerCase() === lower);
    if (matchedPreset) return matchedPreset;
    const matchedCustom = customTags.find((t) => t.toLowerCase() === lower);
    if (matchedCustom) return matchedCustom;
    return trimmed;
  };

  const handleAddCustomTag = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputCustomTag.trim();
    if (!trimmed) return;

    const canonical = resolveCanonicalTag(trimmed);
    const lower = canonical.toLowerCase();

    if (
      !PRESET_TRADE_TAGS.some((t) => t.toLowerCase() === lower) &&
      !customTags.some((t) => t.toLowerCase() === lower)
    ) {
      setCustomTags((prev) => [...prev, canonical]);
    }
    if (!selectedTags.some((t) => t.toLowerCase() === lower)) {
      setSelectedTags((prev) => [...prev, canonical]);
    }
    setInputCustomTag('');
  };

  const handleKeyDownInput = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || (e as any).isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddCustomTag();
    }
  };

  const handleConfirm = () => {
    let finalTags = [...selectedTags];
    const pendingCustom = inputCustomTag.trim();
    if (pendingCustom) {
      const canonical = resolveCanonicalTag(pendingCustom);
      const lower = canonical.toLowerCase();
      if (!finalTags.some((t) => t.toLowerCase() === lower)) {
        finalTags = [...finalTags, canonical];
      }
      setInputCustomTag('');
    }
    if (propsOnConfirm) {
      propsOnConfirm(finalTags);
    } else if (activeTrade) {
      saveTradeTags(activeTrade.id, finalTags);
    }
  };

  const handleSkip = () => {
    if (propsOnSkip) {
      propsOnSkip();
    } else if (activeTrade) {
      skipTradeTag(activeTrade.id);
    }
  };

  return (
    <div
      data-testid="trade-tag-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tag-modal-title"
    >
      <div className="bg-white dark:bg-[#1e222d] border border-[#e0e3eb] dark:border-[#363a45] rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col text-[#131722] dark:text-[#d1d4dc] transition-all">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#e0e3eb] dark:border-[#363a45] flex items-center justify-between bg-[#f8f9fd] dark:bg-[#2a2e39]/50">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-[#2962ff]/10 text-[#2962ff]">
              <Tag size={16} />
            </span>
            <div>
              <h3 id="tag-modal-title" className="font-bold text-sm text-[#131722] dark:text-white">
                交易分类标签选择
              </h3>
              <p className="text-[11px] text-[#787b86]">
                {autoRandomAfterTrade
                  ? '检测到刚平仓的交易，完成分类后将自动切换随机新 K 线'
                  : '检测到刚平仓的交易，请选择分类标签后继续推进 K 线'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            className="p-1 text-[#787b86] hover:text-[#131722] dark:hover:text-white rounded-md hover:bg-[#e0e3eb] dark:hover:bg-[#363a45] transition-colors cursor-pointer"
            title="跳过 (Esc)"
          >
            <X size={16} />
          </button>
        </div>

        {/* Trade Summary Card */}
        <div className="p-4 border-b border-[#f0f3fa] dark:border-[#2a2e39] bg-white dark:bg-[#1e222d]">
          <div className="flex items-center justify-between p-3 rounded-lg bg-[#f8f9fd] dark:bg-[#2a2e39]/40 border border-[#e0e3eb] dark:border-[#363a45]/60 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold font-mono text-sm text-[#131722] dark:text-white">
                {activeTrade.symbol}
              </span>
              <span
                className={`px-2 py-0.5 rounded font-bold text-[10px] flex items-center gap-1 ${
                  isLong
                    ? 'bg-[#e8f5e9] text-[#089981] dark:bg-[#089981]/20'
                    : 'bg-[#ffebee] text-[#f23645] dark:bg-[#f23645]/20'
                }`}
              >
                {isLong ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {isLong ? '做多 LONG' : '做空 SHORT'}
              </span>
            </div>

            <div className="flex items-center gap-2 font-mono">
              <span className="text-[#787b86]">{formatSymbolPrice(activeTrade.entryPrice, activeTrade.symbol)}</span>
              <ArrowRight size={12} className="text-[#787b86]" />
              <span className="font-semibold text-[#131722] dark:text-white">
                {formatSymbolPrice(activeTrade.exitPrice, activeTrade.symbol)}
              </span>
            </div>

            <div
              className={`font-bold font-mono text-xs ${
                isProfit ? 'text-[#089981]' : 'text-[#f23645]'
              }`}
            >
              {isProfit ? '+' : ''}${activeTrade.pnl.toFixed(2)} ({isProfit ? '+' : ''}
              {activeTrade.pnlPercent.toFixed(2)}%)
              {activeTrade.netR !== undefined && (
                <span className="ml-1.5 opacity-90">
                  [{activeTrade.netR >= 0 ? '+' : ''}{activeTrade.netR} R]
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Tag Selection Content */}
        <div className="p-5 flex flex-col gap-4">
          {/* Preset Tags Pills */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-[#131722] dark:text-[#d1d4dc]">
                预设标签 (多选/单选)
              </label>
              <span className="text-[11px] text-[#787b86]">
                已选 {selectedTags.length} 个标签
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {PRESET_TAG_ROWS.map((row, rowIndex) => (
                <div key={rowIndex} className="grid grid-cols-4 gap-2">
                  {row.map((tag) => {
                    const isSelected = selectedTags.includes(tag);
                    const desc = TAG_DESCRIPTIONS[tag] || tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`tag-pill-${tag}`}
                        onClick={() => handleToggleTag(tag)}
                        title={desc}
                        className={`h-9 px-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1 border cursor-pointer select-none active:scale-95 ${
                          isSelected
                            ? 'bg-[#2962ff] text-white border-[#2962ff] shadow-sm'
                            : 'bg-[#f0f3fa] dark:bg-[#2a2e39] text-[#131722] dark:text-[#d1d4dc] border-[#e0e3eb] dark:border-[#434651] hover:border-[#2962ff]/50 hover:bg-[#e8ebf2] dark:hover:bg-[#363a45]'
                        }`}
                      >
                        {isSelected && <Check size={13} className="stroke-[3]" />}
                        <span>{tag}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* Custom Tags Section */}
          <div className="pt-2 border-t border-[#f0f3fa] dark:border-[#2a2e39]">
            <label className="text-xs font-semibold text-[#131722] dark:text-[#d1d4dc] block mb-2">
              自定义标签
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                    type="text"
                  data-testid="custom-tag-input"
                  value={inputCustomTag}
                  onChange={(e) => setInputCustomTag(e.target.value)}
                  onKeyDown={handleKeyDownInput}
                  placeholder="输入自定义标签后回车添加 (如: BO, PB, MTR)..."
                  className="w-full bg-[#f8f9fd] dark:bg-[#2a2e39] border border-[#e0e3eb] dark:border-[#434651] rounded-lg px-3 py-1.5 text-xs text-[#131722] dark:text-white placeholder-[#787b86] outline-none focus:border-[#2962ff] focus:ring-1 focus:ring-[#2962ff] transition-all"
                />
              </div>
              <button
                type="button"
                data-testid="custom-tag-add-btn"
                onClick={() => handleAddCustomTag()}
                disabled={!inputCustomTag.trim()}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all ${
                  inputCustomTag.trim()
                    ? 'bg-[#2962ff] text-white hover:bg-[#1e53e5] cursor-pointer active:scale-95'
                    : 'bg-[#f0f3fa] dark:bg-[#2a2e39] text-[#b2b5be] cursor-not-allowed border border-[#e0e3eb] dark:border-[#434651]'
                }`}
              >
                <Plus size={14} />
                <span>添加</span>
              </button>
            </div>

            {/* Added custom tags pills */}
            {customTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2.5">
                {customTags.map((tag) => {
                  const isSelected = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      data-testid={`custom-tag-pill-${tag}`}
                      onClick={() => handleToggleTag(tag)}
                      className={`h-7 px-2.5 rounded-md text-xs font-bold transition-all flex items-center gap-1 border cursor-pointer select-none ${
                        isSelected
                          ? 'bg-[#2962ff] text-white border-[#2962ff]'
                          : 'bg-[#f0f3fa] dark:bg-[#2a2e39] text-[#50535e] dark:text-[#d1d4dc] border-[#e0e3eb] dark:border-[#434651]'
                      }`}
                    >
                      {isSelected && <Check size={11} className="stroke-[3]" />}
                      <span>{tag}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Active selection preview */}
          {selectedTags.length > 0 && (
            <div className="p-2.5 rounded-lg bg-[#eef3fd] dark:bg-[#2962ff]/10 border border-[#2962ff]/20 text-xs flex items-center gap-2">
              <span className="text-[#2962ff] font-bold">已选:</span>
              <div className="flex flex-wrap gap-1">
                {selectedTags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded-md bg-[#2962ff] text-white font-bold text-[10px]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 border-t border-[#e0e3eb] dark:border-[#363a45] bg-[#f8f9fd] dark:bg-[#2a2e39]/50 flex items-center justify-between">
          <button
            type="button"
            data-testid="tag-modal-skip-btn"
            onClick={handleSkip}
            className="px-4 py-2 rounded-lg text-xs font-bold text-[#50535e] dark:text-[#d1d4dc] hover:bg-[#e0e3eb] dark:hover:bg-[#363a45] transition-colors cursor-pointer"
          >
            跳过 (Skip)
          </button>

          <button
            type="button"
            data-testid="tag-modal-confirm-btn"
            onClick={handleConfirm}
            className="px-5 py-2 rounded-lg text-xs font-bold bg-[#2962ff] hover:bg-[#1e53e5] text-white transition-all shadow-sm active:scale-95 flex items-center gap-1.5 cursor-pointer"
          >
            <Check size={14} className="stroke-[2.5]" />
            <span>{autoRandomAfterTrade ? '确认并换新图 (Random Chart)' : '确认并继续 (Next Bar)'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
