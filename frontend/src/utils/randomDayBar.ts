import type { BarData } from '../services/api';

export interface FindRandomDaySixthBarOptions {
  /** Minimum number of bars required before and including the selected 6th bar (default: 6). */
  minHistoryBars?: number;
  /** Preferred minimum number of future bars after the selected 6th bar (default: 50). */
  minFutureBars?: number;
}

const SECONDS_PER_DAY = 86400;

function getUtcDayIndex(timestampSec: number): number {
  return Math.floor(timestampSec / SECONDS_PER_DAY);
}

/**
 * Merges `before` and `after` bar arrays, deduplicating by `time` and sorting ascending.
 */
export function mergeAndDedupeBars(beforeBars: BarData[], afterBars: BarData[]): BarData[] {
  if (beforeBars.length === 0 && afterBars.length === 0) return [];
  const byTime = new Map<number, BarData>();
  for (const bar of beforeBars) {
    byTime.set(bar.time, bar);
  }
  for (const bar of afterBars) {
    if (!byTime.has(bar.time)) {
      byTime.set(bar.time, bar);
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/**
 * Finds the timestamp of the 6th bar (index `dayStartIdx + 5`) of a randomly chosen trading day
 * within `bars` for intraday timeframes (`expectedIntervalSec < 86400`).
 *
 * Day/session start detection:
 * - Priority 1 (Cross-day / session gap): Any bar where `bars[i].time - bars[i - 1].time > expectedIntervalSec * 1.5`
 *   is treated as bar #1 of the new trading day/session.
 * - Priority 2 (Continuous 24/7 markets with no gaps): If no gap exists in `bars`, UTC calendar day
 *   boundaries (`YYYY-MM-DD` change) are treated as bar #1 of the day.
 *
 * Returns `null` for daily+ timeframes (`expectedIntervalSec >= 86400`) or when no valid 6th bar exists.
 */
export function findRandomDaySixthBar(
  bars: BarData[],
  expectedIntervalSec: number,
  options?: FindRandomDaySixthBarOptions
): number | null {
  if (!Array.isArray(bars) || bars.length < 6) return null;
  if (!Number.isFinite(expectedIntervalSec) || expectedIntervalSec <= 0 || expectedIntervalSec >= SECONDS_PER_DAY) {
    return null;
  }

  const gapThreshold = expectedIntervalSec * 1.5;
  const gapStarts: number[] = [];
  const utcDayStarts: number[] = [];

  for (let i = 1; i < bars.length; i++) {
    const dt = bars[i].time - bars[i - 1].time;
    if (dt > gapThreshold) {
      gapStarts.push(i);
    }
    if (getUtcDayIndex(bars[i].time) !== getUtcDayIndex(bars[i - 1].time)) {
      utcDayStarts.push(i);
    }
  }

  const useGapMode = gapStarts.length > 0;
  const dayStarts = useGapMode ? gapStarts : utcDayStarts;
  if (dayStarts.length === 0) return null;

  const minHistoryIndex = Math.max(5, (options?.minHistoryBars ?? 6) - 1);
  const preferredFutureBars = Math.max(0, options?.minFutureBars ?? 50);

  const collectValidSixthIndices = (minFuture: number): number[] => {
    const valid: number[] = [];
    for (const startIdx of dayStarts) {
      const sixthIdx = startIdx + 5;
      if (sixthIdx < minHistoryIndex || sixthIdx >= bars.length) continue;
      if (bars.length - 1 - sixthIdx < minFuture) continue;

      let sameSession = true;
      const startDay = getUtcDayIndex(bars[startIdx].time);
      for (let k = startIdx + 1; k <= sixthIdx; k++) {
        if (bars[k].time - bars[k - 1].time > gapThreshold) {
          sameSession = false;
          break;
        }
        if (!useGapMode && getUtcDayIndex(bars[k].time) !== startDay) {
          sameSession = false;
          break;
        }
      }

      if (sameSession) {
        valid.push(sixthIdx);
      }
    }
    return valid;
  };

  let candidates = collectValidSixthIndices(preferredFutureBars);
  if (candidates.length === 0 && preferredFutureBars > 1) {
    candidates = collectValidSixthIndices(1);
  }
  if (candidates.length === 0 && preferredFutureBars > 0) {
    candidates = collectValidSixthIndices(0);
  }
  if (candidates.length === 0) return null;

  const chosenSixthIdx = candidates[Math.floor(Math.random() * candidates.length)];
  return bars[chosenSixthIdx].time;
}
