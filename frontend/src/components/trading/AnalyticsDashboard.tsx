import React, { useMemo, useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Activity,
  Award,
  AlertTriangle,
  CheckCircle2,
  ArrowUpDown,
  DollarSign,
  PieChart,
  ShieldAlert,
  Zap,
  Eye,
} from 'lucide-react';
import type { ClosedTradeItem } from '../../stores/tradingStore';
import type { BarData } from '../../services/api';
import {
  getTradeDisplayNo,
  calculateSetAndForgetR,
  compareTradesChronological,
  isTradeIntervened,
} from '../../utils/tradeMetrics';

export interface AnalyticsDashboardProps {
  tradeHistory: ClosedTradeItem[];
  initialBalance: number;
  accountBalance?: number;
  openPnL?: number;
  equity?: number;
  allBars?: BarData[];
  visibleBars?: BarData[];
  chartSymbol?: string;
  chartTimeframe?: string;
  theme?: 'light' | 'dark' | string;
}

export interface SetupAttributionRow {
  tag: string;
  count: number;
  pct: number;
  winCount: number;
  lossCount: number;
  scratchCount: number;
  winRate: number;
  totalPnL: number;
  totalNetR: number;
  avgR: number;
  avgWinLossRatio: number | null;
  profitFactor: number | null;
  grossProfit: number;
  grossLoss: number;
}

type SortField = 'totalNetR' | 'count' | 'winRate' | 'totalPnL' | 'avgR' | 'profitFactor';
type ChartMode = 'actual_r' | 'set_and_forget_r' | 'dual_r' | 'equity' | 'r' | 'both';

