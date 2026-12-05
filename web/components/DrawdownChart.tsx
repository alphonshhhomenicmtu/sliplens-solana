import { useState } from 'react';
import type { ClmmBacktestResult } from '../../src/quant/types';
import { formatFullUtcDate, formatShortUtcDate, formatUsd } from '../format';

interface DrawdownChartProps {
  result: ClmmBacktestResult;
}

const WIDTH = 820;
const HEIGHT = 186;
const PAD = { top: 14, right: 16, bottom: 26, left: 66 };

export function DrawdownChart({ result }: DrawdownChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { timeline, summary } = result;

  if (timeline.length < 2) return null;

  const minVal = Math.min(
    -1,
    ...timeline.map((p) => Math.min(p.drawdownPct, p.impermanentLossPct, p.hodlDrawdownPct)),
  );
  const yMin = Math.max(-100, minVal * 1.12);
  const yMax = 0;

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;

  const xOf = (idx: number) => PAD.left + (idx / (timeline.length - 1)) * plotW;
  const yOf = (val: number) => PAD.top + ((yMax - val) / (yMax - yMin)) * plotH;

  const ddLine = timeline
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(2)},${yOf(p.drawdownPct).toFixed(2)}`)
    .join(' ');
  const ddArea = `M${xOf(0).toFixed(2)},${yOf(0).toFixed(2)} ${timeline
    .map((p, i) => `L${xOf(i).toFixed(2)},${yOf(p.drawdownPct).toFixed(2)}`)
    .join(' ')} L${xOf(timeline.length - 1).toFixed(2)},${yOf(0).toFixed(2)} Z`;

  const ilLine = timeline
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(2)},${yOf(p.impermanentLossPct).toFixed(2)}`,
    )
    .join(' ');

  const yTicks = [0, yMin * 0.33, yMin * 0.66, yMin];
  const xTickIndices = Array.from({ length: 6 }, (_, i) =>
    Math.round((i * (timeline.length - 1)) / 5),
  );

  const activeIdx = hoverIdx ?? timeline.length - 1;
  const activePt = timeline[activeIdx]!;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const frac = Math.max(0, Math.min(1, (relX - PAD.left) / plotW));
    setHoverIdx(Math.round(frac * (timeline.length - 1)));
  };

  return (
    <div className="panel">
      <div className="panel-header" style={{ marginBottom: 6 }}>
        <div>
          <div className="panel-title">Underwater Drawdown &amp; Impermanent Loss Drag</div>
          <div className="panel-subtitle">
            Peak-to-trough LP drawdown (Max {summary.maxDrawdownPct.toFixed(2)}%) overlaid with pure CLMM IL (%)
          </div>
        </div>
        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: '#F87171' }} />
            LP Drawdown %
          </span>
          <span className="legend-item">
            <span className="legend-swatch dashed" style={{ color: '#FBBF24' }} />
            Impermanent Loss %
          </span>
        </div>
      </div>

      <div className="hover-strip">
        <span style={{ color: '#e2e8f0' }}>{formatFullUtcDate(activePt.timestamp)}</span>
        <span>
          LP DD: <strong className="neg">{activePt.drawdownPct.toFixed(2)}%</strong>
        </span>
        <span>
          HODL DD: <strong style={{ color: '#cbd5e1' }}>{activePt.hodlDrawdownPct.toFixed(2)}%</strong>
        </span>
        <span>
          IL Drag:{' '}
          <strong className="warn">
            {activePt.impermanentLossPct.toFixed(2)}% ({formatUsd(activePt.impermanentLossUsd)})
          </strong>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="svg-chart"
        role="img"
        aria-label="Underwater Drawdown and Impermanent Loss chart"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="crimsonUnderwater" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F87171" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#F87171" stopOpacity="0.32" />
          </linearGradient>
        </defs>

        {yTicks.map((val, i) => {
          const y = yOf(val);
          return (
            <g key={`dy-${i}`}>
              <line
                x1={PAD.left}
                x2={WIDTH - PAD.right}
                y1={y}
                y2={y}
                stroke={i === 0 ? '#334155' : '#1B2433'}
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
                {val.toFixed(1)}%
              </text>
            </g>
          );
        })}

        {xTickIndices.map((idx, i) => (
          <text
            key={`dx-${i}`}
            x={xOf(idx)}
            y={HEIGHT - 6}
            textAnchor="middle"
            fill="#64748B"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            {formatShortUtcDate(timeline[idx]!.timestamp)}
          </text>
        ))}

        <path d={ddArea} fill="url(#crimsonUnderwater)" />
        <path d={ddLine} fill="none" stroke="#F87171" strokeWidth="1.8" />
        <path d={ilLine} fill="none" stroke="#FBBF24" strokeDasharray="4 3" strokeWidth="1.6" />

        <line
          x1={xOf(activeIdx)}
          x2={xOf(activeIdx)}
          y1={PAD.top}
          y2={PAD.top + plotH}
          stroke="#F87171"
          strokeOpacity="0.4"
          strokeDasharray="3 3"
        />
        <circle
          cx={xOf(activeIdx)}
          cy={yOf(activePt.drawdownPct)}
          r="4"
          fill="#F87171"
          stroke="#06080B"
          strokeWidth="1.6"
        />
        <circle
          cx={xOf(activeIdx)}
          cy={yOf(activePt.impermanentLossPct)}
          r="3.5"
          fill="#FBBF24"
          stroke="#06080B"
          strokeWidth="1.5"
        />
      </svg>
    </div>
  );
}
