import type { BarData } from '../services/api';

export interface FindRandomDaySixthBarOptions {

  minHistoryBars?: number;

  minFutureBars?: number;
}

const SECONDS_PER_DAY = 86400;

function getUtcDayIndex(timestampSec: number): number {
  return Math.floor(timestampSec / SECONDS_PER_DAY);
}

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