export const AnalyticsDashboard: React.FC<AnalyticsDashboardProps> = ({
  tradeHistory,
  initialBalance = 100000,
  accountBalance,
  openPnL,
  equity,
  allBars = [],
  visibleBars,
  chartSymbol,
  chartTimeframe,
  theme,
}) => {
  const evalBars = allBars && allBars.length > 0 ? allBars : visibleBars;
  const sfOptions = useMemo(
    () => ({ chartSymbol, chartTimeframe }),
    [chartSymbol, chartTimeframe]
  );

  const isDark =
    (theme ??
      (typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark')
        ? 'dark'
        : 'light')) === 'dark';

  const [chartMode, setChartMode] = useState<ChartMode>('dual_r');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [sortField, setSortField] = useState<SortField>('totalNetR');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [executionModeFilter, setExecutionModeFilter] = useState<'all' | 'manual' | 'jump_to_exit'>('all');

  const allCount = tradeHistory.length;
  const manualCount = useMemo(
    () => tradeHistory.filter((t) => (t.executionMode || 'manual') === 'manual').length,
    [tradeHistory]
  );
  const jumpCount = useMemo(
    () => tradeHistory.filter((t) => t.executionMode === 'jump_to_exit').length,
    [tradeHistory]
  );

  const filteredTradeHistory = useMemo(() => {
    if (executionModeFilter === 'all') return tradeHistory;
    return tradeHistory.filter((t) => (t.executionMode || 'manual') === executionModeFilter);
  }, [tradeHistory, executionModeFilter]);

  // Chronologically sorted trades (ascending order: oldest -> newest)
  const chronologicalTrades = useMemo(() => {
    return [...filteredTradeHistory].sort(compareTradesChronological);
  }, [filteredTradeHistory]);

  // Trade-by-trade progression curve points
  const curvePoints = useMemo(() => {
    const points = [
      {
        tradeIndex: 0,
        tradeNo: '初始',
        symbol: '-',
        side: '-',
        pnl: 0,
        netR: 0,
        cumR: 0,
        setAndForgetR: 0,
        interventionDeltaR: 0,
        setAndForgetCumR: 0,
        equity: initialBalance,
        peakEquity: initialBalance,
        drawdownAmount: 0,
        drawdownR: 0,
        closeTime: chronologicalTrades[0]?.openTime || Date.now(),
        tags: [] as string[],
        isEarlyExit: false,
        earlyExitCategory: undefined as string | undefined,
      },
    ];

    let rawCumR = 0;
    let rawSetAndForgetCumR = 0;
    let rawEquity = initialBalance;
    let rawPeakEquity = initialBalance;
    let rawPeakR = 0;

    for (let i = 0; i < chronologicalTrades.length; i++) {
      const tr = chronologicalTrades[i];
      const pnl = tr.pnl || 0;
      const netR =
        typeof tr.netR === 'number'
          ? tr.netR
          : tr.riskAmount && tr.riskAmount > 0
          ? Number((pnl / tr.riskAmount).toFixed(2))
          : 0;

      const { setAndForgetR, interventionDeltaR } = calculateSetAndForgetR(tr, evalBars, sfOptions);

      rawCumR += netR;
      rawSetAndForgetCumR += setAndForgetR;
      rawEquity += pnl;

      if (rawEquity > rawPeakEquity) rawPeakEquity = rawEquity;
      if (rawCumR > rawPeakR) rawPeakR = rawCumR;

      const ddAmt = rawPeakEquity - rawEquity;
      const ddR = rawPeakR - rawCumR;

      points.push({
        tradeIndex: i + 1,
        tradeNo: getTradeDisplayNo(tr),
        symbol: tr.symbol,
        side: tr.side,
        pnl,
        netR,
        cumR: Number(rawCumR.toFixed(2)),
        setAndForgetR,
        interventionDeltaR,
        setAndForgetCumR: Number(rawSetAndForgetCumR.toFixed(2)),
        equity: Number(rawEquity.toFixed(2)),
        peakEquity: Number(rawPeakEquity.toFixed(2)),
        drawdownAmount: Number(ddAmt.toFixed(2)),
        drawdownR: Number(ddR.toFixed(2)),
        closeTime: tr.closeTime,
        tags: tr.tags || (tr.pattern ? [tr.pattern] : []),
        isEarlyExit: Boolean(tr.isEarlyExit),
        earlyExitCategory: tr.earlyExitCategory,
      });
    }

    return points;
  }, [chronologicalTrades, initialBalance, evalBars, sfOptions]);

  // Overall account stats
  const overallStats = useMemo(() => {
    const totalTrades = chronologicalTrades.length;
    const realizedPnL = chronologicalTrades.reduce((acc, t) => acc + (t.pnl || 0), 0);
    const liveOpenPnL = openPnL ?? 0;
    const finalEquity =
      equity !== undefined
        ? equity
        : accountBalance !== undefined
        ? accountBalance + liveOpenPnL
        : initialBalance + realizedPnL + liveOpenPnL;
    const finalCumR = curvePoints[curvePoints.length - 1]?.cumR ?? 0;

    let peakEquity = initialBalance;
    let maxDrawdownAmt = 0;
    let maxDrawdownPct = 0;
    let maxDrawdownR = 0;
    let peakR = 0;

    curvePoints.forEach((pt) => {
      if (pt.equity > peakEquity) peakEquity = pt.equity;
      const ddAmt = peakEquity - pt.equity;
      if (ddAmt > maxDrawdownAmt) {
        maxDrawdownAmt = ddAmt;
      }
      const ddPct = peakEquity > 0 ? (ddAmt / peakEquity) * 100 : 0;
      if (ddPct > maxDrawdownPct) {
        maxDrawdownPct = ddPct;
      }
      if (pt.cumR > peakR) peakR = pt.cumR;
      const ddR = peakR - pt.cumR;
      if (ddR > maxDrawdownR) maxDrawdownR = ddR;
    });

    const winTrades = chronologicalTrades.filter((t) => (t.pnl || 0) > 0).length;
    const winRate = totalTrades > 0 ? (winTrades / totalTrades) * 100 : 0;

    return {
      totalTrades,
      initialBalance,
      currentEquity: finalEquity,
      realizedPnL,
      liveOpenPnL,
      pnlPct: initialBalance > 0 ? (realizedPnL / initialBalance) * 100 : 0,
      finalCumR,
      peakEquity,
      maxDrawdownAmt,
      maxDrawdownPct,
      maxDrawdownR,
      winRate,
    };
  }, [chronologicalTrades, curvePoints, initialBalance, accountBalance, openPnL, equity]);

  // Setup Attribution Matrix Data
  const setupRows = useMemo<SetupAttributionRow[]>(() => {
    const map = new Map<
      string,
      {
        count: number;
        winCount: number;
        lossCount: number;
        scratchCount: number;
        totalPnL: number;
        totalNetR: number;
        grossProfit: number;
        grossLoss: number;
      }
    >();

    chronologicalTrades.forEach((tr) => {
      const pnl = tr.pnl || 0;
      const netR =
        typeof tr.netR === 'number'
          ? tr.netR
          : tr.riskAmount && tr.riskAmount > 0
          ? Number((pnl / tr.riskAmount).toFixed(2))
          : 0;

      const rawTags =
        tr.tags && tr.tags.length > 0
          ? tr.tags
          : tr.pattern && tr.pattern.trim()
          ? [tr.pattern.trim()]
          : [];
      let tags = Array.from(new Set(rawTags.map((t) => t.trim()).filter(Boolean)));
      if (tags.length === 0) {
        tags = ['未分类'];
      }

      tags.forEach((tag) => {
        const cleanTag = tag.trim();
        if (!cleanTag) return;
        const entry = map.get(cleanTag) || {
          count: 0,
          winCount: 0,
          lossCount: 0,
          scratchCount: 0,
          totalPnL: 0,
          totalNetR: 0,
          grossProfit: 0,
          grossLoss: 0,
        };

        entry.count += 1;
        if (pnl > 0) {
          entry.winCount += 1;
          entry.grossProfit += pnl;
        } else if (pnl < 0) {
          entry.lossCount += 1;
          entry.grossLoss += Math.abs(pnl);
        } else {
          entry.scratchCount += 1;
        }
        entry.totalPnL += pnl;
        entry.totalNetR += netR;
        map.set(cleanTag, entry);
      });
    });

    const totalTradesCount = chronologicalTrades.length;
    const rows: SetupAttributionRow[] = [];

    map.forEach((val, tag) => {
      const winRate = val.count > 0 ? (val.winCount / val.count) * 100 : 0;
      const avgR = val.count > 0 ? Number((val.totalNetR / val.count).toFixed(2)) : 0;

      const avgWin = val.winCount > 0 ? val.grossProfit / val.winCount : 0;
      const avgLoss = val.lossCount > 0 ? val.grossLoss / val.lossCount : 0;
      const avgWinLossRatio =
        avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : val.winCount > 0 ? Infinity : null;

      const profitFactor =
        val.grossLoss > 0
          ? Number((val.grossProfit / val.grossLoss).toFixed(2))
          : val.grossProfit > 0
          ? Infinity
          : null;

      rows.push({
        tag,
        count: val.count,
        pct: totalTradesCount > 0 ? Number(((val.count / totalTradesCount) * 100).toFixed(1)) : 0,
        winCount: val.winCount,
        lossCount: val.lossCount,
        scratchCount: val.scratchCount,
        winRate: Number(winRate.toFixed(1)),
        totalPnL: Number(val.totalPnL.toFixed(2)),
        totalNetR: Number(val.totalNetR.toFixed(2)),
        avgR,
        avgWinLossRatio,
        profitFactor,
        grossProfit: val.grossProfit,
        grossLoss: val.grossLoss,
      });
    });

    rows.sort((a, b) => {
      let diff = 0;
      if (sortField === 'totalNetR') diff = b.totalNetR - a.totalNetR;
      else if (sortField === 'count') diff = b.count - a.count;
      else if (sortField === 'winRate') diff = b.winRate - a.winRate;
      else if (sortField === 'totalPnL') diff = b.totalPnL - a.totalPnL;
      else if (sortField === 'avgR') diff = b.avgR - a.avgR;
      else if (sortField === 'profitFactor') {
        const pfA = a.profitFactor === Infinity ? Number.MAX_SAFE_INTEGER : a.profitFactor ?? -1;
        const pfB = b.profitFactor === Infinity ? Number.MAX_SAFE_INTEGER : b.profitFactor ?? -1;
        diff = pfB - pfA;
      }
      return sortAsc ? -diff : diff;
    });

    return rows;
  }, [chronologicalTrades, sortField, sortAsc]);

  // Intervention Analysis Data
  const interventionAnalysis = useMemo(() => {
    const plannedTrades = chronologicalTrades.filter((t) => !isTradeIntervened(t));
    const manualTrades = chronologicalTrades.filter((t) => isTradeIntervened(t));

    const calcGroup = (list: ClosedTradeItem[]) => {
      const count = list.length;
      const winCount = list.filter((t) => (t.pnl || 0) > 0).length;
      const lossCount = list.filter((t) => (t.pnl || 0) < 0).length;
      const winRate = count > 0 ? (winCount / count) * 100 : 0;
      const totalPnL = list.reduce((acc, t) => acc + (t.pnl || 0), 0);
      const totalR = list.reduce((acc, t) => {
        const netR =
          typeof t.netR === 'number'
            ? t.netR
            : t.riskAmount && t.riskAmount > 0
            ? Number(((t.pnl || 0) / t.riskAmount).toFixed(2))
            : 0;
        return acc + netR;
      }, 0);
      const avgR = count > 0 ? Number((totalR / count).toFixed(2)) : 0;
      const grossProfit = list.filter((t) => (t.pnl || 0) > 0).reduce((acc, t) => acc + (t.pnl || 0), 0);
      const grossLoss = list.filter((t) => (t.pnl || 0) < 0).reduce((acc, t) => acc + Math.abs(t.pnl || 0), 0);
      const profitFactor =
        grossLoss > 0
          ? Number((grossProfit / grossLoss).toFixed(2))
          : grossProfit > 0
          ? Infinity
          : 0;

      return {
        count,
        winCount,
        lossCount,
        winRate: Number(winRate.toFixed(1)),
        totalPnL: Number(totalPnL.toFixed(2)),
        totalR: Number(totalR.toFixed(2)),
        avgR,
        profitFactor,
      };
    };

    const plannedMetrics = calcGroup(plannedTrades);
    const manualMetrics = calcGroup(manualTrades);

    // Breakdown by earlyExitCategory
    const avoidLossTrades = manualTrades.filter((t) => t.earlyExitCategory === '避险少亏');
    const fearExitTrades = manualTrades.filter((t) => t.earlyExitCategory === '恐惧卖飞');
    const otherManualTrades = manualTrades.filter(
      (t) => t.earlyExitCategory !== '避险少亏' && t.earlyExitCategory !== '恐惧卖飞'
    );

    // Same-sample counterfactual baseline for intervened trades (Set & Forget)
    const counterfactualTotalR = manualTrades.reduce((acc, t) => {
      const { setAndForgetR } = calculateSetAndForgetR(t, evalBars, sfOptions);
      return acc + setAndForgetR;
    }, 0);
    const counterfactualAvgR =
      manualTrades.length > 0
        ? Number((counterfactualTotalR / manualTrades.length).toFixed(2))
        : 0;

    const deltaAvgR =
      manualTrades.length > 0
        ? Number((manualMetrics.avgR - counterfactualAvgR).toFixed(2))
        : 0;
    const deltaWinRate = Number((manualMetrics.winRate - plannedMetrics.winRate).toFixed(1));

    return {
      plannedMetrics,
      manualMetrics,
      counterfactualAvgR,
      avoidLossTradesCount: avoidLossTrades.length,
      fearExitTradesCount: fearExitTrades.length,
      otherManualTradesCount: otherManualTrades.length,
      deltaAvgR,
      deltaWinRate,
    };
  }, [chronologicalTrades, evalBars, sfOptions]);

  // Dual Ledger (实际执行 vs 挂机不动) Analysis
  const dualLedgerStats = useMemo(() => {
    const totalTrades = chronologicalTrades.length;
    if (totalTrades === 0) {
      return {
        totalTrades: 0,
        actual: { count: 0, winCount: 0, lossCount: 0, winRate: 0, totalR: 0, avgR: 0, profitFactor: 0 },
        setAndForget: { count: 0, winCount: 0, lossCount: 0, winRate: 0, totalR: 0, avgR: 0, profitFactor: 0 },
        delta: { totalR: 0, avgR: 0, winRate: 0 },
        diagnosticType: 'neutral' as 'warning' | 'entry_loose' | 'alpha' | 'neutral',
        diagnosticTitle: '暂无交易数据',
        diagnosticMessage: '暂无已平仓交易数据，请在复盘中开始记录以生成双账本诊断报告。',
      };
    }

    let actualWinCount = 0;
    let actualLossCount = 0;
    let actualGrossWinR = 0;
    let actualGrossLossR = 0;
    let actualTotalR = 0;

    let sfWinCount = 0;
    let sfLossCount = 0;
    let sfGrossWinR = 0;
    let sfGrossLossR = 0;
    let sfTotalR = 0;

    for (const tr of chronologicalTrades) {
      const netR =
        typeof tr.netR === 'number'
          ? tr.netR
          : tr.riskAmount && tr.riskAmount > 0
          ? Number(((tr.pnl || 0) / tr.riskAmount).toFixed(2))
          : 0;

      actualTotalR += netR;
      if (netR > 0) {
        actualWinCount += 1;
        actualGrossWinR += netR;
      } else if (netR < 0) {
        actualLossCount += 1;
        actualGrossLossR += Math.abs(netR);
      }

      const { setAndForgetR } = calculateSetAndForgetR(tr, evalBars, sfOptions);
      sfTotalR += setAndForgetR;
      if (setAndForgetR > 0) {
        sfWinCount += 1;
        sfGrossWinR += setAndForgetR;
      } else if (setAndForgetR < 0) {
        sfLossCount += 1;
        sfGrossLossR += Math.abs(setAndForgetR);
      }
    }

    const actualWinRate = totalTrades > 0 ? Number(((actualWinCount / totalTrades) * 100).toFixed(1)) : 0;
    const actualTotalRRound = Number(actualTotalR.toFixed(2));
    const actualAvgR = totalTrades > 0 ? Number((actualTotalR / totalTrades).toFixed(2)) : 0;
    const actualPF =
      actualGrossLossR > 0
        ? Number((actualGrossWinR / actualGrossLossR).toFixed(2))
        : actualGrossWinR > 0
        ? Infinity
        : 0;

    const sfWinRate = totalTrades > 0 ? Number(((sfWinCount / totalTrades) * 100).toFixed(1)) : 0;
    const sfTotalRRound = Number(sfTotalR.toFixed(2));
    const sfAvgR = totalTrades > 0 ? Number((sfTotalR / totalTrades).toFixed(2)) : 0;
    const sfPF =
      sfGrossLossR > 0
        ? Number((sfGrossWinR / sfGrossLossR).toFixed(2))
        : sfGrossWinR > 0
        ? Infinity
        : 0;

    const deltaTotalR = Number((actualTotalRRound - sfTotalRRound).toFixed(2));
    const deltaAvgR = Number((actualAvgR - sfAvgR).toFixed(2));
    const deltaWinRate = Number((actualWinRate - sfWinRate).toFixed(1));

    let diagnosticType: 'warning' | 'entry_loose' | 'alpha' | 'neutral' = 'neutral';
    let diagnosticTitle = '';
    let diagnosticMessage = '';

    if (sfAvgR > 0 && actualAvgR <= 0) {
      diagnosticType = 'warning';
      diagnosticTitle = '🚨 管理帮倒忙警报';
      diagnosticMessage = `核心诊断：选点没大问题，持仓管理在帮倒忙！挂机不动为正期望 (+${sfAvgR} R/笔)，但实际管理为负期望 (${actualAvgR} R/笔)。说明提前离场、恐惧卖飞、随意移损切断了利润奔跑空间。解决药方：下完单后坚决管住手，不盯盘，严格执行初始挂机止盈止损！`;
    } else if (sfAvgR > 0 && actualAvgR > 0 && deltaAvgR < -0.3) {
      diagnosticType = 'warning';
      diagnosticTitle = '🚨 利润被管理大幅侵蚀';
      diagnosticMessage = `核心诊断：虽然实际管理仍为正期望 (+${actualAvgR} R/笔)，但显著低于挂机不动 (+${sfAvgR} R/笔，差值 ${deltaAvgR} R/笔)。说明过早止盈或频繁移损压缩了盈利空间。解决药方：减少盘中主观干预，让盈利单更多按初始计划兑现！`;
    } else if (sfAvgR <= 0 && actualAvgR <= 0) {
      diagnosticType = 'entry_loose';
      diagnosticTitle = '⚠️ 入场过滤太松警报';
      diagnosticMessage = `核心诊断：问题纯粹出在入场过滤太松！挂机不动 (${sfAvgR} R/笔) 与实际管理 (${actualAvgR} R/笔) 均为负期望。说明当前的入场信号质量不足、胜率或盈亏比不达标。解决药方：不要在持仓管理上内耗，核心矛盾在收紧入场开仓条件，过滤震荡伪突破！`;
    } else if (actualAvgR > sfAvgR && actualAvgR > 0) {
      diagnosticType = 'alpha';
      diagnosticTitle = '🎉 管理创造超额收益';
      diagnosticMessage = `核心诊断：持仓管理创造正向超额价值（Alpha）！实际管理期望 (+${actualAvgR} R/笔) 跑赢了机械挂机 (${sfAvgR} R/笔)，净增益 +${deltaAvgR} R/笔。说明您的主动防守与避险止损精准有效，请继续保持！`;
    } else {
      diagnosticType = 'neutral';
      diagnosticTitle = 'ℹ️ 执行表现平稳';
      diagnosticMessage = `核心诊断：实际管理期望 (${actualAvgR} R/笔) 与挂机不动 (${sfAvgR} R/笔) 表现基本持平 (差值 ${deltaAvgR >= 0 ? '+' : ''}${deltaAvgR} R/笔)。持仓管理并未造成明显损益扭曲，建议继续积累样本。`;
    }

    return {
      totalTrades,
      actual: {
        count: totalTrades,
        winCount: actualWinCount,
        lossCount: actualLossCount,
        winRate: actualWinRate,
        totalR: actualTotalRRound,
        avgR: actualAvgR,
        profitFactor: actualPF,
      },
      setAndForget: {
        count: totalTrades,
        winCount: sfWinCount,
        lossCount: sfLossCount,
        winRate: sfWinRate,
        totalR: sfTotalRRound,
        avgR: sfAvgR,
        profitFactor: sfPF,
      },
      delta: {
        totalR: deltaTotalR,
        avgR: deltaAvgR,
        winRate: deltaWinRate,
      },
      diagnosticType,
      diagnosticTitle,
      diagnosticMessage,
    };
  }, [chronologicalTrades, evalBars, sfOptions]);

  // SVG Chart Layout Math
  const svgWidth = 1000;
  const svgHeight = 340;
  const pad = { top: 35, right: 70, bottom: 45, left: 70 };
  const plotW = svgWidth - pad.left - pad.right;
  const plotH = svgHeight - pad.top - pad.bottom;
  const n = curvePoints.length;

  const getX = (idx: number) => {
    if (n <= 1) return pad.left + plotW / 2;
    return pad.left + (idx / (n - 1)) * plotW;
  };

  // Y-axis for Cumulative R (accommodates both actual and set & forget)
  const rValues = curvePoints.map((p) => p.cumR);
  const sfValues = curvePoints.map((p) => p.setAndForgetCumR);
  const combinedRValues = [...rValues, ...sfValues];
  const rawMinR = Math.min(0, ...combinedRValues);
  const rawMaxR = Math.max(0, ...combinedRValues);
  const rSpread = Math.max(2, rawMaxR - rawMinR);
  const minR = Math.floor(rawMinR - rSpread * 0.15);
  const maxR = Math.ceil(rawMaxR + rSpread * 0.15);
  const getY_R = (r: number) => {
    return pad.top + plotH - ((r - minR) / (maxR - minR)) * plotH;
  };

  // Y-axis for Equity ($)
  const eqValues = curvePoints.map((p) => p.equity);
  const rawMinEq = Math.min(initialBalance, ...eqValues);
  const rawMaxEq = Math.max(initialBalance, ...eqValues);
  const eqSpread = Math.max(1000, rawMaxEq - rawMinEq);
  const minEq = rawMinEq - eqSpread * 0.15;
  const maxEq = rawMaxEq + eqSpread * 0.15;
  const getY_Eq = (eq: number) => {
    return pad.top + plotH - ((eq - minEq) / (maxEq - minEq)) * plotH;
  };

  const zeroR_Y = getY_R(0);
  const initialEq_Y = getY_Eq(initialBalance);

  // SVG Path Generator
  const generatePathD = (
    getYFn: (val: number) => number,
    key: 'cumR' | 'equity' | 'setAndForgetCumR'
  ) => {
    if (n === 0) return '';
    return curvePoints
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getYFn(p[key]).toFixed(1)}`)
      .join(' ');
  };

  const rPathD = generatePathD(getY_R, 'cumR');
  const setAndForgetPathD = generatePathD(getY_R, 'setAndForgetCumR');
  const eqPathD = generatePathD(getY_Eq, 'equity');

  // SVG Area Fill Generator for Cumulative R (fading down to zero baseline)
  const rAreaD = useMemo(() => {
    if (n < 2) return '';
    const pointsStr = curvePoints
      .map((p, i) => `L ${getX(i).toFixed(1)} ${getY_R(p.cumR).toFixed(1)}`)
      .join(' ');
    return `M ${getX(0).toFixed(1)} ${zeroR_Y.toFixed(1)} ${pointsStr} L ${getX(n - 1).toFixed(1)} ${zeroR_Y.toFixed(1)} Z`;
  }, [curvePoints, zeroR_Y, minR, maxR]);

  // SVG Area Fill Generator for Equity (fading down to initial balance baseline)
  const eqAreaD = useMemo(() => {
    if (n < 2) return '';
    const pointsStr = curvePoints
      .map((p, i) => `L ${getX(i).toFixed(1)} ${getY_Eq(p.equity).toFixed(1)}`)
      .join(' ');
    return `M ${getX(0).toFixed(1)} ${initialEq_Y.toFixed(1)} ${pointsStr} L ${getX(n - 1).toFixed(1)} ${initialEq_Y.toFixed(1)} Z`;
  }, [curvePoints, initialEq_Y, minEq, maxEq]);

  // Horizontal Grid Lines
  const rGridLines = useMemo(() => {
    const step = Math.max(1, Math.round((maxR - minR) / 5));
    const lines: number[] = [];
    for (let r = Math.ceil(minR / step) * step; r <= maxR; r += step) {
      lines.push(r);
    }
    return lines;
  }, [minR, maxR]);

  const eqGridLines = useMemo(() => {
    const step = Math.max(500, Math.round((maxEq - minEq) / 5 / 500) * 500);
    const lines: number[] = [];
    for (let eq = Math.ceil(minEq / step) * step; eq <= maxEq; eq += step) {
      lines.push(eq);
    }
    return lines;
  }, [minEq, maxEq]);

  const activePoint = hoveredIndex !== null ? curvePoints[hoveredIndex] : null;

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || curvePoints.length === 0) return;
    const clientX = e.clientX - rect.left;
    const svgX = (clientX / rect.width) * svgWidth;

    let closestIdx = 0;
    let minDist = Infinity;
    curvePoints.forEach((_, idx) => {
      const x = getX(idx);
      const dist = Math.abs(x - svgX);
      if (dist < minDist) {
        minDist = dist;
        closestIdx = idx;
      }
    });
    setHoveredIndex(closestIdx);
  };

  const handleSvgMouseLeave = () => {
    setHoveredIndex(null);
  };

  const formatRatio = (val: number | null | undefined): string => {
    if (val === null || val === undefined) return '-';
    if (val === Infinity || !Number.isFinite(val)) return '∞';
    return String(val);
  };

  // 6. Entry Quality & MAE/MFE Insights (入场质量与过山车诊断)
  const maeMfeAnalysis = useMemo(() => {
    const validTrades = filteredTradeHistory.filter(
      (t) => t.maeR !== undefined && t.mfeR !== undefined && Number.isFinite(t.maeR) && Number.isFinite(t.mfeR)
    );

    const count = validTrades.length;
    if (count === 0) {
      return {
        count: 0,
        avgMfe: 0,
        avgMae: 0,
        rollercoasterCount: 0,
        rollercoasterRate: 0,
        nearDeathCount: 0,
        nearDeathRate: 0,
        winningCount: 0,
      };
    }

    const totalMfe = validTrades.reduce((acc, t) => acc + (t.mfeR ?? 0), 0);
    const totalMae = validTrades.reduce((acc, t) => acc + (t.maeR ?? 0), 0);
    const avgMfe = Number((totalMfe / count).toFixed(2));
    const avgMae = Number((totalMae / count).toFixed(2));

    // Rollercoaster: MFE >= +1.5R that ended up losing or break-even (netR <= 0 or pnl <= 0)
    const rollercoasterTrades = validTrades.filter((t) => {
      const netR = typeof t.netR === 'number' ? t.netR : (t.pnl || 0);
      return (t.mfeR ?? 0) >= 1.5 && netR <= 0;
    });
    const rollercoasterCount = rollercoasterTrades.length;
    const rollercoasterRate = Number(((rollercoasterCount / count) * 100).toFixed(1));

    // Near-death: winning trades (netR > 0 or pnl > 0) that survived MAE <= -0.8R
    const winningTrades = validTrades.filter((t) => {
      const netR = typeof t.netR === 'number' ? t.netR : (t.pnl || 0);
      return netR > 0;
    });
    const nearDeathTrades = winningTrades.filter((t) => (t.maeR ?? 0) <= -0.8);
    const nearDeathCount = nearDeathTrades.length;
    const nearDeathRate =
      winningTrades.length > 0
        ? Number(((nearDeathCount / winningTrades.length) * 100).toFixed(1))
        : 0;

    return {
      count,
      avgMfe,
      avgMae,
      rollercoasterCount,
      rollercoasterRate,
      nearDeathCount,
      nearDeathRate,
      winningCount: winningTrades.length,
    };
  }, [filteredTradeHistory]);

  // 7. Trade Patience & Bars Watched Analysis (开仓前观望与耐受度分析)
  const patienceAnalysis = useMemo(() => {
    const validTrades = filteredTradeHistory.filter(
      (t) => typeof t.barsBeforeEntry === 'number' && Number.isFinite(t.barsBeforeEntry)
    );
    const count = validTrades.length;
    if (count === 0) {
      return {
        count: 0,
        avgBars: 0,
        medianBars: 0,
        minBars: 0,
        maxBars: 0,
        impulsiveCount: 0,
        patientCount: 0,
        selectiveCount: 0,
      };
    }
    const list = validTrades.map((t) => t.barsBeforeEntry as number).sort((a, b) => a - b);
    const sum = list.reduce((a, b) => a + b, 0);
    const avgBars = Number((sum / count).toFixed(1));
    const medianBars =
      count % 2 === 1
        ? list[Math.floor(count / 2)]
        : Number(((list[count / 2 - 1] + list[count / 2]) / 2).toFixed(1));
    const minBars = list[0];
    const maxBars = list[list.length - 1];
    const impulsiveCount = list.filter((b) => b < 10).length;
    const patientCount = list.filter((b) => b >= 30 && b <= 60).length;
    const selectiveCount = list.filter((b) => b > 60).length;
    return {
      count,
      avgBars,
      medianBars,
      minBars,
      maxBars,
      impulsiveCount,
      patientCount,
      selectiveCount,
    };
  }, [filteredTradeHistory]);

  return (
    <div
      data-testid="analytics-dashboard"
      className={`flex-1 flex flex-col overflow-y-auto select-none transition-colors duration-150 ${
        isDark ? 'bg-[#000000] text-[#d1d4dc]' : 'bg-slate-50 text-slate-800'
      } p-3 sm:p-5 space-y-5`}
    >
      {/* Execution Mode Filter Bar */}
      <div
        data-testid="execution-mode-filter-bar"
        className={`px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-3 transition-colors ${
          isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[#787b86]">统计执行模式:</span>
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#1e222d] p-0.5 rounded-md border border-slate-200 dark:border-[#2a2e39]">
            <button
              type="button"
              data-testid="analytics-filter-all"
              onClick={() => setExecutionModeFilter('all')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                executionModeFilter === 'all'
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : isDark
                  ? 'text-[#787b86] hover:text-[#d1d4dc]'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              全部交易 ({allCount})
            </button>
            <button
              type="button"
              data-testid="analytics-filter-manual"
              onClick={() => setExecutionModeFilter('manual')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                executionModeFilter === 'manual'
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : isDark
                  ? 'text-[#787b86] hover:text-[#d1d4dc]'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              手动主观回放 ({manualCount})
            </button>
            <button
              type="button"
              data-testid="analytics-filter-jump"
              onClick={() => setExecutionModeFilter('jump_to_exit')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                executionModeFilter === 'jump_to_exit'
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : isDark
                  ? 'text-[#787b86] hover:text-[#d1d4dc]'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              直达止盈止损 ({jumpCount})
            </button>
          </div>
        </div>
        <div className="text-[11px] text-[#787b86]">
          {executionModeFilter === 'all' && '正在分析全部交易数据（包含手动与直达止盈止损）'}
          {executionModeFilter === 'manual' && '当前仅统计手动主观回放交易，可精准检验主观判断与持仓管理表现'}
          {executionModeFilter === 'jump_to_exit' && '当前仅统计直达止盈止损交易，可客观评估策略规则与盈亏比期望'}
        </div>
      </div>

      {/* 1. Header Performance Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
        {/* Card 1: 初始资金 */}
        <div
          className={`p-3 rounded-lg border flex flex-col justify-between transition-colors ${
            isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-[#787b86]">
            <span>初始资金</span>
            <DollarSign className="w-3.5 h-3.5 text-[#2962ff]" />
          </div>
          <div className={`mt-1 font-mono font-bold text-sm sm:text-base ${isDark ? 'text-white' : 'text-slate-900'}`}>
            ${initialBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[10px] text-[#787b86] mt-0.5">基准初始本金</div>
        </div>

        {/* Card 2: 当前净值 */}
        <div
          className={`p-3 rounded-lg border flex flex-col justify-between transition-colors ${
            isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-[#787b86]">
            <span>当前净值</span>
            <Activity className="w-3.5 h-3.5 text-[#089981]" />
          </div>
          <div
            className={`mt-1 font-mono font-bold text-sm sm:text-base ${
              overallStats.currentEquity >= initialBalance ? 'text-[#089981]' : 'text-[#f23645]'
            }`}
          >
            ${overallStats.currentEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[10px] text-[#787b86] mt-0.5">
            已实现: {overallStats.realizedPnL >= 0 ? '+' : ''}${overallStats.realizedPnL.toFixed(2)}
            {overallStats.liveOpenPnL !== 0 && (
              <span>
                {' '}· 浮动: {overallStats.liveOpenPnL >= 0 ? '+' : ''}${overallStats.liveOpenPnL.toFixed(2)}
              </span>
            )}
          </div>
        </div>

        {/* Card 3: 累计盈亏 */}
        <div
          className={`p-3 rounded-lg border flex flex-col justify-between transition-colors ${
            isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-[#787b86]">
            <span>累计盈亏</span>
            {overallStats.realizedPnL >= 0 ? (
              <TrendingUp className="w-3.5 h-3.5 text-[#089981]" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5 text-[#f23645]" />
            )}
          </div>
          <div
            className={`mt-1 font-mono font-bold text-sm sm:text-base ${
              overallStats.realizedPnL >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
            }`}
          >
            {overallStats.realizedPnL >= 0 ? '+' : ''}${overallStats.realizedPnL.toFixed(2)}
          </div>
          <div
            className={`text-[10px] font-mono mt-0.5 ${
              overallStats.pnlPct >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
            }`}
          >
            {overallStats.pnlPct >= 0 ? '+' : ''}{overallStats.pnlPct.toFixed(2)}%
          </div>
        </div>

        {/* Card 4: 累计 R 倍数 */}
        <div
          className={`p-3 rounded-lg border flex flex-col justify-between transition-colors ${
            isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-[#787b86]">
            <span>累计净 R</span>
            <Award className="w-3.5 h-3.5 text-[#e6a23c]" />
          </div>
          <div
            className={`mt-1 font-mono font-bold text-sm sm:text-base ${
              overallStats.finalCumR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
            }`}
          >
            {overallStats.finalCumR >= 0 ? '+' : ''}{overallStats.finalCumR} R
          </div>
          <div className="text-[10px] text-[#787b86] mt-0.5">
            共 {overallStats.totalTrades} 笔 (胜率 {overallStats.winRate.toFixed(1)}%)
          </div>
        </div>

        {/* Card 5: 历史峰值资金 */}
        <div
          className={`p-3 rounded-lg border flex flex-col justify-between transition-colors ${
            isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-[#787b86]">
            <span>历史峰值资金</span>
            <Zap className="w-3.5 h-3.5 text-[#2962ff]" />
          </div>
          <div className={`mt-1 font-mono font-bold text-sm sm:text-base ${isDark ? 'text-white' : 'text-slate-900'}`}>
            ${overallStats.peakEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[10px] text-[#787b86] mt-0.5">高水位基线</div>
        </div>

        {/* Card 6: 最大回撤 */}
        <div
          className={`p-3 rounded-lg border flex flex-col justify-between transition-colors ${
            isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-[#787b86]">
            <span>最大回撤 (DD)</span>
            <AlertTriangle className="w-3.5 h-3.5 text-[#f23645]" />
          </div>
          <div className="mt-1 font-mono font-bold text-sm sm:text-base text-[#f23645]">
            {overallStats.maxDrawdownPct > 0 ? `-${overallStats.maxDrawdownPct.toFixed(2)}%` : '0.00%'}
          </div>
          <div className="text-[10px] font-mono text-[#f23645]/90 mt-0.5">
            {overallStats.maxDrawdownAmt > 0 ? `-$${overallStats.maxDrawdownAmt.toFixed(2)}` : '$0.00'} ({overallStats.maxDrawdownR > 0 ? overallStats.maxDrawdownR.toFixed(2) : '0.00'} R)
          </div>
        </div>
      </div>

      {/* 2. Cumulative R & Equity Curve Chart Panel */}
      <div
        className={`p-4 rounded-lg border flex flex-col transition-colors ${
          isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
        }`}
      >
        {/* Chart Header Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#2a2e39]/50">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#089981]" />
            <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              资金净值与累积 R 走势曲线 (Equity & Cumulative R Curve)
            </h3>
            <span className="text-[11px] text-[#787b86] ml-2">
              按交易笔数展示账户真实表现与回撤
            </span>
          </div>

          <div
            className={`flex items-center gap-1.5 p-1 rounded-md border flex-wrap ${
              isDark ? 'bg-[#000000]/60 border-[#2a2e39]' : 'bg-slate-100 border-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={() => setChartMode('actual_r')}
              className={`px-2.5 py-1 text-[11px] rounded font-medium transition-colors cursor-pointer ${
                chartMode === 'actual_r' || chartMode === 'r'
                  ? 'bg-[#089981] text-white shadow-sm'
                  : isDark
                  ? 'text-[#848e9c] hover:text-[#d1d4dc] hover:bg-[#2a2e39]/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              实际执行 R 曲线
            </button>
            <button
              type="button"
              onClick={() => setChartMode('set_and_forget_r')}
              className={`px-2.5 py-1 text-[11px] rounded font-medium transition-colors cursor-pointer ${
                chartMode === 'set_and_forget_r'
                  ? 'bg-[#f59e0b] text-white shadow-sm'
                  : isDark
                  ? 'text-[#848e9c] hover:text-[#d1d4dc] hover:bg-[#2a2e39]/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              挂机不动 R 曲线
            </button>
            <button
              type="button"
              onClick={() => setChartMode('dual_r')}
              className={`px-2.5 py-1 text-[11px] rounded font-medium transition-colors cursor-pointer ${
                chartMode === 'dual_r' || chartMode === 'both'
                  ? 'bg-[#8b5cf6] text-white shadow-sm'
                  : isDark
                  ? 'text-[#848e9c] hover:text-[#d1d4dc] hover:bg-[#2a2e39]/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              双账本同屏对比
            </button>
            <button
              type="button"
              onClick={() => setChartMode('equity')}
              className={`px-2.5 py-1 text-[11px] rounded font-medium transition-colors cursor-pointer ${
                chartMode === 'equity'
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : isDark
                  ? 'text-[#848e9c] hover:text-[#d1d4dc] hover:bg-[#2a2e39]/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              资金净值 ($)
            </button>
          </div>
        </div>

        {/* Legend for Dual R Curve */}
        {(chartMode === 'dual_r' || chartMode === 'both') && (
          <div className="flex items-center gap-4 px-1 pt-2 text-[11px] font-mono">
            <div className="flex items-center gap-1.5">
              <span className="w-3.5 h-0.5 bg-[#089981] rounded-full inline-block" />
              <span className="text-[#787b86]">实线：实际执行累积 R</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3.5 h-0.5 border-b-2 border-dashed border-[#f59e0b] inline-block" />
              <span className="text-[#f59e0b]">虚线：挂机不动累积 R</span>
            </div>
          </div>
        )}

        {/* SVG Chart Canvas */}
        <div className="relative mt-3 w-full overflow-hidden select-none">
          {chronologicalTrades.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-xs text-[#787b86] gap-2">
              <PieChart className="w-8 h-8 text-[#787b86]/40" />
              <span>暂无已完成的交易记录 (No trade records to chart).</span>
              <span className="text-[11px] text-[#787b86]/70">
                在回放中下单并平仓后，将实时绘制账户累积 R 倍数与资金曲线。
              </span>
            </div>
          ) : (
            <div className="w-full">
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full h-[260px] sm:h-[320px] overflow-visible"
                onMouseMove={handleSvgMouseMove}
                onMouseLeave={handleSvgMouseLeave}
              >
                <defs>
                  {/* R Area Fill Gradient */}
                  <linearGradient id="rAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#089981" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#089981" stopOpacity="0.02" />
                  </linearGradient>

                  {/* Equity Area Fill Gradient */}
                  <linearGradient id="eqAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2962ff" stopOpacity="0.30" />
                    <stop offset="100%" stopColor="#2962ff" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {/* Horizontal Grid & Labels */}
                {chartMode !== 'equity' &&
                  rGridLines.map((rVal) => {
                    const y = getY_R(rVal);
                    const isZero = rVal === 0;
                    return (
                      <g key={`r-grid-${rVal}`}>
                        <line
                          x1={pad.left}
                          y1={y}
                          x2={svgWidth - pad.right}
                          y2={y}
                          stroke={isZero ? '#787b86' : isDark ? '#2a2e39' : '#e2e8f0'}
                          strokeWidth={isZero ? 1.5 : 0.8}
                          strokeDasharray={isZero ? '4 3' : '2 4'}
                        />
                        <text
                          x={pad.left - 8}
                          y={y + 3.5}
                          textAnchor="end"
                          className="font-mono text-[10px] fill-[#787b86]"
                        >
                          {rVal > 0 ? `+${rVal}R` : `${rVal}R`}
                        </text>
                      </g>
                    );
                  })}

                {(chartMode === 'equity' || chartMode === 'both') &&
                  eqGridLines.map((eqVal) => {
                    const y = getY_Eq(eqVal);
                    const isBase = eqVal === initialBalance;
                    return (
                      <g key={`eq-grid-${eqVal}`}>
                        {chartMode === 'equity' && (
                          <line
                            x1={pad.left}
                            y1={y}
                            x2={svgWidth - pad.right}
                            y2={y}
                            stroke={isBase ? '#2962ff' : isDark ? '#2a2e39' : '#e2e8f0'}
                            strokeWidth={isBase ? 1.2 : 0.8}
                            strokeDasharray={isBase ? '4 3' : '2 4'}
                          />
                        )}
                        <text
                          x={svgWidth - pad.right + 8}
                          y={y + 3.5}
                          textAnchor="start"
                          className="font-mono text-[10px] fill-[#2962ff]"
                        >
                          ${(eqVal / 1000).toFixed(1)}k
                        </text>
                      </g>
                    );
                  })}

                {/* X-axis tick labels */}
                {curvePoints.map((pt, idx) => {
                  const shouldShow =
                    idx === 0 ||
                    idx === n - 1 ||
                    idx % Math.max(1, Math.floor(n / 8)) === 0;
                  if (!shouldShow) return null;
                  const x = getX(idx);
                  return (
                    <g key={`x-tick-${idx}`}>
                      <line
                        x1={x}
                        y1={svgHeight - pad.bottom}
                        x2={x}
                        y2={svgHeight - pad.bottom + 5}
                        stroke={isDark ? '#363a45' : '#cbd5e1'}
                      />
                      <text
                        x={x}
                        y={svgHeight - pad.bottom + 18}
                        textAnchor="middle"
                        className="font-mono text-[9px] fill-[#787b86]"
                      >
                        {pt.tradeNo}
                      </text>
                    </g>
                  );
                })}

                {/* Area Shading Under Curves */}
                {(chartMode === 'actual_r' || chartMode === 'r') && rAreaD && (
                  <path d={rAreaD} fill="url(#rAreaGrad)" />
                )}
                {chartMode === 'equity' && eqAreaD && (
                  <path d={eqAreaD} fill="url(#eqAreaGrad)" />
                )}

                {/* Main Lines */}
                {(chartMode === 'actual_r' || chartMode === 'r' || chartMode === 'dual_r' || chartMode === 'both') && rPathD && (
                  <path
                    d={rPathD}
                    fill="none"
                    stroke={overallStats.finalCumR >= 0 ? '#089981' : '#f23645'}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {(chartMode === 'set_and_forget_r' || chartMode === 'dual_r' || chartMode === 'both') && setAndForgetPathD && (
                  <path
                    d={setAndForgetPathD}
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="2.2"
                    strokeDasharray="5 3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {(chartMode === 'equity' || chartMode === 'both') && eqPathD && (
                  <path
                    d={eqPathD}
                    fill="none"
                    stroke="#2962ff"
                    strokeWidth={chartMode === 'both' ? '1.8' : '2.5'}
                    strokeDasharray={chartMode === 'both' ? '4 2' : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {/* Data Points Markers */}
                {curvePoints.map((pt, idx) => {
                  const x = getX(idx);
                  const isHovered = hoveredIndex === idx;

                  if (chartMode === 'equity') {
                    const yEq = getY_Eq(pt.equity);
                    return (
                      <circle
                        key={`pt-eq-${idx}`}
                        cx={x}
                        cy={yEq}
                        r={isHovered ? 5.5 : 3}
                        fill="#2962ff"
                        stroke={isDark ? '#131722' : '#ffffff'}
                        strokeWidth={1.5}
                      />
                    );
                  }

                  const yR = getY_R(pt.cumR);
                  const ySF = getY_R(pt.setAndForgetCumR);

                  return (
                    <g key={`pt-group-${idx}`}>
                      {(chartMode === 'set_and_forget_r' || chartMode === 'dual_r' || chartMode === 'both') && (
                        <circle
                          cx={x}
                          cy={ySF}
                          r={isHovered ? 5 : 2.5}
                          fill="#f59e0b"
                          stroke={isDark ? '#131722' : '#ffffff'}
                          strokeWidth={1.2}
                        />
                      )}
                      {(chartMode === 'actual_r' || chartMode === 'r' || chartMode === 'dual_r' || chartMode === 'both') && (
                        <circle
                          cx={x}
                          cy={yR}
                          r={isHovered ? 5.5 : 3}
                          fill={pt.cumR >= 0 ? '#089981' : '#f23645'}
                          stroke={isDark ? '#131722' : '#ffffff'}
                          strokeWidth={1.5}
                        />
                      )}
                    </g>
                  );
                })}

                {/* Crosshair indicator on hover */}
                {hoveredIndex !== null && (
                  <g>
                    <line
                      x1={getX(hoveredIndex)}
                      y1={pad.top}
                      x2={getX(hoveredIndex)}
                      y2={svgHeight - pad.bottom}
                      stroke={isDark ? '#ffffff' : '#000000'}
                      strokeWidth="1"
                      strokeDasharray="3 3"
                      opacity="0.6"
                    />
                  </g>
                )}
              </svg>

              {/* Floating Hover Tooltip */}
              {activePoint && (
                <div
                  className={`absolute top-2 right-2 pointer-events-none p-2.5 rounded-lg border shadow-xl text-[11px] backdrop-blur-md z-10 min-w-[220px] ${
                    isDark
                      ? 'bg-[#1e222d]/95 border-[#363a45] text-white'
                      : 'bg-white/95 border-slate-300 text-slate-900 shadow-md'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-[#2a2e39] pb-1.5 mb-1.5 font-bold">
                    <span className="text-[#2962ff]">
                      {activePoint.tradeNo} {activePoint.symbol !== '-' && `· ${activePoint.symbol}`}
                    </span>
                    {activePoint.side !== '-' && (
                      <span
                        className={`px-1 rounded text-[9px] ${
                          activePoint.side === 'long'
                            ? 'bg-[#089981]/20 text-[#089981]'
                            : 'bg-[#f23645]/20 text-[#f23645]'
                        }`}
                      >
                        {activePoint.side.toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1 font-mono text-[10px]">
                    <div className="flex justify-between">
                      <span className="text-[#787b86]">实际执行 R:</span>
                      <span
                        className={`font-bold ${
                          activePoint.netR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                        }`}
                      >
                        {activePoint.netR >= 0 ? '+' : ''}{activePoint.netR} R
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#787b86]">挂机不动 R:</span>
                      <span
                        className={`font-bold ${
                          activePoint.setAndForgetR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                        }`}
                      >
                        {activePoint.setAndForgetR >= 0 ? '+' : ''}{activePoint.setAndForgetR} R
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-[#787b86]">管理干预差值:</span>
                      <span
                        className={`font-bold px-1 rounded text-[9px] ${
                          activePoint.interventionDeltaR > 0
                            ? 'text-[#089981] bg-[#089981]/15'
                            : activePoint.interventionDeltaR < 0
                            ? 'text-[#f23645] bg-[#f23645]/15'
                            : 'text-[#787b86] bg-slate-500/10'
                        }`}
                      >
                        Δ{activePoint.interventionDeltaR >= 0 ? '+' : ''}{activePoint.interventionDeltaR} R
                      </span>
                    </div>
                    <div className="pt-1 mt-1 border-t border-[#2a2e39]/50 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[#787b86]">实际盈亏:</span>
                        <span
                          className={`font-bold ${
                            activePoint.pnl >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                          }`}
                        >
                          {activePoint.pnl >= 0 ? '+' : ''}${activePoint.pnl.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#787b86]">累积实际 R:</span>
                        <span
                          className={`font-bold ${
                            activePoint.cumR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                          }`}
                        >
                          {activePoint.cumR >= 0 ? '+' : ''}{activePoint.cumR} R
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#787b86]">累积挂机 R:</span>
                        <span
                          className={`font-bold ${
                            activePoint.setAndForgetCumR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                          }`}
                        >
                          {activePoint.setAndForgetCumR >= 0 ? '+' : ''}{activePoint.setAndForgetCumR} R
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#787b86]">账户净值:</span>
                        <span className={`font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                          ${activePoint.equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                    {activePoint.drawdownAmount > 0 && (
                      <div className="flex justify-between text-[#f23645]">
                        <span className="text-[#787b86]">当时回撤:</span>
                        <span>
                          -${activePoint.drawdownAmount.toFixed(2)} (-{activePoint.drawdownR}R)
                        </span>
                      </div>
                    )}
                    {activePoint.tags.length > 0 && (
                      <div className="pt-1 border-t border-[#2a2e39]/50 flex flex-wrap gap-1">
                        {activePoint.tags.map((t) => (
                          <span
                            key={t}
                            className="px-1 py-0.5 rounded text-[9px] bg-[#2962ff]/15 text-[#2962ff] border border-[#2962ff]/30 font-sans"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 3. Dual Ledger Comparison Section (双账本对照看板：实际执行 vs 挂机不动) */}
      <div
        className={`p-4 rounded-lg border flex flex-col transition-colors ${
          isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2a2e39]/50">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#8b5cf6]" />
            <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'} flex items-center gap-1.5`}>
              <span>双账本对照看板：实际执行 vs 挂机不动 (Dual Ledger)</span>
            </h3>
            <span className="text-[11px] text-[#787b86] ml-2">
              {executionModeFilter === 'manual' && '当前正在比对【手动主观回放】vs 纯挂机不动，精准检验主观干预是增益还是损耗'}
              {executionModeFilter === 'jump_to_exit' && '当前正在比对【直达止盈止损】vs 纯挂机不动（直达模式入场后自动推进至硬止盈止损）'}
              {executionModeFilter === 'all' && '每一笔单子同时记录实际管理与挂机不动的 R 值，精准诊断选点 vs 持仓管理'}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="px-2 py-0.5 rounded bg-[#089981]/20 text-[#089981] font-semibold border border-[#089981]/30">
              实际执行累计: {dualLedgerStats.actual.totalR >= 0 ? '+' : ''}{dualLedgerStats.actual.totalR} R
            </span>
            <span className="px-2 py-0.5 rounded bg-[#f59e0b]/20 text-[#f59e0b] font-semibold border border-[#f59e0b]/30">
              挂机不动累计: {dualLedgerStats.setAndForget.totalR >= 0 ? '+' : ''}{dualLedgerStats.setAndForget.totalR} R
            </span>
          </div>
        </div>

        {/* 3-Column Comparative Board: Actual vs Set & Forget vs Delta */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-3">
          {/* Column 1: 实际执行账本 */}
          <div
            className={`p-3.5 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between border-b border-[#2a2e39]/40 pb-2">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#089981]" />
                <span className={`font-bold text-xs ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  实际执行账本 (Actual Execution)
                </span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#089981]/15 text-[#089981] font-mono">
                {dualLedgerStats.actual.count} 笔
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-3 font-mono text-left text-[11px]">
              <div>
                <div className="text-[10px] text-[#787b86]">胜率 (胜/负)</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.actual.winRate >= 50 ? 'text-[#089981]' : 'text-[#e6a23c]'}`}>
                  {dualLedgerStats.actual.winRate}% ({dualLedgerStats.actual.winCount}胜/{dualLedgerStats.actual.lossCount}负)
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">累计 R</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.actual.totalR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {dualLedgerStats.actual.totalR >= 0 ? '+' : ''}{dualLedgerStats.actual.totalR} R
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">期望每笔 R (Avg R)</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.actual.avgR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {dualLedgerStats.actual.avgR >= 0 ? '+' : ''}{dualLedgerStats.actual.avgR} R
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">获利因子 (R-PF)</div>
                <div className={`font-bold mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {formatRatio(dualLedgerStats.actual.profitFactor)}
                </div>
              </div>
            </div>
          </div>

          {/* Column 2: 挂机不动账本 */}
          <div
            className={`p-3.5 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between border-b border-[#2a2e39]/40 pb-2">
              <div className="flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-[#f59e0b]" />
                <span className={`font-bold text-xs ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  挂机不动账本 (Set & Forget)
                </span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#f59e0b]/15 text-[#f59e0b] font-mono">
                初始硬TP/SL
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-3 font-mono text-left text-[11px]">
              <div>
                <div className="text-[10px] text-[#787b86]">胜率 (胜/负)</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.setAndForget.winRate >= 50 ? 'text-[#089981]' : 'text-[#e6a23c]'}`}>
                  {dualLedgerStats.setAndForget.winRate}% ({dualLedgerStats.setAndForget.winCount}胜/{dualLedgerStats.setAndForget.lossCount}负)
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">累计 R</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.setAndForget.totalR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {dualLedgerStats.setAndForget.totalR >= 0 ? '+' : ''}{dualLedgerStats.setAndForget.totalR} R
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">期望每笔 R (Avg R)</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.setAndForget.avgR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {dualLedgerStats.setAndForget.avgR >= 0 ? '+' : ''}{dualLedgerStats.setAndForget.avgR} R
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">获利因子 (R-PF)</div>
                <div className={`font-bold mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {formatRatio(dualLedgerStats.setAndForget.profitFactor)}
                </div>
              </div>
            </div>
          </div>

          {/* Column 3: 管理干预损益差值 (Delta) */}
          <div
            className={`p-3.5 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between border-b border-[#2a2e39]/40 pb-2">
              <div className="flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[#8b5cf6]" />
                <span className={`font-bold text-xs ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  管理干预差值 (Intervention Delta)
                </span>
              </div>
              <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold ${
                dualLedgerStats.delta.totalR > 0
                  ? 'bg-[#089981]/15 text-[#089981]'
                  : dualLedgerStats.delta.totalR < 0
                  ? 'bg-[#f23645]/15 text-[#f23645]'
                  : 'bg-slate-500/10 text-[#787b86]'
              }`}>
                Δ {dualLedgerStats.delta.totalR >= 0 ? '+' : ''}{dualLedgerStats.delta.totalR} R
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-3 font-mono text-left text-[11px]">
              <div>
                <div className="text-[10px] text-[#787b86]">胜率差值 (ΔWin%)</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.delta.winRate >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {dualLedgerStats.delta.winRate >= 0 ? '+' : ''}{dualLedgerStats.delta.winRate}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">累计 R 差值 (ΔTotal R)</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.delta.totalR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {dualLedgerStats.delta.totalR >= 0 ? '+' : ''}{dualLedgerStats.delta.totalR} R
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">期望 R 差值 (ΔAvg R)</div>
                <div className={`font-bold mt-0.5 ${dualLedgerStats.delta.avgR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {dualLedgerStats.delta.avgR >= 0 ? '+' : ''}{dualLedgerStats.delta.avgR} R/笔
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">管理影响性质</div>
                <div className="font-bold mt-0.5">
                  {dualLedgerStats.delta.avgR > 0 ? (
                    <span className="text-[#089981]">正向超额 (Alpha)</span>
                  ) : dualLedgerStats.delta.avgR < 0 ? (
                    <span className="text-[#f23645]">负向侵蚀 (Drag)</span>
                  ) : (
                    <span className="text-[#787b86]">中性无差异</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 智能诊断结论 (Actionable Diagnostic Summary) */}
        <div
          className={`mt-4 p-4 rounded-lg border flex items-start gap-3 ${
            dualLedgerStats.diagnosticType === 'warning'
              ? isDark
                ? 'bg-[#f23645]/10 border-[#f23645]/40 text-[#f23645]'
                : 'bg-[#ffebee] border-[#f23645]/30 text-[#f23645]'
              : dualLedgerStats.diagnosticType === 'entry_loose'
              ? isDark
                ? 'bg-[#e6a23c]/10 border-[#e6a23c]/40 text-[#e6a23c]'
                : 'bg-[#fff8e1] border-[#e6a23c]/30 text-[#b45309]'
              : dualLedgerStats.diagnosticType === 'alpha'
              ? isDark
                ? 'bg-[#089981]/10 border-[#089981]/40 text-[#089981]'
                : 'bg-[#e8f5e9] border-[#089981]/30 text-[#089981]'
              : isDark
              ? 'bg-[#1e222d] border-[#2a2e39] text-[#787b86]'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          {dualLedgerStats.diagnosticType === 'warning' ? (
            <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5 text-[#f23645]" />
          ) : dualLedgerStats.diagnosticType === 'entry_loose' ? (
            <ShieldAlert className="w-6 h-6 shrink-0 mt-0.5 text-[#e6a23c]" />
          ) : dualLedgerStats.diagnosticType === 'alpha' ? (
            <CheckCircle2 className="w-6 h-6 shrink-0 mt-0.5 text-[#089981]" />
          ) : (
            <CheckCircle2 className="w-6 h-6 shrink-0 mt-0.5 text-[#787b86]" />
          )}

          <div className="flex-1 text-[12px] leading-relaxed">
            <div className={`font-bold text-sm mb-1 ${isDark ? 'text-white' : 'text-slate-900'} flex items-center gap-2`}>
              <span>{dualLedgerStats.diagnosticTitle}</span>
            </div>
            <div className={`${isDark ? 'text-white' : 'text-slate-900'} font-normal opacity-95`}>
              {dualLedgerStats.diagnosticMessage}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Setup Attribution Matrix (形态收益归因矩阵) */}
      <div
        className={`p-4 rounded-lg border flex flex-col transition-colors ${
          isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2a2e39]/50">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#2962ff]" />
            <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              Setup 形态收益归因矩阵 (Setup Attribution Matrix)
            </h3>
            <span className="text-[11px] text-[#787b86] ml-2">
              横向对比不同交易形态信号的独立胜率、盈亏比与净 R 贡献
            </span>
          </div>
          <div className="text-[11px] text-[#787b86]">
            共归纳 {setupRows.length} 类交易形态
          </div>
        </div>

        <div className="overflow-x-auto mt-2">
          {setupRows.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#787b86]">
              暂无已打标签的交易记录。在交易历史中点击「标签」按钮为交易归类。
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr
                  className={`border-b text-[11px] transition-colors ${
                    isDark
                      ? 'bg-[#1e222d] text-[#787b86] border-[#2a2e39]'
                      : 'bg-slate-50 text-slate-500 border-slate-200'
                  }`}
                >
                  <th className="py-2 px-3 font-medium">Setup 形态标签</th>
                  <th
                    className="py-2 px-3 font-medium cursor-pointer hover:text-slate-900 dark:hover:text-white"
                    onClick={() => {
                      if (sortField === 'count') setSortAsc(!sortAsc);
                      else {
                        setSortField('count');
                        setSortAsc(false);
                      }
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <span>交易笔数 (占比)</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </div>
                  </th>
                  <th
                    className="py-2 px-3 font-medium cursor-pointer hover:text-slate-900 dark:hover:text-white"
                    onClick={() => {
                      if (sortField === 'winRate') setSortAsc(!sortAsc);
                      else {
                        setSortField('winRate');
                        setSortAsc(false);
                      }
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <span>胜率 (胜/负)</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </div>
                  </th>
                  <th
                    className="py-2 px-3 font-medium cursor-pointer hover:text-slate-900 dark:hover:text-white"
                    onClick={() => {
                      if (sortField === 'totalPnL') setSortAsc(!sortAsc);
                      else {
                        setSortField('totalPnL');
                        setSortAsc(false);
                      }
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <span>总盈亏 ($)</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </div>
                  </th>
                  <th
                    className="py-2 px-3 font-medium cursor-pointer hover:text-slate-900 dark:hover:text-white"
                    onClick={() => {
                      if (sortField === 'totalNetR') setSortAsc(!sortAsc);
                      else {
                        setSortField('totalNetR');
                        setSortAsc(false);
                      }
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <span>累计 R (净收益)</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </div>
                  </th>
                  <th
                    className="py-2 px-3 font-medium cursor-pointer hover:text-slate-900 dark:hover:text-white"
                    onClick={() => {
                      if (sortField === 'avgR') setSortAsc(!sortAsc);
                      else {
                        setSortField('avgR');
                        setSortAsc(false);
                      }
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <span>期望 R (R/笔)</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </div>
                  </th>
                  <th className="py-2 px-3 font-medium">平均盈亏比</th>
                  <th
                    className="py-2 px-3 font-medium cursor-pointer hover:text-slate-900 dark:hover:text-white"
                    onClick={() => {
                      if (sortField === 'profitFactor') setSortAsc(!sortAsc);
                      else {
                        setSortField('profitFactor');
                        setSortAsc(false);
                      }
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <span>利润因子 (PF)</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {setupRows.map((row) => {
                  const isZeroPnL = Math.abs(row.totalPnL) < 1e-9;
                  const isProfit = row.totalPnL > 0;
                  return (
                    <tr
                      key={row.tag}
                      className={`border-b transition-colors ${
                        isDark
                          ? 'border-[#2a2e39]/50 hover:bg-[#2a2e39]/60'
                          : 'border-slate-200/60 bg-white hover:bg-slate-100/80'
                      }`}
                    >
                      <td className="py-2 px-3 font-bold">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            row.tag === '未分类'
                              ? isDark
                                ? 'bg-slate-800 text-slate-400 border-slate-700'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                              : isDark
                              ? 'bg-[#2962ff]/15 text-[#2962ff] border-[#2962ff]/40'
                              : 'bg-[#eef3fd] text-[#2962ff] border-[#2962ff]/30'
                          }`}
                        >
                          {row.tag}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono">
                        <span className={isDark ? 'text-white' : 'text-slate-900'}>{row.count} 笔</span>
                        <span className="text-[#787b86] text-[10px] ml-1.5">({row.pct}%)</span>
                      </td>
                      <td className="py-2 px-3 font-mono">
                        <span
                          className={`font-semibold ${
                            row.winRate >= 50 ? 'text-[#089981]' : 'text-[#e6a23c]'
                          }`}
                        >
                          {row.winRate}%
                        </span>
                        <span className="text-[#787b86] text-[10px] ml-1">
                          ({row.winCount}胜/{row.lossCount}负)
                        </span>
                      </td>
                      <td
                        className={`py-2 px-3 font-mono font-bold ${
                          isZeroPnL
                            ? 'text-[#787b86]'
                            : isProfit
                            ? 'text-[#089981]'
                            : 'text-[#f23645]'
                        }`}
                      >
                        {isZeroPnL
                          ? '$0.00'
                          : `${isProfit ? '+' : '-'}$${Math.abs(row.totalPnL).toFixed(2)}`}
                      </td>
                      <td
                        className={`py-2 px-3 font-mono font-bold ${
                          row.totalNetR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                        }`}
                      >
                        {row.totalNetR >= 0 ? '+' : ''}{row.totalNetR} R
                      </td>
                      <td
                        className={`py-2 px-3 font-mono font-semibold ${
                          row.avgR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                        }`}
                      >
                        {row.avgR >= 0 ? '+' : ''}{row.avgR} R
                      </td>
                      <td className={`py-2 px-3 font-mono ${isDark ? 'text-white' : 'text-slate-900'}`}>
                        {formatRatio(row.avgWinLossRatio)}
                      </td>
                      <td className={`py-2 px-3 font-mono font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                        {formatRatio(row.profitFactor)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* 5. Intervention Analysis (交易干预损益评估) */}
      <div
        className={`p-4 rounded-lg border flex flex-col transition-colors ${
          isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2a2e39]/50">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#e6a23c]" />
            <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              交易干预损益评估 (Intervention Analysis)
            </h3>
            <span className="text-[11px] text-[#787b86] ml-2">
              量化统计心理干预（提前平仓/移损）到底是赚多亏少还是经常卖飞利润
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px]">
            <span className="px-2 py-0.5 rounded bg-[#089981]/20 text-[#089981] font-semibold border border-[#089981]/30">
              计划内出场: {interventionAnalysis.plannedMetrics.count} 笔
            </span>
            <span className="px-2 py-0.5 rounded bg-[#e6a23c]/20 text-[#e6a23c] font-semibold border border-[#e6a23c]/30">
              手动提前干预: {interventionAnalysis.manualMetrics.count} 笔
            </span>
          </div>
        </div>

        {/* Comparative Metric Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
          {/* Card A: 计划内出场 (Strict Execution) */}
          <div
            className={`p-3.5 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#089981]" />
                <span className={`font-bold text-xs ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  计划内出场 (Hit TP / Hit SL)
                </span>
              </div>
              <span className="text-[10px] text-[#787b86]">完全按规则执行</span>
            </div>

            <div className="grid grid-cols-4 gap-2 mt-3 pt-3 border-t border-[#2a2e39]/40 font-mono text-center">
              <div>
                <div className="text-[10px] text-[#787b86]">交易笔数</div>
                <div className={`font-bold text-xs mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {interventionAnalysis.plannedMetrics.count} 笔
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">胜率</div>
                <div
                  className={`font-bold text-xs mt-0.5 ${
                    interventionAnalysis.plannedMetrics.winRate >= 50
                      ? 'text-[#089981]'
                      : 'text-[#e6a23c]'
                  }`}
                >
                  {interventionAnalysis.plannedMetrics.winRate}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">累计 R</div>
                <div
                  className={`font-bold text-xs mt-0.5 ${
                    interventionAnalysis.plannedMetrics.totalR >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                  }`}
                >
                  {interventionAnalysis.plannedMetrics.totalR >= 0 ? '+' : ''}
                  {interventionAnalysis.plannedMetrics.totalR} R
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">期望每笔 R</div>
                <div
                  className={`font-bold text-xs mt-0.5 ${
                    interventionAnalysis.plannedMetrics.avgR >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                  }`}
                >
                  {interventionAnalysis.plannedMetrics.avgR >= 0 ? '+' : ''}
                  {interventionAnalysis.plannedMetrics.avgR} R
                </div>
              </div>
            </div>
          </div>

          {/* Card B: 手动提前干预 (Manual Intervention) */}
          <div
            className={`p-3.5 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-[#e6a23c]" />
                <span className={`font-bold text-xs ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  手动干预 / 提前平仓 (Intervened)
                </span>
              </div>
              <div className="flex items-center gap-1 text-[10px]">
                <span className="text-[#089981]">避险: {interventionAnalysis.avoidLossTradesCount}</span>
                <span className="text-[#787b86]">|</span>
                <span className="text-[#f23645]">卖飞: {interventionAnalysis.fearExitTradesCount}</span>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 mt-3 pt-3 border-t border-[#2a2e39]/40 font-mono text-center">
              <div>
                <div className="text-[10px] text-[#787b86]">交易笔数</div>
                <div className={`font-bold text-xs mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {interventionAnalysis.manualMetrics.count} 笔
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">胜率</div>
                <div
                  className={`font-bold text-xs mt-0.5 ${
                    interventionAnalysis.manualMetrics.winRate >= 50
                      ? 'text-[#089981]'
                      : 'text-[#e6a23c]'
                  }`}
                >
                  {interventionAnalysis.manualMetrics.winRate}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">累计 R</div>
                <div
                  className={`font-bold text-xs mt-0.5 ${
                    interventionAnalysis.manualMetrics.totalR >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                  }`}
                >
                  {interventionAnalysis.manualMetrics.totalR >= 0 ? '+' : ''}
                  {interventionAnalysis.manualMetrics.totalR} R
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#787b86]">期望每笔 R</div>
                <div
                  className={`font-bold text-xs mt-0.5 ${
                    interventionAnalysis.manualMetrics.avgR >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                  }`}
                >
                  {interventionAnalysis.manualMetrics.avgR >= 0 ? '+' : ''}
                  {interventionAnalysis.manualMetrics.avgR} R
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Actionable Diagnostic Insight Callout */}
        <div
          className={`mt-4 p-3.5 rounded-lg border flex items-start gap-3 ${
            chronologicalTrades.length === 0
              ? isDark
                ? 'bg-[#1e222d]/60 border-[#2a2e39] text-[#d1d4dc]'
                : 'bg-slate-50 border-slate-200 text-slate-600'
              : interventionAnalysis.manualMetrics.count === 0
              ? isDark
                ? 'bg-[#089981]/10 border-[#089981]/30 text-[#089981]'
                : 'bg-[#e8f5e9] border-[#089981]/20 text-[#089981]'
              : interventionAnalysis.deltaAvgR < 0
              ? isDark
                ? 'bg-[#f23645]/10 border-[#f23645]/30 text-[#f23645]'
                : 'bg-[#ffebee] border-[#f23645]/20 text-[#f23645]'
              : interventionAnalysis.deltaAvgR === 0
              ? isDark
                ? 'bg-[#1e222d]/60 border-[#2a2e39] text-[#d1d4dc]'
                : 'bg-slate-50 border-slate-200 text-slate-600'
              : isDark
              ? 'bg-[#089981]/10 border-[#089981]/30 text-[#089981]'
              : 'bg-[#e8f5e9] border-[#089981]/20 text-[#089981]'
          }`}
        >
          {chronologicalTrades.length === 0 || interventionAnalysis.deltaAvgR === 0 ? (
            <Activity className="w-5 h-5 shrink-0 mt-0.5 text-[#787b86]" />
          ) : interventionAnalysis.manualMetrics.count === 0 ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          ) : interventionAnalysis.deltaAvgR < 0 ? (
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          )}

          <div className="flex-1 text-[11px] leading-relaxed">
            {chronologicalTrades.length === 0 ? (
              <div>
                <span className="font-bold text-xs">暂无已平仓交易数据：</span>
                完成首笔平仓交易后，系统将自动评估手动提前干预与计划出场对净 R 的影响。
              </div>
            ) : interventionAnalysis.manualMetrics.count === 0 ? (
              <div>
                <span className="font-bold text-xs">执行诊断良好：</span>
                所有已平仓交易均严格按既定止盈 (TP) 与止损 (SL) 执行出场，未发生任何中途盘感干预。保持高度纪律性！
              </div>
            ) : interventionAnalysis.deltaAvgR < 0 ? (
              <div>
                <span className="font-bold text-xs">⚠️ 干预诊断警报（存在提前落袋卖飞偏好）：</span>
                数据分析显示，这批手动干预交易实际平均每笔收益为{' '}
                <strong className="font-mono">
                  {interventionAnalysis.manualMetrics.avgR >= 0 ? '+' : ''}
                  {interventionAnalysis.manualMetrics.avgR} R
                </strong>
                ，若严格按初始止损止盈挂机不动 (Set & Forget) 平均每笔为{' '}
                <strong className="font-mono">
                  {interventionAnalysis.counterfactualAvgR >= 0 ? '+' : ''}
                  {interventionAnalysis.counterfactualAvgR} R
                </strong>
                ，少赚了{' '}
                <strong className={`font-mono ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {Math.abs(interventionAnalysis.deltaAvgR).toFixed(2)} R/笔
                </strong>
                。
                说明您在浮盈时容易产生利润回吐恐惧，提前出场或主观移损切断了趋势单的奔跑空间。
                <strong className="underline ml-1">建议：下完单后避免频繁盯盘，坚决执行既定止盈计划。</strong>
              </div>
            ) : interventionAnalysis.deltaAvgR === 0 ? (
              <div>
                <span className="font-bold text-xs">ℹ️ 干预诊断中性（与挂机基准持平）：</span>
                这批手动干预交易实际平均每笔收益为{' '}
                <strong className="font-mono">
                  {interventionAnalysis.manualMetrics.avgR >= 0 ? '+' : ''}
                  {interventionAnalysis.manualMetrics.avgR} R
                </strong>
                ，与这批交易挂机不动的基准 ({interventionAnalysis.counterfactualAvgR >= 0 ? '+' : ''}
                {interventionAnalysis.counterfactualAvgR} R) 基本持平 (差值 0.00 R/笔)。
              </div>
            ) : (
              <div>
                <span className="font-bold text-xs">✅ 干预诊断良好（有效避险减亏）：</span>
                数据分析显示，这批手动干预交易实际平均每笔收益 (
                <strong className="font-mono">
                  {interventionAnalysis.manualMetrics.avgR >= 0 ? '+' : ''}
                  {interventionAnalysis.manualMetrics.avgR} R
                </strong>
                ) 相较同批交易严格挂机不动 (
                <strong className="font-mono">
                  {interventionAnalysis.counterfactualAvgR >= 0 ? '+' : ''}
                  {interventionAnalysis.counterfactualAvgR} R
                </strong>
                ) 高出{' '}
                <strong className="font-mono">
                  +{interventionAnalysis.deltaAvgR.toFixed(2)} R
                </strong>
                。在盘口出现明确形态反转时，您的果断干预有效保护了账户本金，减少了不必要的回撤。请继续保持理性的盘感减损策略！
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 6. Entry Quality & MAE/MFE Insights (入场质量与过山车诊断) */}
      <div
        data-testid="mae-mfe-insights-section"
        className={`p-4 rounded-lg border flex flex-col transition-colors ${
          isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2a2e39]/50">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#8b5cf6]" />
            <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              入场质量与过山车诊断 (Entry Quality & MAE/MFE Insights)
            </h3>
            <span className="text-[11px] text-[#787b86] ml-2">
              评估入场精度、浮盈保护能力与极限浮亏承受度，拒绝过山车亏损
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px]">
            <span
              data-testid="mae-mfe-trade-count"
              className="px-2 py-0.5 rounded bg-[#8b5cf6]/20 text-[#a78bfa] font-semibold border border-[#8b5cf6]/30"
            >
              已统计交易: {maeMfeAnalysis.count} 笔
            </span>
          </div>
        </div>

        {/* 5 Diagnostic KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mt-3">
          {/* Card 1: Average MFE */}
          <div
            className={`p-3 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="text-[10px] text-[#787b86] flex items-center justify-between">
              <span>平均最大浮盈 (Avg MFE)</span>
              <TrendingUp className="w-3.5 h-3.5 text-[#089981]" />
            </div>
            <div
              data-testid="avg-mfe-value"
              className="font-mono font-bold text-base mt-1 text-[#089981]"
            >
              +{maeMfeAnalysis.avgMfe} R
            </div>
            <div className="text-[9px] text-[#787b86] mt-1">
              持仓期间平均触及的盈利极值
            </div>
          </div>

          {/* Card 2: Average MAE */}
          <div
            className={`p-3 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="text-[10px] text-[#787b86] flex items-center justify-between">
              <span>平均最大浮亏 (Avg MAE)</span>
              <TrendingDown className="w-3.5 h-3.5 text-[#f23645]" />
            </div>
            <div
              data-testid="avg-mae-value"
              className="font-mono font-bold text-base mt-1 text-[#f23645]"
            >
              {maeMfeAnalysis.avgMae} R
            </div>
            <div className="text-[9px] text-[#787b86] mt-1">
              持仓期间平均经历的极限回撤
            </div>
          </div>

          {/* Card 3: Rollercoaster Rate */}
          <div
            className={`p-3 rounded-lg border flex flex-col justify-between ${
              maeMfeAnalysis.rollercoasterRate > 15
                ? isDark
                  ? 'bg-[#f23645]/10 border-[#f23645]/30'
                  : 'bg-red-50 border-red-200'
                : isDark
                ? 'bg-[#000000]/40 border-[#2a2e39]'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="text-[10px] text-[#787b86] flex items-center justify-between">
              <span>过山车比率 (Rollercoaster)</span>
              <AlertTriangle
                className={`w-3.5 h-3.5 ${
                  maeMfeAnalysis.rollercoasterRate > 15 ? 'text-[#f23645]' : 'text-[#e6a23c]'
                }`}
              />
            </div>
            <div
              data-testid="rollercoaster-rate-value"
              className={`font-mono font-bold text-base mt-1 ${
                maeMfeAnalysis.rollercoasterRate > 15 ? 'text-[#f23645]' : 'text-[#e6a23c]'
              }`}
            >
              {maeMfeAnalysis.rollercoasterRate}%
              <span className="text-[10px] font-normal text-[#787b86] ml-1">
                ({maeMfeAnalysis.rollercoasterCount} 笔)
              </span>
            </div>
            <div className="text-[9px] text-[#787b86] mt-1">
              浮盈 ≥ +1.5R 却最终转亏或打平
            </div>
          </div>

          {/* Card 4: Near-Death Rate */}
          <div
            className={`p-3 rounded-lg border flex flex-col justify-between ${
              isDark ? 'bg-[#000000]/40 border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="text-[10px] text-[#787b86] flex items-center justify-between">
              <span>极限洗盘率 (Near-Death)</span>
              <Activity className="w-3.5 h-3.5 text-[#3b82f6]" />
            </div>
            <div
              data-testid="near-death-rate-value"
              className="font-mono font-bold text-base mt-1 text-[#3b82f6]"
            >
              {maeMfeAnalysis.nearDeathRate}%
              <span className="text-[10px] font-normal text-[#787b86] ml-1">
                ({maeMfeAnalysis.nearDeathCount} 笔)
              </span>
            </div>
            <div className="text-[9px] text-[#787b86] mt-1">
              盈利交易中曾经历 MAE ≤ -0.8R
            </div>
          </div>

          {/* Card 5: Trade Patience / Avg Bars Watched */}
          <div
            className={`p-3 rounded-lg border flex flex-col justify-between ${
              patienceAnalysis.count > 0 && patienceAnalysis.avgBars < 10
                ? isDark
                  ? 'bg-[#e6a23c]/10 border-[#e6a23c]/30'
                  : 'bg-amber-50 border-amber-200'
                : patienceAnalysis.count > 0 && patienceAnalysis.avgBars >= 30 && patienceAnalysis.avgBars <= 60
                ? isDark
                  ? 'bg-[#089981]/10 border-[#089981]/30'
                  : 'bg-emerald-50 border-emerald-200'
                : isDark
                ? 'bg-[#000000]/40 border-[#2a2e39]'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="text-[10px] text-[#787b86] flex items-center justify-between">
              <span>开仓前平均观望 (Patience)</span>
              <Eye
                className={`w-3.5 h-3.5 ${
                  patienceAnalysis.count > 0 && patienceAnalysis.avgBars < 10
                    ? 'text-[#e6a23c]'
                    : patienceAnalysis.count > 0 && patienceAnalysis.avgBars >= 30 && patienceAnalysis.avgBars <= 60
                    ? 'text-[#089981]'
                    : 'text-[#8b5cf6]'
                }`}
              />
            </div>
            <div
              data-testid="avg-bars-watched-value"
              className={`font-mono font-bold text-base mt-1 ${
                patienceAnalysis.count > 0 && patienceAnalysis.avgBars < 10
                  ? 'text-[#e6a23c]'
                  : patienceAnalysis.count > 0 && patienceAnalysis.avgBars >= 30 && patienceAnalysis.avgBars <= 60
                  ? 'text-[#089981]'
                  : 'text-[#a78bfa]'
              }`}
            >
              {patienceAnalysis.count > 0 ? `${patienceAnalysis.avgBars} 根` : '-'}
              {patienceAnalysis.count > 0 && (
                <span className="text-[10px] font-normal text-[#787b86] ml-1">
                  (中位: {patienceAnalysis.medianBars}根)
                </span>
              )}
            </div>
            <div className="text-[9px] text-[#787b86] mt-1">
              {patienceAnalysis.count === 0
                ? '步进或切片开仓等待根数'
                : patienceAnalysis.avgBars < 10
                ? '⚠️ 观望偏少，谨防急躁追单'
                : patienceAnalysis.avgBars > 60
                ? '🛡️ 选择性极高，形态严格等待'
                : '🎯 耐心等待形态走出，观望充分'}
            </div>
          </div>
        </div>

        {/* Diagnosis & Actionable Takeaways */}
        <div
          data-testid="mae-mfe-diagnostic-box"
          className={`mt-4 p-3 rounded-lg border text-[11px] leading-relaxed ${
            isDark ? 'bg-[#000000]/60 border-[#2a2e39]' : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          {maeMfeAnalysis.count === 0 && patienceAnalysis.count === 0 ? (
            <div className="text-[#787b86]">
              暂无包含完整 MAE / MFE 与开仓观望数据的交易。完成模拟交易或极速刷题后将自动呈现入场质量与过山车诊断。
            </div>
          ) : maeMfeAnalysis.rollercoasterRate > 15 ? (
            <div className="space-y-1">
              <div className="font-bold text-[#f23645] flex items-center gap-1">
                <span>⚠️ 过山车比率偏高 ({maeMfeAnalysis.rollercoasterRate}%)</span>
              </div>
              <div>
                统计表明您有较多交易在触及 +1.5R 丰厚利润后未能落袋，最终被反噬至保本甚至止损。
                <strong className="underline ml-1">
                  建议策略：在行情达到 +1R 或 +1.5R 时启动移动止损 (Trailing SL) 或分批锁定利润，切勿让暴利单演变为亏损！
                </strong>
              </div>
            </div>
          ) : maeMfeAnalysis.nearDeathRate > 25 ? (
            <div className="space-y-1">
              <div className="font-bold text-[#e6a23c] flex items-center gap-1">
                <span>⚠️ 极限洗盘率偏高 ({maeMfeAnalysis.nearDeathRate}%)</span>
              </div>
              <div>
                您的盈利交易经常经历接近止损位 (MAE ≤ -0.8R) 的极限煎熬拉回。这通常表明入场位置过于激进（追高杀跌）或止损设置过紧。
                <strong className="underline ml-1">
                  建议策略：等待小周期确认或二次回踩结构（Higher Low / Lower High）再行开仓，以降低入场即深套的心理压力。
                </strong>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="font-bold text-[#089981] flex items-center gap-1">
                <span>✅ 入场质量与持仓管理表现优异</span>
              </div>
              <div>
                数据分析显示：平均最大浮盈 (+{maeMfeAnalysis.avgMfe}R) 显著压制平均浮亏 ({maeMfeAnalysis.avgMae}R)，过山车率仅为 {maeMfeAnalysis.rollercoasterRate}%。
                入场位置具备良好的盈亏比优势且浮盈保护得当，请继续严格保持当前的入场与风控体系！
              </div>
            </div>
          )}

          {patienceAnalysis.count > 0 && (
            <div className="pt-2.5 border-t border-[#2a2e39]/40 mt-2.5 text-[11px] leading-relaxed">
              <span className="font-semibold text-[#8b5cf6]">⏳ 交易耐受度与开仓节奏诊断：</span>
              您平均每看{' '}
              <strong className="text-white dark:text-white font-mono">{patienceAnalysis.avgBars}</strong>{' '}
              根 K 线开一笔单（中位数 {patienceAnalysis.medianBars} 根，区间 {patienceAnalysis.minBars}~{patienceAnalysis.maxBars} 根）。
              {patienceAnalysis.avgBars < 10
                ? ' 当前开仓观望柱数偏低，操作节奏较为急促，可能存在追单偏向。建议拉长形态孕育与确认周期。'
                : patienceAnalysis.avgBars > 60
                ? ' 观望极为充分、出手门槛高，具备很强的自律性；需注意防范过度迟疑而踏空最佳顺势切入点。'
                : ' 耐心等待形态走出，观望充分，节奏张弛有度！'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
