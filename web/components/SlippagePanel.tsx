import { Activity } from 'lucide-react';
import { computePoolSwapImpact, cpmmSwapImpact } from '../../src/quant/slippage';
import type { PoolExecutionAnalysis, PoolMetadata } from '../../src/quant/types';
import { formatBps, formatCompactUsd, formatUsd } from '../format';

interface SlippagePanelProps {
  pool: PoolMetadata;
  analysis: PoolExecutionAnalysis;
}

const WIDTH = 620;
const HEIGHT = 188;
const PAD = { top: 14, right: 16, bottom: 26, left: 56 };
const CURVE_SIZES = [
  1_000, 2_500, 5_000, 10_000, 20_000, 35_000, 50_000, 75_000, 100_000, 150_000, 200_000, 250_000,
];

export function SlippagePanel({ pool, analysis }: SlippagePanelProps) {
  const poolCurve = CURVE_SIZES.map((sz) => computePoolSwapImpact(pool, sz));
  const cpmmCurve = CURVE_SIZES.map((sz) => cpmmSwapImpact(sz, pool.tvlUsd, pool.feeBps));

  const maxBps = Math.max(
    25,
    ...poolCurve.map((p) => (p.executable ? p.totalCostBps : 1000)),
    ...cpmmCurve.map((p) => (p.executable ? p.totalCostBps : 1000)),
    analysis.customPoint.executable ? analysis.customPoint.totalCostBps : 0,
  );
  const yMax = Math.min(10_000, maxBps * 1.12);

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;

  // Log-like monotonic X mapping across [$1k, $250k] so small & institutional sizes are both legible
  const logMin = Math.log10(1_000);
  const logMax = Math.log10(250_000);
  const xOfSize = (sz: number) => {
    const clamped = Math.max(1_000, Math.min(250_000, sz));
    return PAD.left + ((Math.log10(clamped) - logMin) / (logMax - logMin)) * plotW;
  };
  const yOfBps = (bps: number) =>
    PAD.top + (1 - Math.min(yMax, Math.max(0, bps)) / yMax) * plotH;

  const activePath = poolCurve
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOfSize(p.tradeSizeUsd).toFixed(2)},${yOfBps(p.totalCostBps).toFixed(2)}`)
    .join(' ');
  const cpmmPath = cpmmCurve
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOfSize(p.tradeSizeUsd).toFixed(2)},${yOfBps(p.totalCostBps).toFixed(2)}`)
    .join(' ');

  const xAxisSizes = [1_000, 10_000, 50_000, 250_000];
  const yTicks = [0, yMax * 0.33, yMax * 0.66, yMax];

  const customX = xOfSize(analysis.customPoint.tradeSizeUsd);
  const customY = yOfBps(analysis.customPoint.totalCostBps);

  return (
    <section className="panel" aria-label="Execution Slippage Analyzer">
      <div className="panel-header" style={{ marginBottom: 8 }}>
        <div>
          <div className="panel-title">
            <Activity size={14} className="gold" />
            Execution Slippage &amp; Tick-Cliff Impact
          </div>
          <div className="panel-subtitle">
            {pool.poolModel.toUpperCase()} depth curve vs full-range CPMM baseline · Log ticket axis ($1k–$250k)
          </div>
        </div>
        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: '#E8C964' }} />
            Active Pool ({pool.poolModel.toUpperCase()})
          </span>
          {pool.poolModel === 'clmm' && (
            <span className="legend-item">
              <span className="legend-swatch dashed" style={{ color: '#64748B' }} />
              CPMM Ref
            </span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="svg-chart"
        role="img"
        aria-label="Execution slippage versus trade size curve"
      >
        {yTicks.map((val, i) => {
          const y = yOfBps(val);
          return (
            <g key={`sy-${i}`}>
              <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y} y2={y} stroke="#1B2433" />
              <text
                x={PAD.left - 8}
                y={y + 3.5}
                textAnchor="end"
                fill="#64748B"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {val >= 1000 ? `${(val / 100).toFixed(0)}%` : `${val.toFixed(0)}bp`}
              </text>
            </g>
          );
        })}

        {xAxisSizes.map((sz) => {
          const x = xOfSize(sz);
          return (
            <g key={`sx-${sz}`}>
              <line x1={x} x2={x} y1={PAD.top} y2={PAD.top + plotH} stroke="#151D2B" />
              <text
                x={x}
                y={HEIGHT - 6}
                textAnchor="middle"
                fill="#64748B"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatCompactUsd(sz)}
              </text>
            </g>
          );
        })}

        {pool.poolModel === 'clmm' && (
          <path d={cpmmPath} fill="none" stroke="#64748B" strokeDasharray="4 4" strokeWidth="1.5" />
        )}
        <path d={activePath} fill="none" stroke="#E8C964" strokeWidth="2.2" />

        {/* Ladder dots */}
        {analysis.ladder.map((pt) => (
          <circle
            key={`ld-${pt.tradeSizeUsd}`}
            cx={xOfSize(pt.tradeSizeUsd)}
            cy={yOfBps(pt.totalCostBps)}
            r="3.2"
            fill={pt.spilledOutOfCoreTicks ? '#F87171' : '#34D399'}
            stroke="#06080B"
            strokeWidth="1.2"
          />
        ))}

        {/* Custom Ticket Pin */}
        <line
          x1={customX}
          x2={customX}
          y1={PAD.top}
          y2={PAD.top + plotH}
          stroke="#E8C964"
          strokeOpacity="0.45"
          strokeDasharray="2 3"
        />
        <circle cx={customX} cy={customY} r="5.5" fill="#E8C964" stroke="#06080B" strokeWidth="2" />
      </svg>

      {/* Slippage Ladder Table */}
      <div style={{ overflowX: 'auto', marginTop: 8 }}>
      <table className="data-table">
        <thead>
          <tr>
            <th>Ticket Size</th>
            <th className="num">Pool Fee</th>
            <th className="num">Price Impact</th>
            <th className="num">Total Cost</th>
            <th className="num">USD Drag</th>
            <th className="num">Depth Regime</th>
          </tr>
        </thead>
        <tbody>
          {analysis.ladder.map((pt) => {
            const isCloseToCustom = Math.abs(pt.tradeSizeUsd - analysis.customPoint.tradeSizeUsd) < 500;
            const regimeClass = !pt.executable
              ? 'bad'
              : pt.spilledOutOfCoreTicks || pt.priceImpactBps >= 200
                ? 'bad'
                : pt.priceImpactBps >= 40
                  ? 'warn'
                  : 'ok';
            const regimeLabel = !pt.executable
              ? 'BLOCKED'
              : pt.spilledOutOfCoreTicks
                ? 'TICK CLIFF'
                : pt.priceImpactBps >= 40
                  ? 'ELEVATED'
                  : 'CORE OK';

            return (
              <tr key={pt.tradeSizeUsd} className={isCloseToCustom ? 'highlight-row' : ''}>
                <td>{formatCompactUsd(pt.tradeSizeUsd)}</td>
                <td className="num">{pt.feeBps.toFixed(1)} bp</td>
                <td className="num">{formatBps(pt.priceImpactBps)}</td>
                <td className={`num ${pt.totalCostBps >= 150 ? 'neg' : pt.totalCostBps >= 40 ? 'warn' : 'gold'}`}>
                  {formatBps(pt.totalCostBps)}
                </td>
                <td className="num neg">-{formatUsd(pt.executionLossUsd)}</td>
                <td className="num">
                  <span className={`mini-pill ${regimeClass}`}>{regimeLabel}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>

      <div className="pool-stats-strip">
        <div className="stat-mini">
          <span className="stat-mini-label">Pool TVL</span>
          <span className="stat-mini-val">{formatCompactUsd(pool.tvlUsd)}</span>
        </div>
        <div className="stat-mini">
          <span className="stat-mini-label">24h Volume</span>
          <span className="stat-mini-val">{formatCompactUsd(pool.volume24hUsd)}</span>
        </div>
        <div className="stat-mini">
          <span className="stat-mini-label">24h Vol / TVL</span>
          <span className="stat-mini-val">{analysis.health.volumeToTvlRatio.toFixed(2)}×</span>
        </div>
        <div className="stat-mini">
          <span className="stat-mini-label">Hist. Peak-Trough</span>
          <span className="stat-mini-val neg">{analysis.health.historicalPeakToTroughPct.toFixed(1)}%</span>
        </div>
      </div>
    </section>
  );
}
