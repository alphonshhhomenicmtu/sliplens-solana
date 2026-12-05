import { useState } from 'react';
import type { ClmmBacktestResult, PoolMetadata } from '../../src/quant/types';
import {
  formatFullUtcDate,
  formatPrice,
  formatShortUtcDate,
  formatUsd,
} from '../format';

interface EquityChartProps {
  result: ClmmBacktestResult;
  pool: PoolMetadata;
}

const WIDTH = 820;
const HEIGHT = 268;
const PAD = { top: 28, right: 16, bottom: 28, left: 66 };

export function EquityChart({ result, pool }: EquityChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { timeline, summary } = result;

  if (timeline.length < 2) {
    return (
      <div className="panel">
        <div className="panel-title">Equity vs HODL Trajectory</div>
        <p style={{ color: '#94a3b8' }}>Insufficient OHLCV candles to render curve.</p>
      </div>
    );
  }

  const allVals = timeline.flatMap((pt) => [
    pt.lpTotalEquityUsd,
    pt.hodlValueUsd,
    pt.lpValueExFeesUsd,
  ]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const span = Math.max(rawMax - rawMin, summary.positionUsd * 0.04, 1);
  const yMin = Math.max(0, rawMin - span * 0.08);
  const yMax = rawMax + span * 0.08;

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;

  const xOf = (idx: number) => PAD.left + (idx / (timeline.length - 1)) * plotW;
  const yOf = (val: number) => PAD.top + (1 - (val - yMin) / (yMax - yMin)) * plotH;

  const buildPath = (getter: (p: (typeof timeline)[number]) => number) =>
    timeline
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(2)},${yOf(getter(p)).toFixed(2)}`)
      .join(' ');

  const lpPath = buildPath((p) => p.lpTotalEquityUsd);
  const hodlPath = buildPath((p) => p.hodlValueUsd);
  const exFeePath = buildPath((p) => p.lpValueExFeesUsd);
  const areaPath = `${lpPath} L${xOf(timeline.length - 1).toFixed(2)},${(PAD.top + plotH).toFixed(
    2,
  )} L${xOf(0).toFixed(2)},${(PAD.top + plotH).toFixed(2)} Z`;

  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);
  const xTickCount = 6;
  const xTickIndices = Array.from({ length: xTickCount }, (_, i) =>
    Math.round((i * (timeline.length - 1)) / (xTickCount - 1)),
  );

  const activeIdx = hoverIdx ?? timeline.length - 1;
  const activePt = timeline[activeIdx]!;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const clamped = Math.max(PAD.left, Math.min(PAD.left + plotW, relX));
    const frac = (clamped - PAD.left) / plotW;
    const idx = Math.round(frac * (timeline.length - 1));
    setHoverIdx(Math.max(0, Math.min(timeline.length - 1, idx)));
  };

  return (
    <div className="panel">
      <div className="panel-header" style={{ marginBottom: 8 }}>
        <div>
          <div className="panel-title">
            Concentrated-LP Equity vs Passive HODL
            <span className="dex-tag">{pool.pairName}</span>
          </div>
          <div className="panel-subtitle">
            Includes net LP fee accrual ({100 - pool.protocolFeeCutPct}% share) minus Solana gas/rebalance friction
          </div>
        </div>
        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: '#E8C964' }} />
            LP Total Equity
          </span>
          <span className="legend-item">
            <span className="legend-swatch dashed" style={{ color: '#94A3B8' }} />
            Passive HODL
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: '#38BDF8', opacity: 0.7 }} />
            LP Ex-Fees
          </span>
        </div>
      </div>

      {/* Live Hover Telemetry Bar */}
      <div className="hover-strip">
        <span style={{ color: '#e2e8f0' }}>{formatFullUtcDate(activePt.timestamp)}</span>
        <span>
          Spot: <strong style={{ color: '#f1f5f9' }}>{formatPrice(activePt.price)}</strong> {pool.quoteSymbol}
        </span>
        <span>
          LP Total: <strong className="gold">{formatUsd(activePt.lpTotalEquityUsd)}</strong>
        </span>
        <span>
          HODL: <strong style={{ color: '#cbd5e1' }}>{formatUsd(activePt.hodlValueUsd)}</strong>
        </span>
        <span>
          Fees: <strong className="pos">+{formatUsd(activePt.cumulativeFeesUsd)}</strong>
        </span>
        <span>
          IL: <strong className="neg">{formatUsd(activePt.impermanentLossUsd)}</strong>
        </span>
        <span>
          In-Range:{' '}
          <strong className={activePt.inRangeFraction > 0 ? 'pos' : 'neg'}>
            {(activePt.inRangeFraction * 100).toFixed(0)}%
          </strong>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="svg-chart"
        role="img"
        aria-label="Concentrated LP Equity versus HODL chart"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="goldEquityFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#D4AF37" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#D4AF37" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Top in-range status ribbon */}
        {timeline.map((pt, i) => {
          if (i === timeline.length - 1) return null;
          const x1 = xOf(i);
          const x2 = xOf(i + 1);
          const inRange = pt.inRangeFraction > 0;
          return (
            <rect
              key={`r-${i}`}
              x={x1}
              y={5}
              width={Math.max(1, x2 - x1)}
              height={4}
              fill={inRange ? '#34D399' : '#F87171'}
              fillOpacity={inRange ? 0.55 : 0.6}
            />
          );
        })}
        <text x={PAD.left} y={18} fill="#64748B" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
          RANGE ACTIVITY: GREEN = IN RANGE · RED = OUT OF RANGE (ZERO FEES)
        </text>

        {/* Horizontal gridlines & Y labels */}
        {yTicks.map((val, i) => {
          const y = yOf(val);
          return (
            <g key={`y-${i}`}>
              <line
                x1={PAD.left}
                x2={WIDTH - PAD.right}
                y1={y}
                y2={y}
                stroke="#1B2433"
                strokeWidth="1"
              />
              <text
                x={PAD.left - 8}
                y={y + 3.5}
                textAnchor="end"
                fill="#64748B"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatUsd(val)}
              </text>
            </g>
          );
        })}

        {/* Initial capital baseline */}
        {summary.positionUsd >= yMin && summary.positionUsd <= yMax && (
          <line
            x1={PAD.left}
            x2={WIDTH - PAD.right}
            y1={yOf(summary.positionUsd)}
            y2={yOf(summary.positionUsd)}
            stroke="#475569"
            strokeDasharray="2 4"
            strokeWidth="1"
          />
        )}

        {/* X axis ticks */}
        {xTickIndices.map((idx, i) => {
          const pt = timeline[idx]!;
          return (
            <text
              key={`x-${i}`}
              x={xOf(idx)}
              y={HEIGHT - 7}
              textAnchor="middle"
              fill="#64748B"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {formatShortUtcDate(pt.timestamp)}
            </text>
          );
        })}

        {/* Area + Lines */}
        <path d={areaPath} fill="url(#goldEquityFill)" />
        <path d={exFeePath} fill="none" stroke="#38BDF8" strokeOpacity="0.6" strokeWidth="1.35" />
        <path
          d={hodlPath}
          fill="none"
          stroke="#94A3B8"
          strokeDasharray="5 4"
          strokeWidth="1.65"
        />
        <path d={lpPath} fill="none" stroke="#E8C964" strokeWidth="2.2" />

        {/* Crosshair & Active Markers */}
        <line
          x1={xOf(activeIdx)}
          x2={xOf(activeIdx)}
          y1={PAD.top}
          y2={PAD.top + plotH}
          stroke="#D4AF37"
          strokeOpacity="0.45"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <circle
          cx={xOf(activeIdx)}
          cy={yOf(activePt.hodlValueUsd)}
          r="3.5"
          fill="#94A3B8"
          stroke="#06080B"
          strokeWidth="1.5"
        />
        <circle
          cx={xOf(activeIdx)}
          cy={yOf(activePt.lpTotalEquityUsd)}
          r="4.5"
          fill="#E8C964"
          stroke="#06080B"
          strokeWidth="1.8"
        />
      </svg>
    </div>
  );
}
