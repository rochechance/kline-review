import { useEffect, useRef } from 'react';
import { ReplayStore, replayStore as defaultReplayStore } from '../stores/replayStore';
import { tradingStore } from '../stores/tradingStore';

export interface UseReplayKeyboardOptions {
  store?: ReplayStore;
  enabled?: boolean;
  onStepChange?: (index: number) => void;
}

export function useReplayKeyboard(options: UseReplayKeyboardOptions = {}) {
  const { store = defaultReplayStore, enabled = true, onStepChange } = options;

  const onStepChangeRef = useRef(onStepChange);
  onStepChangeRef.current = onStepChange;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      // Don't intercept browser/OS shortcuts with Ctrl, Meta, or Alt modifiers
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      // Don't intercept when trade tag classification modal is open
      const tradingState = tradingStore.getState();
      if (tradingState.isTagModalOpen) {
        return;
      }

      // Don't intercept shortcuts when typing in text inputs or textareas
      const target = event.target as HTMLElement | null;
      const isTextInput =
        target &&
        ((target.tagName === 'INPUT' && !['button', 'checkbox', 'radio'].includes((target as HTMLInputElement).type)) ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (isTextInput) {
        return;
      }

      const state = store.getState();
      if (!state.isReplayActive) return;

      const isSpace = event.code === 'Space';
      const isStepForward = event.code === 'ArrowRight' || event.key.toLowerCase() === 'f';
      const isStepBackward = event.code === 'ArrowLeft';
      const isEscapeJump = event.code === 'Escape' && state.isJumpMode;

      if (!isSpace && !isStepForward && !isStepBackward && !isEscapeJump) {
        return;
      }

      // Blur buttons or selects only when an actual replay shortcut is pressed
      if (target && (target.tagName === 'BUTTON' || target.tagName === 'SELECT')) {
        target.blur?.();
      }

      if (isSpace) {
        if (target && target.getAttribute?.('role') === 'button') {
          return;
        }
        event.preventDefault();
        store.togglePlay();
      } else if (isStepForward) {
        event.preventDefault();
        const stepped = store.stepForward();
        if (stepped !== null) {
          onStepChangeRef.current?.(store.getState().currentIndex);
        }
      } else if (isStepBackward) {
        event.preventDefault();
        const stepped = store.stepBackward();
        if (stepped !== null) {
          onStepChangeRef.current?.(store.getState().currentIndex);
        }
      } else if (isEscapeJump) {
        event.preventDefault();
        store.setJumpMode(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [store, enabled]);
}
