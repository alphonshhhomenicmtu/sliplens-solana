import { AlertTriangle, CheckCircle2, SlidersHorizontal } from 'lucide-react';
import type { PoolHealthAssessment, PoolMetadata } from '../../src/quant/types';
import { formatCompactUsd, formatPct, formatPrice, formatUsd } from '../format';

interface ControlDeckProps {
  pool: PoolMetadata;
  entryPrice: number;
  lowerPct: number; // e.g. -15 means entryPrice * 0.85
  upperPct: number; // e.g. +15 means entryPrice * 1.15
  positionUsd: number;
  feeBps: number;
  swapSizeUsd: number;
  backtestWarnings: string[];
  health: PoolHealthAssessment;
  onChangeLowerPct: (pct: number) => void;
  onChangeUpperPct: (pct: number) => void;
  onApplyRangePreset: (lowerPct: number, upperPct: number) => void;
  onChangePositionUsd: (usd: number) => void;
  onChangeFeeBps: (bps: number) => void;
  onChangeSwapSizeUsd: (usd: number) => void;
}

const FEE_TICKS = [1, 4, 20, 30, 100];

export function ControlDeck({
  pool,
  entryPrice,
  lowerPct,
  upperPct,
  positionUsd,
  feeBps,
  swapSizeUsd,
  backtestWarnings,
  health,
  onChangeLowerPct,
  onChangeUpperPct,
  onApplyRangePreset,
  onChangePositionUsd,
  onChangeFeeBps,
  onChangeSwapSizeUsd,
}: ControlDeckProps) {
  const lowerPrice = entryPrice * (1 + lowerPct / 100);
  const upperPrice = entryPrice * (1 + upperPct / 100);

  const combinedRisks = Array.from(new Set([...backtestWarnings, ...health.flags])).slice(0, 6);
  const hasSeriousRisk =
    backtestWarnings.length > 0 ||
    health.tier === 'ZOMBIE' ||
    health.tier === 'ILLIQUID' ||
    health.tier === 'FAIL_CLOSED' ||
    health.survivorshipRiskScore >= 40;

  const isPresetMatch = (lo: number, hi: number) =>
    Math.abs(lowerPct - lo) < 0.5 && Math.abs(upperPct - hi) < 0.5;

  return (
    <aside className="panel control-deck" aria-label="Simulation Parameters">
      <div className="panel-header" style={{ marginBottom: 2 }}>
        <div>
          <div className="panel-title">
            <SlidersHorizontal size={14} className="gold" />
            CLMM &amp; Execution Controls
          </div>
          <div className="panel-subtitle">
            {pool.pairName} · Entry {formatPrice(entryPrice)} {pool.quoteSymbol}
          </div>
        </div>
      </div>

      {pool.presetNote && (
        <div
          style={{
            fontSize: 11,
            color: pool.isStressPreset ? '#fecaca' : '#cbd5e1',
            background: pool.isStressPreset ? 'rgba(248, 113, 113, 0.08)' : 'rgba(255, 255, 255, 0.02)',
            border: `1px solid ${pool.isStressPreset ? 'rgba(248,113,113,0.32)' : '#1d2635'}`,
            borderRadius: 6,
            padding: '7px 9px',
          }}
        >
          {pool.presetNote}
        </div>
      )}

      {/* Quick Range Presets */}
      <div>
        <div className="slider-label" style={{ marginBottom: 5 }}>
          Concentrated Range Band
        </div>
        <div className="quick-range-row">
          <button
            type="button"
            className={`quick-btn ${isPresetMatch(-5, 5) ? 'active' : ''}`}
            onClick={() => onApplyRangePreset(-5, 5)}
          >
            ±5% Tight
          </button>
          <button
            type="button"
            className={`quick-btn ${isPresetMatch(-15, 15) ? 'active' : ''}`}
            onClick={() => onApplyRangePreset(-15, 15)}
          >
            ±15% Bal
          </button>
          <button
            type="button"
            className={`quick-btn ${isPresetMatch(-35, 35) ? 'active' : ''}`}
            onClick={() => onApplyRangePreset(-35, 35)}
          >
            ±35% Wide
          </button>
          <button
            type="button"
            className={`quick-btn ${isPresetMatch(-90, 250) ? 'active' : ''}`}
            onClick={() => onApplyRangePreset(-90, 250)}
          >
            Full
          </button>
        </div>
      </div>

      {/* Lower Price Slider */}
      <div className="slider-block">
        <div className="slider-head">
          <span className="slider-label">Lower Price Bound</span>
          <span className="slider-val">
            {formatPrice(lowerPrice)} <span className="neg">({formatPct(lowerPct, true, 0)})</span>
          </span>
        </div>
        <input
          type="range"
          className="gold-slider"
          aria-label="Lower Price Bound"
          min={-90}
          max={-1}
          step={1}
          value={lowerPct}
          onChange={(e) => onChangeLowerPct(Number(e.target.value))}
        />
      </div>

      {/* Upper Price Slider */}
      <div className="slider-block">
        <div className="slider-head">
          <span className="slider-label">Upper Price Bound</span>
          <span className="slider-val">
            {formatPrice(upperPrice)} <span className="pos">({formatPct(upperPct, true, 0)})</span>
          </span>
        </div>
        <input
          type="range"
          className="gold-slider"
          aria-label="Upper Price Bound"
          min={1}
          max={250}
          step={1}
          value={upperPct}
          onChange={(e) => onChangeUpperPct(Number(e.target.value))}
        />
      </div>

      {/* Position Capital USD */}
      <div className="slider-block">
        <div className="slider-head">
          <span className="slider-label">LP Position Capital</span>
          <span className="slider-val gold">{formatUsd(positionUsd)}</span>
        </div>
        <input
          type="range"
          className="gold-slider"
          aria-label="LP Position Capital USD"
          min={1_000}
          max={250_000}
          step={1_000}
          value={positionUsd}
          onChange={(e) => onChangePositionUsd(Number(e.target.value))}
        />
      </div>

      {/* Fee Tier bps */}
      <div className="slider-block">
        <div className="slider-head">
          <span className="slider-label">Pool Fee Tier</span>
          <span className="slider-val">
            {feeBps} bps <span style={{ color: '#64748b' }}>({(feeBps / 100).toFixed(2)}%)</span>
          </span>
        </div>
        <input
          type="range"
          className="gold-slider"
          aria-label="Pool Fee Tier bps"
          min={1}
          max={100}
          step={1}
          value={feeBps}
          onChange={(e) => onChangeFeeBps(Number(e.target.value))}
        />
        <div className="fee-chip-row">
          {FEE_TICKS.map((bps) => (
            <button
              key={bps}
              type="button"
              className={`fee-chip ${feeBps === bps ? 'active' : ''}`}
              onClick={() => onChangeFeeBps(bps)}
            >
              {bps}bp
            </button>
          ))}
        </div>
      </div>

      {/* Swap Execution Ticket Size USD */}
      <div className="slider-block">
        <div className="slider-head">
          <span className="slider-label">Swap &amp; Arb Ticket Size</span>
          <span className="slider-val gold">{formatCompactUsd(swapSizeUsd)}</span>
        </div>
        <input
          type="range"
          className="gold-slider"
          aria-label="Swap Ticket Size USD"
          min={1_000}
          max={250_000}
          step={1_000}
          value={swapSizeUsd}
          onChange={(e) => onChangeSwapSizeUsd(Number(e.target.value))}
        />
      </div>

      {/* Explicit Risk & Survivorship Warnings */}
      <div className={`risk-alert-box ${hasSeriousRisk ? '' : 'ok'}`}>
        <div className={`risk-alert-title ${hasSeriousRisk ? 'neg' : 'pos'}`}>
          {hasSeriousRisk ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
          {hasSeriousRisk ? 'Risk & Survivorship Diagnostics' : 'Risk Audit Clear'}
        </div>
        <ul className="risk-alert-list">
          {combinedRisks.map((flag, idx) => (
            <li key={idx}>{flag}</li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
