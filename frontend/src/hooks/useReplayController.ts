import { useCallback, useEffect, useRef } from 'react';
import type { BarData } from '../services/api';
import { replayStore, useReplayStore } from '../stores/replayStore';
import { tradingStore } from '../stores/tradingStore';
import { useReplayKeyboard } from './useReplayKeyboard';

export interface UseReplayControllerOptions {
  bars: BarData[];
  onClearContextMenu?: () => void;
  enabled?: boolean;
  onStepChange?: (index: number) => void;
  onInterceptPause?: () => void;
  autoRandomAfterTrade?: boolean;
  pendingAutoRandomRef?: React.MutableRefObject<boolean>;
  onAutoRandomAfterTrade?: () => void;
  isFastForwarding?: boolean;
  isFastForwardingRef?: React.MutableRefObject<boolean>;
}

export interface UseReplayControllerResult {
  isReplayActive: boolean;
  isJumpMode: boolean;
  handleToggleReplay: () => void;
  handleStepBackward: () => void;
  handleStepForward: () => void;
}

/**
 * Encapsulates replay control actions, step forward/backward, keyboard shortcuts integration,
 * and step interceptor for unclassified closed trades.
 */
export function useReplayController(options: UseReplayControllerOptions): UseReplayControllerResult {
  const {
    bars,
    onClearContextMenu,
    enabled = true,
    onStepChange,
    onInterceptPause,
    autoRandomAfterTrade = false,
    pendingAutoRandomRef,
    onAutoRandomAfterTrade,
    isFastForwarding = false,
    isFastForwardingRef,
  } = options;

  const replayState = useReplayStore();
  const { isReplayActive, isJumpMode } = replayState;

  // Global hotkeys for replay (Space, ArrowRight/F, ArrowLeft, Esc)
  useReplayKeyboard({
    store: replayStore,
    enabled: enabled && isReplayActive && !isFastForwarding,
    onStepChange,
  });

  const onStepChangeRef = useRef(onStepChange);
  onStepChangeRef.current = onStepChange;
  const onInterceptPauseRef = useRef(onInterceptPause);
  onInterceptPauseRef.current = onInterceptPause;
  const autoRandomAfterTradeRef = useRef(autoRandomAfterTrade);
  autoRandomAfterTradeRef.current = autoRandomAfterTrade;
  const onAutoRandomAfterTradeRef = useRef(onAutoRandomAfterTrade);
  onAutoRandomAfterTradeRef.current = onAutoRandomAfterTrade;

  // Intercept Next Bar (stepForward) if there is an unclassified closed trade or pending auto-random switch
  useEffect(() => {
    replayStore.setStepInterceptor((proceed) => {
      if (isFastForwardingRef?.current) {
        return true;
      }

      const runAfterModal = () => {
        if (autoRandomAfterTradeRef.current) {
          const nextUnclassified = tradingStore.peekNextUnclassifiedTrade();
          if (nextUnclassified) {
            tradingStore.openTagModalForTrade(nextUnclassified, runAfterModal);
            return;
          }
          if (pendingAutoRandomRef) {
            pendingAutoRandomRef.current = false;
          }
          onAutoRandomAfterTradeRef.current?.();
          return;
        }
        proceed();
        onStepChangeRef.current?.(replayStore.getState().currentIndex);
      };

      const unclassified = tradingStore.peekNextUnclassifiedTrade();
      if (unclassified) {
        onInterceptPauseRef.current?.();
        tradingStore.openTagModalForTrade(unclassified, runAfterModal);
        return true;
      }

      if (autoRandomAfterTradeRef.current && pendingAutoRandomRef?.current) {
        pendingAutoRandomRef.current = false;
        onAutoRandomAfterTradeRef.current?.();
        return true;
      }

      return false;
    });

    return () => {
      replayStore.setStepInterceptor(null);
    };
  }, [isFastForwardingRef, pendingAutoRandomRef]);

  const handleToggleReplay = useCallback(() => {
    if (isFastForwardingRef?.current) return;
    const state = replayStore.getState();
    if (state.isReplayActive) {
      replayStore.exitReplay();
    } else {
      const sourceBars = state.allBars.length > 0 ? state.allBars : bars;
      if (sourceBars.length > 0) {
        const cut = Math.min(201, sourceBars.length);
        replayStore.initialize(sourceBars, cut);
        replayStore.setJumpMode(true);
      }
    }
  }, [bars, isFastForwardingRef]);

  const handleStepBackward = useCallback(() => {
    if (isFastForwardingRef?.current) return;
    onClearContextMenu?.();
    const state = replayStore.getState();
    const sourceBars = state.allBars.length > 0 ? state.allBars : bars;
    if (!state.isReplayActive && sourceBars.length > 1) {
      replayStore.initialize(sourceBars, sourceBars.length - 1);
      onStepChange?.(replayStore.getState().currentIndex);
    } else if (state.isReplayActive) {
      const stepped = replayStore.stepBackward();
      if (stepped !== null) {
        onStepChange?.(replayStore.getState().currentIndex);
      }
    }
  }, [bars, onClearContextMenu, onStepChange, isFastForwardingRef]);

  const handleStepForward = useCallback(() => {
    if (isFastForwardingRef?.current) return;
    onClearContextMenu?.();
    const state = replayStore.getState();
    const sourceBars = state.allBars.length > 0 ? state.allBars : bars;
    let stepped: BarData | null = null;
    if (state.isReplayActive) {
      stepped = replayStore.stepForward();
    } else if (sourceBars.length > 1) {
      replayStore.initialize(sourceBars, sourceBars.length - 1);
      stepped = replayStore.stepForward();
    }
    if (stepped !== null) {
      onStepChange?.(replayStore.getState().currentIndex);
    }
  }, [bars, onClearContextMenu, onStepChange, isFastForwardingRef]);

  return {
    isReplayActive,
    isJumpMode,
    handleToggleReplay,
    handleStepBackward,
    handleStepForward,
  };
}
