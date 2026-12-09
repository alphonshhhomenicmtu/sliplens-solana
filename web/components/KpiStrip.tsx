import type { ClmmBacktestSummary, SlippagePoint } from '../../src/quant/types';
import { formatBps, formatCompactUsd, formatPct, formatUsd } from '../format';

interface KpiStripProps {
  summary: ClmmBacktestSummary;
  customSlippage: SlippagePoint;
}

export function KpiStrip({ summary, customSlippage }: KpiStripProps) {
  const pnlClass = summary.netLpPnlUsd >= 0 ? 'pos' : 'neg';
  const vsHodlClass = summary.netVsHodlUsd >= 0 ? 'pos' : 'neg';
  const sortinoText = summary.sortinoRatio === null ? '∞' : summary.sortinoRatio.toFixed(2);
  const calmarText = summary.calmarRatio === null ? '-' : summary.calmarRatio.toFixed(2);
  const exitBadge =
    summary.endedOutOfRange === 'in_range'
      ? 'IN RANGE'
      : summary.endedOutOfRange === 'below'
        ? 'BELOW RANGE'
        : 'ABOVE RANGE';

  const slipClass =
    !customSlippage.executable || customSlippage.totalCostBps >= 200
      ? 'neg'
      : customSlippage.totalCostBps >= 50
        ? 'warn'
        : 'gold';

  return (
    <section className="kpi-grid" aria-label="Backtest & Execution KPIs">
      <div className="kpi-card">
        <div className="kpi-label">
          <span>Net LP PnL</span>
          <span className={pnlClass}>{formatPct(summary.netLpPnlPct, true, 2)}</span>
        </div>
        <div className={`kpi-value ${pnlClass}`}>{formatUsd(summary.netLpPnlUsd, true)}</div>
        <div className="kpi-sub">
          vs HODL:{' '}
          <span className={vsHodlClass}>
            {formatUsd(summary.netVsHodlUsd, true)} ({formatPct(summary.netVsHodlPct, true, 1)})
          </span>
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Fees vs IL Drag</span>
          <span className="gold">{summary.feeAprPct.toFixed(1)}% APR</span>
        </div>
        <div className="kpi-value">
          <span className="pos">+{formatUsd(summary.totalFeesEarnedUsd)}</span>
        </div>
        <div className="kpi-sub">
          IL: <span className="neg">{formatUsd(summary.impermanentLossUsd)}</span> ({summary.impermanentLossPct.toFixed(2)}%)
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Time In Range</span>
          <span className={summary.endedOutOfRange === 'in_range' ? 'pos' : 'warn'}>{exitBadge}</span>
        </div>
        <div className="kpi-value gold">{summary.timeInRangePct.toFixed(1)}%</div>
        <div className="kpi-sub">
          Eff: {summary.capitalEfficiencyMultiplier.toFixed(1)}× · Share: {summary.activeLiquiditySharePct.toFixed(3)}%
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Max Drawdown</span>
          <span className="neg">VaR95 {summary.var95PeriodPct.toFixed(1)}%</span>
        </div>
        <div className="kpi-value neg">{summary.maxDrawdownPct.toFixed(2)}%</div>
        <div className="kpi-sub">
          HODL {summary.hodlMaxDrawdownPct.toFixed(1)}% · BE {summary.breakevenAprPct.toFixed(0)}% APR
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Sharpe / Sortino</span>
          <span>Cal {calmarText}</span>
        </div>
        <div className="kpi-value">
          <span className={summary.sharpeRatio >= 0 ? 'pos' : 'neg'}>
            {summary.sharpeRatio.toFixed(2)}
          </span>
          <span style={{ color: '#475569', margin: '0 4px' }}>/</span>
          <span>{sortinoText}</span>
        </div>
        <div className="kpi-sub">
          Vol {summary.annualizedVolatilityPct.toFixed(1)}% · {summary.durationDays.toFixed(0)}d ({summary.candleCount} bars)
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Swap @ {formatCompactUsd(customSlippage.tradeSizeUsd)}</span>
          <span className={customSlippage.spilledOutOfCoreTicks ? 'neg' : 'pos'}>
            {customSlippage.spilledOutOfCoreTicks ? 'CLIFF' : 'CORE'}
          </span>
        </div>
        <div className={`kpi-value ${slipClass}`}>
          {customSlippage.executable ? formatBps(customSlippage.totalCostBps) : 'BLOCKED'}
        </div>
        <div className="kpi-sub">
          Imp {customSlippage.priceImpactBps.toFixed(1)}bp · Drag {formatUsd(-customSlippage.executionLossUsd)}
        </div>
      </div>
    </section>
  );
}
