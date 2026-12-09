import { Scale } from 'lucide-react';
import type { BasisSpreadRow } from '../../src/quant/types';
import { formatBps, formatCompactUsd } from '../format';

interface BasisMonitorPanelProps {
  rows: readonly BasisSpreadRow[];
  tradeSizeUsd: number;
}

export function BasisMonitorPanel({ rows, tradeSizeUsd }: BasisMonitorPanelProps) {
  const actionableCount = rows.filter((r) => r.actionable).length;

  return (
    <section className="panel" aria-label="LST and Tokenized-RWA Basis Monitor">
      <div className="panel-header" style={{ marginBottom: 8 }}>
        <div>
          <div className="panel-title">
            <Scale size={14} className="gold" />
            Solana LST &amp; Tokenized-RWA Basis Monitor
          </div>
          <div className="panel-subtitle">
            DEX quote ratios vs CoinGecko spot reference · Arb breakeven modeled @ {formatCompactUsd(tradeSizeUsd)} ticket
          </div>
        </div>
        <span className={`mini-pill ${actionableCount > 0 ? 'ok' : 'warn'}`}>
          {actionableCount}/{rows.length} ARB OPEN
        </span>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Asset / Venue</th>
              <th className="num">CG Ref Ratio</th>
              <th className="num">DEX Pool</th>
              <th>Basis Spread</th>
              <th className="num">Friction</th>
              <th className="num">Net Arb Edge</th>
              <th className="num">Max Cap</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const clampedPct = Math.min(50, (Math.abs(row.basisSpreadBps) / 100) * 50);
              const isDiscount = row.basisSpreadBps < 0;
              const barStyle = isDiscount
                ? {
                    right: '50%',
                    width: `${clampedPct}%`,
                    background: '#F87171',
                  }
                : {
                    left: '50%',
                    width: `${clampedPct}%`,
                    background: '#34D399',
                  };

              return (
                <tr key={row.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <strong style={{ color: '#f1f5f9' }}>{row.symbol}</strong>
                      <span className={`mini-pill ${row.category === 'RWA' ? 'cat-rwa' : 'cat-lst'}`}>
                        {row.category}
                      </span>
                    </div>
                    <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                      {row.dex} · TVL {formatCompactUsd(row.poolTvlUsd)}
                    </div>
                  </td>
                  <td className="num">
                    {row.cgImpliedQuoteRatio > 0 ? row.cgImpliedQuoteRatio.toFixed(5) : '-'}
                    <div style={{ fontSize: 9.5, color: '#64748b' }}>
                      {row.quoteSymbol} (${row.cgSpotUsd.toFixed(2)})
                    </div>
                  </td>
                  <td className="num">
                    {row.dexPoolPriceInQuote > 0 ? row.dexPoolPriceInQuote.toFixed(5) : '-'}
                    <div style={{ fontSize: 9.5, color: '#64748b' }}>{row.quoteSymbol}</div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <span
                        className={
                          row.direction === 'DISCOUNT'
                            ? 'neg'
                            : row.direction === 'PREMIUM'
                              ? 'pos'
                              : ''
                        }
                      >
                        {formatBps(row.basisSpreadBps, true)}
                      </span>
                      <span className="basis-bar-track" title="Visual spread scale: -100 to +100 bps">
                        <span className="basis-bar-center" />
                        <span className="basis-bar-fill" style={barStyle} />
                      </span>
                    </div>
                  </td>
                  <td className="num">
                    {row.totalFrictionBps.toFixed(1)} bp
                    <div style={{ fontSize: 9.5, color: '#64748b' }}>
                      {row.swapFeeBps}f + {row.priceImpactBps.toFixed(1)}i
                    </div>
                  </td>
                  <td className="num">
                    <span className={row.actionable ? 'pos' : 'neg'}>
                      {formatBps(row.netArbEdgeBps, true)}
                    </span>
                    <div>
                      <span className={`mini-pill ${row.actionable ? 'ok' : 'bad'}`}>
                        {row.actionable ? 'ARB OPEN' : 'NO EDGE'}
                      </span>
                    </div>
                  </td>
                  <td className="num gold">
                    {row.maxArbCapacityUsd > 0 ? formatCompactUsd(row.maxArbCapacityUsd) : '$0'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div
        style={{
          marginTop: 12,
          padding: '9px 11px',
          borderRadius: 7,
          background: '#080c12',
          border: '1px solid #1d2635',
          fontSize: 11,
          color: '#94a3b8',
          lineHeight: 1.5,
        }}
      >
        <strong style={{ color: '#e8c964' }}>Basis Methodology:</strong> Compares live Solana DEX pool quote
        ratios (<code className="mono">jitoSOL/SOL</code>, <code className="mono">mSOL/SOL</code>,{' '}
        <code className="mono">bSOL/SOL</code>, and Ondo <code className="mono">USDY/USDC</code> tokenized T-bill)
        against CoinGecko spot implied ratios (<code className="mono">CG_base / CG_quote</code>). Net arb edge
        deducts exact swap fee, modeled CLMM tick impact at the active ticket size, and Solana priority fee ($0.005).
      </div>
    </section>
  );
}
