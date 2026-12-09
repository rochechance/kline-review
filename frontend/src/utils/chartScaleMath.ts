export interface TimeBarLike {
  time: number;
}

export interface PriceBarLike {
  high: number;
  low: number;
}

export interface LogicalRange {
  from: number;
  to: number;
}

export interface InitialScaleMetrics {
  from: number;
  to: number;
  visibleCount: number;
  pricePerBar: number | null;
  initialSpan: number | null;
  initialMid: number | null;
}

export interface ZoomLogicalRangeParams {
  from: number;
  to: number;
  scaleFactor: number;
  chartWidth: number;
  minBarSpacing: number;
  maxBarSpacing: number;
  anchorX?: number;
  skipIfUnchanged?: boolean;
}

export interface ZoomLogicalRangeResult {
  from: number;
  to: number;
  oldVisibleBars: number;
  newVisibleBars: number;
  spacing: number;
}

/**
 * Converts a timestamp (integer or fractional sub-bar) to a continuous logical bar index.
 * Linearly interpolates between adjacent bars and extrapolates linearly past the first/last bar.
 */
export function timeToLogicalIndex(bars: ReadonlyArray<TimeBarLike>, time: number): number | null {
  if (!bars || bars.length === 0 || !Number.isFinite(time)) {
    return null;
  }

  const n = bars.length;
  if (n === 1) {
    return 0;
  }

  if (time <= bars[0].time) {
    const step = bars[1].time - bars[0].time;
    return step > 0 ? (time - bars[0].time) / step : 0;
  }

  if (time >= bars[n - 1].time) {
    const step = bars[n - 1].time - bars[n - 2].time;
    return step > 0 ? (n - 1) + (time - bars[n - 1].time) / step : n - 1;
  }

  let low = 0;
  let high = n - 2;
  let idx = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (bars[mid].time <= time) {
      idx = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const t0 = bars[idx].time;
  const t1 = bars[idx + 1].time;
  const frac = t1 > t0 ? (time - t0) / (t1 - t0) : 0;
  return idx + frac;
}

/**
 * Converts a continuous logical bar index back to a timestamp.
 * Exact inverse of `timeToLogicalIndex`.
 */
export function logicalIndexToTime(bars: ReadonlyArray<TimeBarLike>, logical: number): number | null {
  if (!bars || bars.length === 0 || !Number.isFinite(logical)) {
    return null;
  }

  const n = bars.length;
  if (n === 1) {
    return bars[0].time;
  }

  if (logical <= 0) {
    const step = bars[1].time - bars[0].time;
    return bars[0].time + logical * step;
  }

  if (logical >= n - 1) {
    const step = bars[n - 1].time - bars[n - 2].time;
    return bars[n - 1].time + (logical - (n - 1)) * step;
  }

  const idx = Math.floor(logical);
  const frac = logical - idx;
  const t0 = bars[idx].time;
  const t1 = bars[idx + 1].time;
  return t0 + (t1 - t0) * frac;
}

/**
 * Converts a possibly-fractional logical bar index into an X pixel coordinate
 * by querying only integer bar indices (avoiding Lightweight Charts' `0` return for non-integers).
 */
export function interpolateLogicalCoordinate(
  logical: number,
  getIntCoord: (index: number) => number | null,
  fallbackBarSpacing?: number
): number | null {
  if (!Number.isFinite(logical)) {
    return null;
  }

  const nearestInt = Math.round(logical);
  if (Math.abs(logical - nearestInt) < 1e-9) {
    const exact = getIntCoord(nearestInt);
    return exact !== null && typeof exact === 'number' && Number.isFinite(exact) ? exact : null;
  }

  const baseIdx = Math.floor(logical);
  const frac = logical - baseIdx;
  const x0 = getIntCoord(baseIdx);
  const x1 = getIntCoord(baseIdx + 1);
  const hasX0 = x0 !== null && typeof x0 === 'number' && Number.isFinite(x0);
  const hasX1 = x1 !== null && typeof x1 === 'number' && Number.isFinite(x1);

  if (hasX0 && hasX1) {
    return (x0 as number) + frac * ((x1 as number) - (x0 as number));
  }

  if (typeof fallbackBarSpacing === 'number' && Number.isFinite(fallbackBarSpacing) && fallbackBarSpacing > 0) {
    if (hasX0) {
      return (x0 as number) + frac * fallbackBarSpacing;
    }
    if (hasX1) {
      return (x1 as number) - (1 - frac) * fallbackBarSpacing;
    }
  }

  return null;
}

/**
 * Refines an integer logical index returned by Lightweight Charts `coordinateToLogical`
 * to a continuous sub-bar float logical index using adjacent integer bar coordinates.
 */
export function refineIntegerLogicalIndex(
  rawLogical: number,
  coordinate: number,
  getIntCoord: (index: number) => number | null
): number {
  if (!Number.isFinite(rawLogical) || !Number.isFinite(coordinate) || !Number.isInteger(rawLogical)) {
    return rawLogical;
  }

  const x0 = getIntCoord(rawLogical);
  const x1 = getIntCoord(rawLogical + 1);
  if (
    x0 !== null &&
    x1 !== null &&
    typeof x0 === 'number' &&
    typeof x1 === 'number' &&
    Number.isFinite(x0) &&
    Number.isFinite(x1)
  ) {
    const spacing = x1 - x0;
    if (Math.abs(spacing) > 1e-6) {
      const subOffset = (coordinate - x0) / spacing;
      if (Math.abs(subOffset) <= 1.0 + 1e-6) {
        return rawLogical + subOffset;
      }
    }
  }

  return rawLogical;
}

/**
 * Returns the initial visible logical range `{ from, to }` for a dataset of length `totalBars`.
 */
export function computeInitialVisibleRange(totalBars: number): LogicalRange {
  return {
    from: Math.max(0, totalBars - 100),
    to: totalBars + 4,
  };
}

/**
 * Computes initial vertical scale metrics (`pricePerBar`, `initialSpan`, `initialMid`)
 * aligned strictly to the actual initial visible range `{ from, to }`.
 */
export function computeInitialScaleMetrics(
  bars: ReadonlyArray<PriceBarLike>,
  chartWidth: number,
  minBarSpacing: number
): InitialScaleMetrics {
  const { from, to } = computeInitialVisibleRange(bars.length);
  const rawVisibleCount = Math.max(1, to - from + 1);

  let effectiveVisibleCount = rawVisibleCount;
  let visibleStartIdx = Math.max(0, Math.floor(from));

  if (chartWidth > 0 && minBarSpacing > 0 && chartWidth / rawVisibleCount < minBarSpacing) {
    effectiveVisibleCount = Math.max(1, chartWidth / minBarSpacing);
    visibleStartIdx = Math.max(0, Math.floor(to - effectiveVisibleCount + 1));
  }

  if (bars.length === 0) {
    return {
      from,
      to,
      visibleCount: effectiveVisibleCount,
      pricePerBar: null,
      initialSpan: null,
      initialMid: null,
    };
  }

  const sliceStart = Math.min(bars.length - 1, visibleStartIdx);
  let maxPrice = -Infinity;
  let minPrice = Infinity;
  for (let i = sliceStart; i < bars.length; i++) {
    const b = bars[i];
    if (b.high > maxPrice) maxPrice = b.high;
    if (b.low < minPrice) minPrice = b.low;
  }

  if (Number.isFinite(maxPrice) && Number.isFinite(minPrice)) {
    const initialMid = (maxPrice + minPrice) / 2;
    if (maxPrice > minPrice) {
      const initialSpan = maxPrice - minPrice;
      return {
        from,
        to,
        visibleCount: effectiveVisibleCount,
        pricePerBar: initialSpan / effectiveVisibleCount,
        initialSpan,
        initialMid,
      };
    }
    return {
      from,
      to,
      visibleCount: effectiveVisibleCount,
      pricePerBar: null,
      initialSpan: 0,
      initialMid,
    };
  }

  return {
    from,
    to,
    visibleCount: effectiveVisibleCount,
    pricePerBar: null,
    initialSpan: null,
    initialMid: null,
  };
}

/**
 * Computes a new `{ from, to }` visible logical range anchored around `anchorX`
 * using Lightweight Charts' inclusive `RangeImpl` count (`to - from + 1 = width / barSpacing`).
 */
export function computeZoomedLogicalRange(params: ZoomLogicalRangeParams): ZoomLogicalRangeResult | null {
  const {
    from,
    to,
    scaleFactor,
    chartWidth,
    minBarSpacing,
    maxBarSpacing,
    anchorX,
    skipIfUnchanged = true,
  } = params;

  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    !Number.isFinite(chartWidth) ||
    chartWidth <= 0 ||
    !Number.isFinite(minBarSpacing) ||
    minBarSpacing <= 0 ||
    !Number.isFinite(maxBarSpacing) ||
    maxBarSpacing < minBarSpacing
  ) {
    return null;
  }

  const oldVisibleBars = to - from + 1;
  if (oldVisibleBars <= 0 || !Number.isFinite(oldVisibleBars)) {
    return null;
  }

  const clampedScale = Math.max(0.1, Math.min(10.0, scaleFactor));
  const currentSpacing = chartWidth / oldVisibleBars;
  const nextSpacing = Math.max(minBarSpacing, Math.min(maxBarSpacing, currentSpacing * clampedScale));

  if (skipIfUnchanged && Math.abs(nextSpacing - currentSpacing) < 1e-4) {
    return null;
  }

  const minVisibleBars = Math.max(2, chartWidth / maxBarSpacing);
  const maxVisibleBars = Math.max(minVisibleBars, chartWidth / minBarSpacing);
  const rawVisibleBars = chartWidth / nextSpacing;
  const newVisibleBars = Math.max(minVisibleBars, Math.min(maxVisibleBars, rawVisibleBars));

  const clampedAnchorX =
    typeof anchorX === 'number' && Number.isFinite(anchorX)
      ? Math.max(0, Math.min(chartWidth, anchorX))
      : chartWidth * 0.5;
  const anchorRatio = clampedAnchorX / chartWidth;

  // Logical edges of [0, chartWidth] are [from - 0.5, to + 0.5]
  const anchorLogical = from - 0.5 + anchorRatio * oldVisibleBars;
  const newLeftEdge = anchorLogical - anchorRatio * newVisibleBars;
  const newFrom = newLeftEdge + 0.5;
  const newTo = newLeftEdge + newVisibleBars - 0.5;

  if (!Number.isFinite(newFrom) || !Number.isFinite(newTo) || newTo <= newFrom) {
    return null;
  }

  return {
    from: newFrom,
    to: newTo,
    oldVisibleBars,
    newVisibleBars,
    spacing: nextSpacing,
  };
}

