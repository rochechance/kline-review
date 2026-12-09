import { BarData } from '../services/api';
import { DrawingItem } from './vectorSerializer';
import { ClosedTradeItem, TradeEvent, TradeEventAction, RiskPercentage } from '../stores/tradingStore';

export interface SvgReplayWindow {
  beforeCount: number;
  displayCount: number;
  afterCount: number;
  displayStartIndex: number;
  displayStartBarNumber?: number;
}

export interface SvgReplayData {
  schema: string;
  symbol: string;
  timeframe: string;
  trade?: ClosedTradeItem;
  bars: BarData[];
  drawings: DrawingItem[];
  replayWindow?: SvgReplayWindow;
}

/**
 * Extracts and parses embedded lossless replay data from an A4 Trade Review SVG.
 * Supports both CDATA and standard inner text formats.
 */
export function parseSvgReplayData(svgContent: string): SvgReplayData | null {
  if (!svgContent || typeof svgContent !== 'string') return null;

  // Regex to extract JSON content inside <script id="trade-replay-data">
  const cdataMatch =
    svgContent.match(/<script[^>]*id=["']trade-replay-data["'][^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/script>/i) ||
    svgContent.match(/<script[^>]*id=["']trade-replay-data["'][^>]*>([\s\S]*?)<\/script>/i);

  if (!cdataMatch || !cdataMatch[1]) {
    return null;
  }

  try {
    const rawJson = cdataMatch[1].trim();
    const parsed = JSON.parse(rawJson);

    if (!parsed.bars || !Array.isArray(parsed.bars) || parsed.bars.length === 0) {
      return null;
    }

    const normalizeBarTimeSec = (rawTime: any): number => {
      const n = Number(rawTime);
      if (!Number.isFinite(n)) return NaN;
      return Math.abs(n) > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
    };

    const reconstructedBars: BarData[] = parsed.bars
      .map((b: any) => {
        const rawVol = Number(b.v ?? b.volume ?? 100);
        return {
          time: normalizeBarTimeSec(b.t ?? b.time),
          open: Number(b.o ?? b.open),
          high: Number(b.h ?? b.high),
          low: Number(b.l ?? b.low),
          close: Number(b.c ?? b.close),
          volume: Number.isFinite(rawVol) ? rawVol : 100,
        };
      })
      .filter(
        (b: BarData) =>
          Number.isFinite(b.time) &&
          Number.isFinite(b.open) &&
          Number.isFinite(b.high) &&
          Number.isFinite(b.low) &&
          Number.isFinite(b.close) &&
          Number.isFinite(b.volume)
      );

    if (reconstructedBars.length === 0) {
      return null;
    }

    // Ensure sorted chronologically
    reconstructedBars.sort((a, b) => a.time - b.time);

    let replayWindow: SvgReplayWindow | undefined;
    if (parsed.replayWindow && typeof parsed.replayWindow === 'object') {
      const rw = parsed.replayWindow;
      const rawBefore = Number(rw.beforeCount ?? rw.displayStartIndex ?? 0);
      const beforeCount = Number.isFinite(rawBefore)
        ? Math.max(0, Math.min(reconstructedBars.length, Math.floor(rawBefore)))
        : 0;
      const remaining = Math.max(0, reconstructedBars.length - beforeCount);
      const rawDisplay = Number(rw.displayCount ?? remaining);
      const displayCount = Number.isFinite(rawDisplay)
        ? Math.max(1, Math.min(remaining || reconstructedBars.length, Math.floor(rawDisplay)))
        : remaining;
      const afterCount = Math.max(0, reconstructedBars.length - beforeCount - displayCount);
      const rawStartBarNum = Number(rw.displayStartBarNumber);
      replayWindow = {
        beforeCount,
        displayCount,
        afterCount,
        displayStartIndex: beforeCount,
        ...(Number.isFinite(rawStartBarNum) ? { displayStartBarNumber: rawStartBarNum } : {}),
      };
    }

    const beforeOffset = replayWindow ? replayWindow.beforeCount : 0;
    const displayStartBarNumber = replayWindow?.displayStartBarNumber;

    const reconstructedDrawings: DrawingItem[] = Array.isArray(parsed.drawings)
      ? parsed.drawings.map((d: any, idx: number) => {
          const normalizedCreatedTime =
            d.createdTime !== undefined && Number.isFinite(Number(d.createdTime))
              ? normalizeBarTimeSec(d.createdTime)
              : undefined;
          let resolvedCreatedBarIndex =
            d.createdBarIndex !== undefined && Number.isFinite(Number(d.createdBarIndex))
              ? Number(d.createdBarIndex)
              : undefined;

          if (beforeOffset > 0) {
            if (normalizedCreatedTime !== undefined && Number.isFinite(normalizedCreatedTime)) {
              const matchedIdx = reconstructedBars.findIndex((b) => b.time >= normalizedCreatedTime);
              if (matchedIdx >= 0) {
                resolvedCreatedBarIndex = matchedIdx + 1;
              }
            } else if (
              resolvedCreatedBarIndex !== undefined &&
              displayStartBarNumber !== undefined &&
              Number.isFinite(displayStartBarNumber)
            ) {
              resolvedCreatedBarIndex = Math.max(
                1,
                Math.min(
                  reconstructedBars.length,
                  beforeOffset + (resolvedCreatedBarIndex - displayStartBarNumber) + 1
                )
              );
            } else if (resolvedCreatedBarIndex !== undefined) {
              resolvedCreatedBarIndex = Math.max(
                1,
                Math.min(reconstructedBars.length, beforeOffset + resolvedCreatedBarIndex)
              );
            }
          }

          return {
            id: d.id || `imported_d_${idx}_${Date.now()}`,
            type: d.type,
            points: Array.isArray(d.points)
              ? d.points
                  .map((p: any) => ({ time: normalizeBarTimeSec(p.time), price: Number(p.price) }))
                  .filter((p: { time: number; price: number }) => Number.isFinite(p.time) && Number.isFinite(p.price))
              : [],
            properties: d.properties || {},
            createdBarIndex: resolvedCreatedBarIndex,
            createdTime: normalizedCreatedTime,
          };
        })
      : [];

    const symbol =
      parsed.instrument?.symbol ||
      parsed.trade?.symbol ||
      parsed.symbol ||
      'BTCUSDT';
    const timeframe =
      parsed.instrument?.timeframe ||
      parsed.timeframe ||
      '5m';

    let normalizedTrade: ClosedTradeItem | undefined = undefined;
    if (parsed.trade && typeof parsed.trade === 'object') {
      const raw = parsed.trade;
      const rawSide = String(raw.side || 'long').trim().toLowerCase();
      const side: 'long' | 'short' =
        rawSide === 'short' || rawSide === 'sell' || rawSide === '空' || rawSide === '做空'
          ? 'short'
          : 'long';
      const safeFinite = (v: any, fallback: number): number => {
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;
      };
      const safeOptionalFinite = (v: any): number | undefined => {
        if (v === undefined || v === null || v === '') return undefined;
        const n = Number(v);
        return Number.isFinite(n) ? n : undefined;
      };
      const entryPrice = safeFinite(raw.entryPrice ?? raw.entry_price, reconstructedBars[0]?.close ?? 0);
      const exitPrice = safeFinite(raw.exitPrice ?? raw.actualExitPrice ?? raw.exit_price, entryPrice);
      const units = Math.max(0.0001, safeFinite(raw.units, 1));
      const firstBarMs = reconstructedBars[0] ? reconstructedBars[0].time * 1000 : Date.now();
      const lastBarMs = reconstructedBars[reconstructedBars.length - 1]
        ? reconstructedBars[reconstructedBars.length - 1].time * 1000
        : firstBarMs;
      const toMs = (v: any, fallback: number) => {
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) return fallback;
        return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
      };

      const rawEventsSource = Array.isArray(parsed.events)
        ? parsed.events
        : Array.isArray(raw.events)
        ? raw.events
        : [];
      const reconstructedEvents: TradeEvent[] = rawEventsSource
        .filter((ev: any) => ev && typeof ev === 'object' && typeof ev.action === 'string')
        .map((ev: any) => {
          const evPrice = safeOptionalFinite(ev.price);
          const evOldPrice = safeOptionalFinite(ev.oldPrice ?? ev.old_price);
          const evNewPrice = safeOptionalFinite(ev.newPrice ?? ev.new_price);
          const evUnits = safeOptionalFinite(ev.units);
          const evRiskPct = safeOptionalFinite(ev.riskPercentage ?? ev.risk_percentage);
          return {
            timestamp: toMs(ev.timestamp ?? ev.time, firstBarMs),
            action: ev.action as TradeEventAction,
            ...(evPrice !== undefined ? { price: evPrice } : {}),
            ...(evOldPrice !== undefined ? { oldPrice: evOldPrice } : {}),
            ...(evNewPrice !== undefined ? { newPrice: evNewPrice } : {}),
            ...(evUnits !== undefined ? { units: evUnits } : {}),
            ...(evRiskPct !== undefined ? { riskPercentage: evRiskPct } : {}),
            ...(ev.note ? { note: String(ev.note) } : {}),
          };
        });

      const rawRiskPct = Number(raw.riskPercentage ?? raw.risk_percentage);
      let riskPercentage: RiskPercentage | undefined;
      if (rawRiskPct === 0.25 || rawRiskPct === 1) {
        riskPercentage = rawRiskPct;
      } else if (rawRiskPct === 2 || rawRiskPct === 3) {
        riskPercentage = 1;
      }
      const rawMaxLoss = safeOptionalFinite(raw.maxLossAmount ?? raw.max_loss_amount);
      const maxLossAmount = rawMaxLoss !== undefined && rawMaxLoss > 0 ? rawMaxLoss : undefined;

      const openTimeMs = toMs(raw.openTime ?? raw.open_time, firstBarMs);
      const closeTimeMs = toMs(raw.closeTime ?? raw.close_time, lastBarMs);
      const rawIdStr = String(raw.id || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
      const isLegacySeqId = /^A\d{6}$/i.test(rawIdStr);
      const uniqueTradeId =
        rawIdStr && !isLegacySeqId
          ? rawIdStr
          : `imported_${rawIdStr || 'tr'}_${openTimeMs}_${Math.round(entryPrice * 100)}`
              .replace(/[^A-Za-z0-9_-]/g, '_')
              .slice(0, 64);
      const rawTradeNo = raw.tradeNo ?? raw.trade_no ?? (isLegacySeqId ? rawIdStr : undefined);
      const rawCreatedAt = raw.createdAt ?? raw.created_at;
      let createdAt: number | undefined;
      if (typeof rawCreatedAt === 'number' && Number.isFinite(rawCreatedAt) && rawCreatedAt > 0) {
        createdAt = rawCreatedAt < 1e11 ? Math.round(rawCreatedAt * 1000) : Math.round(rawCreatedAt);
      } else if (typeof rawCreatedAt === 'string' && rawCreatedAt.trim()) {
        const numericVal = Number(rawCreatedAt.trim());
        if (Number.isFinite(numericVal) && numericVal > 0) {
          createdAt = numericVal < 1e11 ? Math.round(numericVal * 1000) : Math.round(numericVal);
        } else {
          const parsedMs = Date.parse(rawCreatedAt.trim());
          if (Number.isFinite(parsedMs) && parsedMs > 0) {
            createdAt = parsedMs;
          }
        }
      }
      normalizedTrade = {
        id: uniqueTradeId,
        ...(rawTradeNo ? { tradeNo: String(rawTradeNo) } : {}),
        ...(createdAt ? { createdAt } : {}),
        symbol: String(raw.symbol || symbol),
        side,
        entryPrice,
        exitPrice,
        units,
        takeProfitPrice: safeOptionalFinite(
          raw.takeProfitPrice ?? raw.initialTarget ?? raw.take_profit_price
        ),
        stopLossPrice: safeOptionalFinite(
          raw.stopLossPrice ?? raw.initialStop ?? raw.stop_loss_price
        ),
        initialTakeProfitPrice: safeOptionalFinite(
          raw.initialTakeProfitPrice ?? raw.initialTarget ?? raw.initial_take_profit_price
        ),
        initialStopLossPrice: safeOptionalFinite(
          raw.initialStopLossPrice ?? raw.initialStop ?? raw.initial_stop_loss_price
        ),
        riskAmount: safeOptionalFinite(raw.riskAmount ?? raw.risk_amount),
        netR: safeOptionalFinite(raw.netR ?? raw.net_r),
        maeR: safeOptionalFinite(raw.maeR ?? raw.mae_r),
        mfeR: safeOptionalFinite(raw.mfeR ?? raw.mfe_r),
        isEarlyExit:
          typeof raw.isEarlyExit === 'boolean'
            ? raw.isEarlyExit
            : typeof raw.is_early_exit === 'boolean'
            ? raw.is_early_exit
            : undefined,
        earlyExitCategory: raw.earlyExitCategory ?? raw.early_exit_category,
        hypotheticalNetR: safeOptionalFinite(raw.hypotheticalNetR ?? raw.hypothetical_net_r),
        interventionNetR: safeOptionalFinite(raw.interventionNetR ?? raw.intervention_net_r),
        setAndForgetR: safeOptionalFinite(raw.setAndForgetR ?? raw.set_and_forget_r),
        interventionDeltaR: safeOptionalFinite(raw.interventionDeltaR ?? raw.intervention_delta_r),
        tradeSeq: safeOptionalFinite(raw.tradeSeq ?? raw.trade_seq),
        batchId: raw.batchId ?? raw.batch_id,
        startBarNumber: safeOptionalFinite(raw.startBarNumber ?? raw.start_bar_number),
        exitBarNumber: safeOptionalFinite(raw.exitBarNumber ?? raw.exit_bar_number),
        pnl: safeFinite(raw.pnl, 0),
        pnlPercent: safeFinite(raw.pnlPercent ?? raw.pnl_percent, 0),
        commission: safeFinite(raw.commission, 0),
        slippage: safeFinite(raw.slippage, 0),
        openTime: openTimeMs,
        closeTime: closeTimeMs,
        timeframe: String(raw.timeframe || timeframe),
        tradeType: raw.tradeType ?? raw.trade_type,
        riskPercentage,
        maxLossAmount,
        pattern: raw.pattern ?? '',
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        notesContext: raw.notesContext ?? raw.notes_context,
        notesExecution: raw.notesExecution ?? raw.notes_execution,
        notesReview: raw.notesReview ?? raw.notes_review,
        events: reconstructedEvents,
        barsSnapshot: replayWindow
          ? reconstructedBars.slice(
              replayWindow.beforeCount,
              replayWindow.beforeCount + replayWindow.displayCount
            )
          : reconstructedBars,
      };
    }

    return {
      schema: parsed.schema || 'trade-review-svg/v1',
      symbol,
      timeframe,
      trade: normalizedTrade,
      bars: reconstructedBars,
      drawings: reconstructedDrawings,
      ...(replayWindow ? { replayWindow } : {}),
    };
  } catch (err) {
    console.error('Failed to parse SVG replay data:', err);
    return null;
  }
}
