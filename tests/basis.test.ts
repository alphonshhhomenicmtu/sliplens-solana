import { describe, expect, it } from 'vitest';
import { computeBasisSpread, computeMaxArbCapacityUsd } from '../src/quant/basis';
import { BASIS_MONITOR_ASSETS } from '../src/data/presets';
import { VERIFIED_MAINNET_SNAPSHOT } from '../src/data/snapshots';

describe('LST & Tokenized-RWA basis spread and arbitrage breakeven engine', () => {
  const jitoAsset = BASIS_MONITOR_ASSETS[0]!;
  const usdyAsset = BASIS_MONITOR_ASSETS[3]!;

  it('computes exact positive PREMIUM bps when DEX trades above CoinGecko implied quote ratio', () => {
    const row = computeBasisSpread({
      asset: jitoAsset,
      cgSpotUsd: 74.52,
      cgQuoteSpotUsd: 56.94,
      dexPoolPriceUsd: 74.77,
      dexPoolPriceInQuote: 1.313205,
      poolTvlUsd: 2_800_000,
      volume24hUsd: 9_000_000,
      tradeSizeUsd: 10_000,
      solanaPriorityFeeUsd: 0.005,
    });

    const expectedRatio = 74.52 / 56.94;
    const expectedBps = ((1.313205 - expectedRatio) / expectedRatio) * 10_000;
    expect(row.cgImpliedQuoteRatio).toBeCloseTo(expectedRatio, 10);
    expect(row.basisSpreadBps).toBeCloseTo(expectedBps, 6);
    expect(row.direction).toBe('PREMIUM');
    expect(row.actionable).toBe(true);
    expect(row.netArbEdgeBps).toBeGreaterThan(20);
  });

  it('computes exact negative DISCOUNT bps when DEX trades below CoinGecko reference', () => {
    const row = computeBasisSpread({
      asset: usdyAsset,
      cgSpotUsd: 1.16,
      cgQuoteSpotUsd: 1.0,
      dexPoolPriceUsd: 1.1515,
      dexPoolPriceInQuote: 1.1515,
      poolTvlUsd: 2_900_000,
      volume24hUsd: 40_000,
      tradeSizeUsd: 25_000,
    });
    expect(row.direction).toBe('DISCOUNT');
    expect(row.basisSpreadBps).toBeCloseTo(((1.1515 - 1.16) / 1.16) * 10_000, 5);
    expect(row.actionable).toBe(true);
  });

  it('labels spreads within 0.5 bps as AT_PAR and non-actionable', () => {
    const row = computeBasisSpread({
      asset: jitoAsset,
      cgSpotUsd: 130.0,
      cgQuoteSpotUsd: 100.0,
      dexPoolPriceUsd: 130.0,
      dexPoolPriceInQuote: 1.30002, // +0.15 bps
      poolTvlUsd: 2_500_000,
      volume24hUsd: 5_000_000,
      tradeSizeUsd: 10_000,
    });
    expect(row.direction).toBe('AT_PAR');
    expect(row.actionable).toBe(false);
    expect(row.netArbEdgeBps).toBeLessThan(0);
  });

  it('erodes arbitrage edge into negative territory when trade size overwhelms pool depth', () => {
    const smallTrade = computeBasisSpread({
      asset: jitoAsset,
      cgSpotUsd: 130,
      cgQuoteSpotUsd: 100,
      dexPoolPriceUsd: 130.2,
      dexPoolPriceInQuote: 1.302, // +15.38 bps gross
      poolTvlUsd: 300_000,
      volume24hUsd: 500_000,
      tradeSizeUsd: 5_000,
    });
    const oversizedTrade = computeBasisSpread({
      asset: jitoAsset,
      cgSpotUsd: 130,
      cgQuoteSpotUsd: 100,
      dexPoolPriceUsd: 130.2,
      dexPoolPriceInQuote: 1.302,
      poolTvlUsd: 300_000,
      volume24hUsd: 500_000,
      tradeSizeUsd: 250_000,
    });
    expect(smallTrade.actionable).toBe(true);
    expect(oversizedTrade.actionable).toBe(false);
    expect(oversizedTrade.netArbEdgeBps).toBeLessThan(0);
  });

  it('computes zero max arbitrage capacity when gross spread does not beat pool swap fee', () => {
    expect(computeMaxArbCapacityUsd(2, 2_000_000, 4, 'clmm', 30, 0.5, 0.005)).toBe(0);
    expect(computeMaxArbCapacityUsd(35, 2_000_000, 4, 'clmm', 30, 0.5, 0.005)).toBeGreaterThan(10_000);
  });

  it('fails closed as UNAVAILABLE when CoinGecko spot or pool TVL is missing/zero', () => {
    const row = computeBasisSpread({
      asset: jitoAsset,
      cgSpotUsd: 0,
      cgQuoteSpotUsd: 57,
      dexPoolPriceUsd: 74,
      dexPoolPriceInQuote: 1.31,
      poolTvlUsd: 2_000_000,
      volume24hUsd: 1_000_000,
      tradeSizeUsd: 10_000,
    });
    expect(row.direction).toBe('UNAVAILABLE');
    expect(row.actionable).toBe(false);
    expect(row.maxArbCapacityUsd).toBe(0);
  });

  it('evaluates all 4 live Solana mainnet LST/RWA snapshot assets cleanly', () => {
    const rows = BASIS_MONITOR_ASSETS.map((asset) => {
      const pool = VERIFIED_MAINNET_SNAPSHOT.pools[asset.poolAddress]!;
      const cgBase = VERIFIED_MAINNET_SNAPSHOT.cgPrices[asset.coingeckoId]?.usd ?? 0;
      const cgQuote = VERIFIED_MAINNET_SNAPSHOT.cgPrices[asset.quoteCoingeckoId]?.usd ?? 0;
      return computeBasisSpread({
        asset,
        cgSpotUsd: cgBase,
        cgQuoteSpotUsd: cgQuote,
        dexPoolPriceUsd: pool.basePriceUsd,
        dexPoolPriceInQuote: pool.basePriceInQuote,
        poolTvlUsd: pool.reserveUsd,
        volume24hUsd: pool.volume24hUsd,
        tradeSizeUsd: 25_000,
      });
    });

    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.direction).not.toBe('UNAVAILABLE');
      expect(Number.isFinite(row.basisSpreadBps)).toBe(true);
      expect(Number.isFinite(row.netArbEdgeBps)).toBe(true);
    }
  });

  it('treats equal-magnitude discount and premium symmetrically for net arb edge', () => {
    const disc = computeBasisSpread({
      asset: jitoAsset,
      cgSpotUsd: 100,
      cgQuoteSpotUsd: 100,
      dexPoolPriceUsd: 99.75,
      dexPoolPriceInQuote: 0.9975, // -25 bps
      poolTvlUsd: 3_000_000,
      volume24hUsd: 5_000_000,
      tradeSizeUsd: 10_000,
      solanaPriorityFeeUsd: 0.01,
    });
    const prem = computeBasisSpread({
      asset: jitoAsset,
      cgSpotUsd: 100,
      cgQuoteSpotUsd: 100,
      dexPoolPriceUsd: 100.25,
      dexPoolPriceInQuote: 1.0025, // +25 bps
      poolTvlUsd: 3_000_000,
      volume24hUsd: 5_000_000,
      tradeSizeUsd: 10_000,
      solanaPriorityFeeUsd: 0.01,
    });
    expect(disc.direction).toBe('DISCOUNT');
    expect(prem.direction).toBe('PREMIUM');
    expect(disc.netArbEdgeBps).toBeCloseTo(prem.netArbEdgeBps, 8);
  });

  it('supports CPMM basis asset path and reflects priority-fee drag on tiny tickets', () => {
    const cpmmAsset = { ...jitoAsset, poolModel: 'cpmm' as const };
    const highGas = computeBasisSpread({
      asset: cpmmAsset,
      cgSpotUsd: 100,
      cgQuoteSpotUsd: 100,
      dexPoolPriceUsd: 100.3,
      dexPoolPriceInQuote: 1.003, // +30 bps
      poolTvlUsd: 2_000_000,
      volume24hUsd: 1_000_000,
      tradeSizeUsd: 200,
      solanaPriorityFeeUsd: 1.0, // 50 bps priority fee on $200 ticket
    });
    expect(highGas.priorityFeeBps).toBeCloseTo(50, 6);
    expect(highGas.actionable).toBe(false);
  });
});
