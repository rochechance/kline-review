import React, { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Mic, Square, Check, X, AlertCircle, Edit3, Loader2 } from 'lucide-react';
import { useVoiceRecognition, isSecureEnvironment } from './useVoiceRecognition';
import { DrawingItem } from '../../utils/vectorSerializer';

export interface VoiceMemoPluginProps {
  onAddDrawing?: (drawing: DrawingItem) => void;
  visibleBars?: Array<{ time: number; open?: number; high?: number; low?: number; close?: number }>;
  currentPrice?: number;
  theme?: 'light' | 'dark';
  className?: string;
  position?: 'bottom-left' | 'toolbar' | 'custom';
  testId?: string;
}

export const VoiceMemoPlugin: React.FC<VoiceMemoPluginProps> = ({
  onAddDrawing,
  visibleBars = [],
  currentPrice = 0,
  theme = 'light',
  className = '',
  position = 'bottom-left',
  testId,
}) => {
  const isDark = theme === 'dark';
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [manualText, setManualText] = useState('');
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const closeManualModal = useCallback(() => {
    setIsManualModalOpen(false);
    setManualText('');
  }, []);

  // Close manual input modal on Escape (with IME composing guard)
  useEffect(() => {
    if (!isManualModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeManualModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isManualModalOpen, closeManualModal]);

  const showToast = useCallback((msg: string, durationMs = 3500) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  const createTextAnnotation = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        showToast('未检测到有效语音内容');
        return;
      }

      // Calculate placement: Latest visible bar or center
      let targetTime: number;
      let targetBarIndex = 1;

      if (visibleBars && visibleBars.length > 0) {
        targetBarIndex = visibleBars.length;
        const latestBar = visibleBars[visibleBars.length - 1];
        targetTime = latestBar.time;
      } else {
        targetTime = Math.floor(Date.now() / 1000);
      }

      // Calculate price: Current price or midpoint of visible bars
      let targetPrice = currentPrice;
      if (!targetPrice || targetPrice <= 0) {
        if (visibleBars && visibleBars.length > 0) {
          const latestBar = visibleBars[visibleBars.length - 1];
          targetPrice = latestBar.close ?? latestBar.open ?? 0;
          if (targetPrice <= 0) {
            const highs = visibleBars.map((b) => b.high ?? b.close ?? 0).filter((p) => p > 0);
            const lows = visibleBars.map((b) => b.low ?? b.close ?? 0).filter((p) => p > 0);
            if (highs.length > 0 && lows.length > 0) {
              targetPrice = (Math.max(...highs) + Math.min(...lows)) / 2;
            }
          }
        }
      }
      if (!targetPrice || targetPrice <= 0) {
        targetPrice = 100;
      }

      const newId = `d_voice_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const drawing: DrawingItem = {
        id: newId,
        type: 'text',
        points: [{ time: targetTime, price: targetPrice }],
        properties: {
          text: trimmed,
          color: isDark ? '#d1d4dc' : '#131722',
          fontSize: 12,
        },
        createdBarIndex: targetBarIndex,
        createdTime: targetTime,
      };

      if (onAddDrawing) {
        onAddDrawing(drawing);
      }

      showToast(`已生成复盘笔记：“${trimmed.length > 15 ? trimmed.substring(0, 15) + '...' : trimmed}”，可在图表上自由拖拽`);
    },
    [visibleBars, currentPrice, isDark, onAddDrawing, showToast]
  );

  const {
    isSupported,
    status,
    transcript,
    interimTranscript,
    startListening,
    stopListening,
    resetTranscript,
  } = useVoiceRecognition({
    lang: 'zh-CN',
    continuous: true,
    interimResults: true,
    onError: (err) => {
      const cleaned = err.replace(/[。，,.;；!！]+$/u, '');
      const msg = cleaned.includes('手动输入') ? cleaned : `${cleaned}，已为您切换至手动输入`;
      showToast(msg, 5000);
      setIsManualModalOpen(true);
    },
    onEnd: (finalTranscript) => {
      if (finalTranscript) {
        createTextAnnotation(finalTranscript);
      }
      resetTranscript();
    },
  });

  const handleToggleListening = () => {
    if (status === 'listening') {
      // Stop gracefully; final transcript will be committed in onEnd without truncating tail words
      stopListening(false);
    } else if (status === 'idle') {
      if (!isSupported) {
        const isNotSecure = typeof window !== 'undefined' && !isSecureEnvironment();
        if (isNotSecure) {
          showToast('语音识别需要 HTTPS 安全环境，请通过 https:// 访问或在 Chrome 中将该 IP 添加至安全白名单；已为您自动切换至手动输入', 5000);
        } else {
          showToast('当前浏览器不支持语音识别，已打开手动输入');
        }
        setIsManualModalOpen(true);
        return;
      }
      const success = startListening();
      if (!success) {
        setIsManualModalOpen(true);
      }
    }
  };

  const handleCancelListening = () => {
    stopListening(true);
    resetTranscript();
    showToast('已取消语音录音');
  };

  const handleCommitListening = () => {
    stopListening(false);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (manualText.trim()) {
      createTextAnnotation(manualText.trim());
      closeManualModal();
    }
  };

  const isToolbar = position === 'toolbar';

  // Position classes
  const positionClass =
    position === 'bottom-left'
      ? 'absolute bottom-4 left-3 z-30'
      : position === 'toolbar'
      ? 'relative'
      : '';

  const isListening = status === 'listening';
  const isProcessing = status === 'processing';
  const currentSpokenText = (transcript + (interimTranscript ? ` ${interimTranscript}` : '')).trim();
  const portalTarget = typeof document !== 'undefined' ? document.body : null;

  const toastNode = toastMessage ? (
    <div
      data-testid="voice-memo-toast"
      className="fixed bottom-6 left-16 mb-2 whitespace-nowrap bg-[#131722]/90 dark:bg-[#2a2e39]/95 text-white text-xs px-3 py-1.5 rounded-lg shadow-xl border border-[#363a45] flex items-center gap-1.5 pointer-events-none animate-fade-in z-[110]"
    >
      <span>🎙️</span>
      <span>{toastMessage}</span>
    </div>
  ) : null;

  const popoverNode = isListening ? (
    <div
      data-testid="voice-memo-popover"
      className={`fixed ${
        isToolbar ? 'left-14 bottom-10' : 'bottom-16 left-4'
      } w-72 p-3 rounded-xl shadow-2xl border transition-all z-[100] select-none ${
        isDark ? 'bg-[#1e222d] border-[#2a2e39] text-white' : 'bg-white border-[#e0e3eb] text-[#131722]'
      }`}
    >
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-200 dark:border-gray-800">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
          <span className="text-xs font-bold text-red-500">正在聆听复盘想法...</span>
        </div>
        <button
          type="button"
          onClick={handleCancelListening}
          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
          title="取消录音"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div
        data-testid="voice-memo-transcript"
        className="text-xs min-h-[48px] max-h-32 overflow-y-auto px-2 py-1.5 rounded bg-gray-50 dark:bg-[#000000] border border-gray-200 dark:border-gray-800 italic break-words text-gray-700 dark:text-gray-200"
      >
        {currentSpokenText || '对着麦克风说话，如“这里出现看跌吞没形态，主力在此出货”...'}
      </div>

      <div className="flex items-center justify-end gap-2 mt-2 pt-2 border-t border-gray-100 dark:border-gray-800">
        <button
          type="button"
          data-testid="voice-memo-cancel-button"
          onClick={handleCancelListening}
          className="px-2.5 py-1 text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          取消
        </button>
        <button
          type="button"
          data-testid="voice-memo-commit-button"
          onClick={handleCommitListening}
          disabled={!currentSpokenText}
          className="px-3 py-1 bg-[#2962ff] hover:bg-[#1e4bd8] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-md flex items-center gap-1 shadow"
        >
          <Check className="w-3 h-3" />
          完成添加
        </button>
      </div>
    </div>
  ) : null;

  const manualModalNode = isManualModalOpen ? (
    <div
      data-testid="voice-memo-manual-modal"
      onClick={closeManualModal}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-sm rounded-xl shadow-2xl border p-4 ${
          isDark ? 'bg-[#1e222d] border-[#2a2e39] text-white' : 'bg-white border-[#e0e3eb] text-[#131722]'
        }`}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-1.5 font-bold text-sm">
            <span>📝</span>
            <span>添加复盘文字记事</span>
          </div>
          <button
            type="button"
            onClick={closeManualModal}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!isSupported && (
          <div className="flex items-start gap-1.5 p-2 mb-3 bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 rounded text-[11px]">
            <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            <span>
              {!isSecureEnvironment()
                ? '语音识别需要 HTTPS 安全环境，请通过 https:// 访问或在 Chrome 中将该 IP 添加至安全白名单；已为您自动切换至手动输入。'
                : '当前浏览器不支持原生语音识别，已为您自动切换到手动输入。'}
            </span>
          </div>
        )}

        <form onSubmit={handleManualSubmit}>
          <textarea
            data-testid="voice-memo-manual-input"
            autoFocus
            rows={3}
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            placeholder="输入对当前 K 线的想法和复盘观察..."
            className={`w-full p-2.5 text-xs rounded-lg border outline-none resize-none transition-colors ${
              isDark
                ? 'bg-[#000000] border-[#2a2e39] text-white focus:border-[#2962ff]'
                : 'bg-white border-[#cbd5e1] text-[#131722] focus:border-[#2962ff]'
            }`}
          />
          <div className="flex items-center justify-end gap-2 mt-3">
            <button
              type="button"
              onClick={closeManualModal}
              className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="voice-memo-manual-submit"
              disabled={!manualText.trim()}
              className="px-4 py-1.5 bg-[#2962ff] hover:bg-[#1e4bd8] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg shadow"
            >
              生成注释
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  return (
    <div className={`voice-memo-plugin select-none ${positionClass} ${className}`}>
      {/* Toast Notification rendered via Portal */}
      {portalTarget ? createPortal(toastNode, portalTarget) : toastNode}

      {/* Main Microphone Button */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          data-testid={testId || (isToolbar ? 'left-tool-voice-memo' : 'voice-memo-button')}
          onClick={handleToggleListening}
          disabled={isProcessing}
          aria-label={isListening ? '结束语音录音' : '开始语音复盘记事'}
          className={
            isToolbar
              ? `w-8 h-8 rounded flex items-center justify-center transition-all group relative ${
                  isListening
                    ? 'bg-red-500 text-white shadow-md shadow-red-500/30 animate-pulse border-2 border-red-400'
                    : isProcessing
                    ? 'bg-blue-600 text-white opacity-80 cursor-wait'
                    : isDark
                    ? 'hover:text-[#d1d4dc] hover:bg-[#1e222d] text-[#787b86]'
                    : 'hover:text-[#131722] hover:bg-[#f0f3fa] text-[#50535e]'
                }`
              : `flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-all shadow-md focus:outline-none ${
                  isListening
                    ? 'bg-red-500 text-white shadow-red-500/30 animate-pulse border-2 border-red-400'
                    : isProcessing
                    ? 'bg-blue-600 text-white opacity-80 cursor-wait'
                    : isDark
                    ? 'bg-[#1e222d] hover:bg-[#2a2e39] text-[#d1d4dc] hover:text-white border border-[#2a2e39]'
                    : 'bg-white hover:bg-[#f0f3fa] text-[#131722] hover:text-[#2962ff] border border-[#e0e3eb]'
                }`
          }
          title={
            isListening
              ? '录音中... 点击结束并生成注释'
              : isProcessing
              ? '正在识别语音并生成注释...'
              : '语音记录 (点击开始录音)'
          }
        >
          {isListening ? (
            <>
              {!isToolbar && <span className="w-2 h-2 rounded-full bg-white animate-ping mr-0.5" />}
              <Square className="w-3.5 h-3.5 fill-current" />
              <span className={isToolbar ? 'sr-only' : 'font-semibold text-[11px]'}>点击结束</span>
            </>
          ) : isProcessing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className={isToolbar ? 'sr-only' : 'text-[11px]'}>转文字中...</span>
            </>
          ) : (
            <>
              <Mic className="w-4 h-4 text-[#2962ff]" />
              <span className={isToolbar ? 'sr-only' : 'text-[11px]'}>语音记事</span>
            </>
          )}
        </button>

        {/* Small fallback/manual text button - only shown in bottom-left mode */}
        {!isToolbar && !isListening && (
          <button
            type="button"
            data-testid="voice-memo-manual-button"
            onClick={() => setIsManualModalOpen(true)}
            className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors text-[10px] ${
              isDark
                ? 'bg-[#1e222d] hover:bg-[#2a2e39] text-[#787b86] hover:text-[#d1d4dc] border border-[#2a2e39]'
                : 'bg-white hover:bg-[#f0f3fa] text-[#787b86] hover:text-[#131722] border border-[#e0e3eb]'
            }`}
            title="手动输入复盘文字记事"
          >
            <Edit3 className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Floating Live Speech Recognition Popover rendered via Portal */}
      {portalTarget ? createPortal(popoverNode, portalTarget) : popoverNode}

      {/* Manual Input Fallback Modal rendered via Portal */}
      {portalTarget ? createPortal(manualModalNode, portalTarget) : manualModalNode}
    </div>
  );
};
