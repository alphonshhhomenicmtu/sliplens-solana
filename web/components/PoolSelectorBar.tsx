import { useState } from 'react';
import { Search, ShieldAlert } from 'lucide-react';
import type { PoolHealthAssessment, PoolMetadata, TimeframeKey } from '../../src/quant/types';
import { validateSolanaAddress } from '../../src/solana/validation';
import { formatCompactUsd, formatPct } from '../format';

interface PoolSelectorBarProps {
  presets: readonly PoolMetadata[];
  activePool: PoolMetadata;
  timeframe: TimeframeKey;
  health: PoolHealthAssessment;
  customLoading: boolean;
  customError: string | null;
  onSelectPreset: (address: string) => void;
  onChangeTimeframe: (tf: TimeframeKey) => void;
  onLoadCustomPool: (address: string) => Promise<void>;
}

const TIMEFRAMES: { key: TimeframeKey; label: string }[] = [
  { key: '1h_7d', label: '1H · 7D' },
  { key: '4h_30d', label: '4H · 30D' },
  { key: '1d_90d', label: '1D · 90D' },
];

export function PoolSelectorBar({
  presets,
  activePool,
  timeframe,
  health,
  customLoading,
  customError,
  onSelectPreset,
  onChangeTimeframe,
  onLoadCustomPool,
}: PoolSelectorBarProps) {
  const [customAddr, setCustomAddr] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmitCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateSolanaAddress(customAddr);
    if (!check.valid) {
      setLocalError(check.error ?? 'Invalid Solana base58 pool address.');
      return;
    }
    setLocalError(null);
    await onLoadCustomPool(check.normalized);
  };

  return (
    <section className="pool-selector-wrap" aria-label="Solana Pool Selector">
      <div className="preset-grid">
        {presets.map((pool) => {
          const isActive = pool.address === activePool.address;
          const chgClass = pool.priceChange24hPct >= 0 ? 'pos' : 'neg';
          return (
            <button
              key={pool.address}
              type="button"
              className={`preset-card ${isActive ? 'active' : ''}`}
              onClick={() => onSelectPreset(pool.address)}
            >
              <div className="preset-top">
                <span className="preset-pair">{pool.pairName}</span>
                {pool.isStressPreset ? (
                  <span className="stress-tag">STRESS</span>
                ) : (
                  <span className="dex-tag">{pool.dex.replace('-clmm', '')}</span>
                )}
              </div>
              <div className="preset-meta mono">
                <span>TVL {formatCompactUsd(pool.tvlUsd)}</span>
                <span className={chgClass}>{formatPct(pool.priceChange24hPct, true, 1)}</span>
              </div>
              <div className="preset-meta mono" style={{ fontSize: 10, color: '#64748b' }}>
                <span>
                  {pool.poolModel.toUpperCase()} · {pool.feeBps} bps
                </span>
                <span>Vol {formatCompactUsd(pool.volume24hUsd)}</span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="toolbar-row">
        <form className="custom-pool-form" onSubmit={handleSubmitCustom}>
          <Search size={14} style={{ color: '#94a3b8', flexShrink: 0 }} />
          <input
            type="text"
            className="text-input"
            placeholder="Inspect any Solana pool address (base58, e.g. Raydium / Orca / Meteora)…"
            value={customAddr}
            onChange={(e) => {
              setCustomAddr(e.target.value);
              if (localError) setLocalError(null);
            }}
          />
          <button type="submit" className="btn btn-sm btn-gold" disabled={customLoading}>
            {customLoading ? 'Loading…' : 'Load Pool'}
          </button>
        </form>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented-group" role="group" aria-label="OHLCV timeframe">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.key}
                type="button"
                className={`segmented-btn ${timeframe === tf.key ? 'active' : ''}`}
                onClick={() => onChangeTimeframe(tf.key)}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <span className={`tier-badge tier-${health.tier}`} title={health.flags.join(' | ')}>
            <ShieldAlert size={13} />
            {health.tier.replace('_', ' ')} · RISK {health.survivorshipRiskScore}/100
          </span>
        </div>
      </div>

      {(localError || customError) && (
        <div className="error-banner">{localError ?? customError}</div>
      )}
    </section>
  );
}
