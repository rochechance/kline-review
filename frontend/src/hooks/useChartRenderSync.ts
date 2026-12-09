import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { IChartApi } from 'lightweight-charts';

/**
 * Keeps DOM/SVG overlays synchronized with Lightweight Charts canvas paints in the exact same
 * animation frame by coalescing visible-range, vertical-scale, and resize updates into a
 * single microtask flushed synchronously before browser composite.
 */
export function useChartRenderSync(
  chart: IChartApi | null | undefined,
  elementRef: React.RefObject<Element>
): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let disposed = false;
    let microtaskPending = false;

    const flushUpdate = () => {
      if (disposed) return;
      try {
        flushSync(() => {
          setTick((t) => t + 1);
        });
      } catch {
        // Fallback when triggered re-entrantly inside an active React render/commit
        setTick((t) => t + 1);
      }
    };

    const scheduleSync = () => {
      if (disposed || microtaskPending) return;
      microtaskPending = true;
      queueMicrotask(() => {
        microtaskPending = false;
        flushUpdate();
      });
    };

    let unsubRange: (() => void) | null = null;
    if (chart) {
      try {
        chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleSync);
        unsubRange = () => {
          try {
            chart.timeScale().unsubscribeVisibleLogicalRangeChange(scheduleSync);
          } catch {
            // Ignored
          }
        };
      } catch {
        // Ignored if test mock lacks subscription
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('chart-vertical-change', scheduleSync);
    }

    let resizeObserver: ResizeObserver | null = null;
    if (elementRef.current && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleSync);
      resizeObserver.observe(elementRef.current);
    }

    return () => {
      disposed = true;
      unsubRange?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('chart-vertical-change', scheduleSync);
      }
      resizeObserver?.disconnect();
    };
  }, [chart, elementRef]);

  return tick;
}