/**
 * Computes the updated vertical center price so `anchorPrice` stays pinned at its screen Y
 * pixel when proportional 2D zoom scales the visible price span by `newVisibleBars / oldVisibleBars`.
 */
export function computeZoomAnchoredMidPrice(params: {
  oldMid: number;
  oldVisibleBars: number;
  newVisibleBars: number;
  anchorPrice: number | null;
}): number {
  const { oldMid, oldVisibleBars, newVisibleBars, anchorPrice } = params;
  if (
    anchorPrice === null ||
    !Number.isFinite(anchorPrice) ||
    !Number.isFinite(oldMid) ||
    oldVisibleBars <= 0 ||
    newVisibleBars <= 0
  ) {
    return oldMid;
  }

  const zoomRatio = newVisibleBars / oldVisibleBars;
  return anchorPrice - (anchorPrice - oldMid) * zoomRatio;
}

/**
 * Computes the visible logical range `{ from, to }` to clearly frame an exit bar
 * (plus entry-to-exit context when <= 180 bars apart) after fast-forwarding.
 */
export function computeExitFocusRange(params: {
  entryIdx: number;
  exitIdx: number;
  prevRange: LogicalRange | null;
  chartWidth: number;
  minBarSpacing: number;
}): LogicalRange {
  const { entryIdx, exitIdx, prevRange, chartWidth, minBarSpacing } = params;
  const to = exitIdx + 5;
  const defaultSpan = 204;
  const prevSpan =
    prevRange &&
    Number.isFinite(prevRange.from) &&
    Number.isFinite(prevRange.to) &&
    prevRange.to > prevRange.from
      ? prevRange.to - prevRange.from
      : defaultSpan;
  const baseSpan = Math.max(30, Math.min(300, prevSpan));

  let from: number;
  if (entryIdx >= 0 && entryIdx <= exitIdx && exitIdx - entryIdx <= 180) {
    const entryWithPad = Math.max(0, entryIdx - 12);
    const spanForTrade = to - entryWithPad;
    from = spanForTrade <= baseSpan ? Math.max(0, to - baseSpan) : entryWithPad;
  } else {
    from = Math.max(0, to - baseSpan);
  }

  if (chartWidth > 0 && minBarSpacing > 0) {
    const maxVisibleCount = Math.max(10, chartWidth / minBarSpacing);
    if (to - from + 1 > maxVisibleCount) {
      from = Math.max(0, to - maxVisibleCount + 1);
    }
  }

  return { from, to };
}
