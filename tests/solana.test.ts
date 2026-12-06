import { describe, expect, it } from 'vitest';
import {
  ALL_MONITORED_POOL_ADDRESSES,
  SOLANA_POOL_PRESETS,
} from '../src/data/presets';
import { getSnapshotCandlesForPool } from '../src/data/coingeckoClient';
import { runClmmBacktest } from '../src/quant/clmm';
import { analyzePoolExecution } from '../src/quant/slippage';
import {
  buildDevnetMemoInstruction,
  buildSolanaExplorerTxUrl,
  detectInjectedWallets,
  SPL_MEMO_PROGRAM_ID,
} from '../src/solana/devnetMemo';
import {
  buildCanonicalRiskReport,
  buildSplMemoPayload,
  canonicalJsonStringify,
  hashCanonicalReport,
  MAX_SOLANA_MEMO_UTF8_BYTES,
  sha256Hex,
  verifyCanonicalReportDigest,
} from '../src/solana/reportHash';
import {
  decodeBase58,
  isValidSolanaAddress,
  shortenAddress,
  validateSolanaAddress,
} from '../src/solana/validation';

describe('Solana base58 validation, canonical SHA-256 report hashing, and SPL Memo builder', () => {
  it('validates all 9 real monitored Solana mainnet pool addresses and canonical program IDs', () => {
    for (const addr of ALL_MONITORED_POOL_ADDRESSES) {
      const check = validateSolanaAddress(addr);
      expect(check.valid).toBe(true);
      expect(check.byteLength).toBe(32);
    }
    expect(isValidSolanaAddress('11111111111111111111111111111111')).toBe(true);
    expect(isValidSolanaAddress(SPL_MEMO_PROGRAM_ID)).toBe(true);
    expect(decodeBase58('11111111111111111111111111111111')?.every((b) => b === 0)).toBe(true);
  });

  it('rejects non-base58 characters, wrong lengths, and non-32-byte keys', () => {
    expect(isValidSolanaAddress('')).toBe(false);
    expect(isValidSolanaAddress('tooShort123')).toBe(false);
    expect(isValidSolanaAddress('0OIl'.repeat(10))).toBe(false); // forbidden chars 0, O, I, l
    expect(isValidSolanaAddress('111111111111111111111111111111111')).toBe(false); // 33 zero bytes
    expect(isValidSolanaAddress('0x742d35Cc6634C0532925a3b844Bc454e4438f44e')).toBe(false); // EVM hex
  });

  it('shortens long Solana addresses cleanly', () => {
    expect(shortenAddress('Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE')).toBe('Czfq...44zE');
  });

  it('serializes canonical JSON deterministically regardless of object key insertion order', () => {
    const a = { z: 1, a: { d: -0, c: 2.123456789, b: [3, 2, 1] } };
    const b = { a: { b: [3, 2, 1], c: 2.123456789, d: 0 }, z: 1 };
    expect(canonicalJsonStringify(a)).toBe(canonicalJsonStringify(b));
    expect(canonicalJsonStringify(a)).not.toContain('-0');
  });

  it('matches NIST FIPS 180-4 SHA-256 reference vector', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('produces deterministic SHA-256 report hashes and valid SPL Memo payloads within 566 bytes', async () => {
    const pool = SOLANA_POOL_PRESETS[0]!;
    const candles = getSnapshotCandlesForPool(pool.address, '4h_30d');
    const entry = candles[0]!.open;
    const backtest = runClmmBacktest(candles, {
      lowerPrice: entry * 0.85,
      upperPrice: entry * 1.15,
      positionUsd: 10_000,
      feeBps: pool.feeBps,
      poolTvlUsd: pool.tvlUsd,
      poolConcentrationFactor: pool.poolConcentrationFactor,
    });
    const execution = analyzePoolExecution(pool, candles, 25_000);

    const report = buildCanonicalRiskReport({
      pool,
      timeframe: '4h_30d',
      swapSizeUsd: 25_000,
      dataSource: 'live',
      backtest,
      execution,
      generatedAtUtc: '2026-12-05T12:00:00.000Z',
    });

    const h1 = await hashCanonicalReport(report);
    const h2 = await hashCanonicalReport(report);
    expect(h1.sha256Hex).toMatch(/^[0-9a-f]{64}$/);
    expect(h1.sha256Hex).toBe(h2.sha256Hex);
    expect(h1.memoPayload).toContain(`pool:${pool.address}`);
    expect(h1.memoPayload).toContain(`sha256:${h1.sha256Hex}`);
    expect(new TextEncoder().encode(h1.memoPayload).length).toBeLessThanOrEqual(
      MAX_SOLANA_MEMO_UTF8_BYTES,
    );
  });

  it('builds a valid Solana Devnet SPL Memo TransactionInstruction with exact program ID and signer', () => {
    const signer = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
    const memo = 'sliplens:v1|pool:Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE|sha256:' + 'a'.repeat(64);
    const ix = buildDevnetMemoInstruction(signer, memo);

    expect(ix.programId.toBase58()).toBe(SPL_MEMO_PROGRAM_ID);
    expect(ix.keys).toHaveLength(1);
    expect(ix.keys[0]!.pubkey.toBase58()).toBe(signer);
    expect(ix.keys[0]!.isSigner).toBe(true);
    expect(ix.keys[0]!.isWritable).toBe(false);
    expect(new TextDecoder().decode(ix.data)).toBe(memo);

    expect(() => buildDevnetMemoInstruction('invalid-key', memo)).toThrow();
    expect(() => buildDevnetMemoInstruction(signer, 'x'.repeat(600))).toThrow();
  });

  it('formats Solana Explorer Devnet transaction URLs cleanly', () => {
    expect(buildSolanaExplorerTxUrl('5abcSig123', 'devnet')).toBe(
      'https://explorer.solana.com/tx/5abcSig123?cluster=devnet',
    );
    expect(buildSolanaExplorerTxUrl('5abcSig123', 'mainnet-beta')).toBe(
      'https://explorer.solana.com/tx/5abcSig123',
    );
  });

  it('rejects SPL Memo payloads that would exceed Solana byte limit', () => {
    const fakeReport = {
      schema: 'sliplens.solana.risk-report.v1' as const,
      generatedAtUtc: '2026-12-05T12:00:00.000Z',
      dataSource: 'live' as const,
      attribution: 'Data provided by CoinGecko (https://www.coingecko.com/)' as const,
      pool: {
        address: 'A'.repeat(600),
        pairName: 'SOL/USDC',
        dex: 'orca',
        poolModel: 'clmm' as const,
        tvlUsd: 1,
        volume24hUsd: 1,
        feeBps: 4,
      },
      backtestParams: {
        timeframe: '4h_30d' as const,
        lowerPrice: 50,
        upperPrice: 70,
        positionUsd: 1000,
        feeBps: 4,
        swapSizeUsd: 1000,
      },
      metrics: {
        netLpPnlUsd: 0,
        netLpPnlPct: 0,
        netVsHodlUsd: 0,
        totalFeesEarnedUsd: 0,
        impermanentLossUsd: 0,
        impermanentLossPct: 0,
        timeInRangePct: 100,
        maxDrawdownPct: 0,
        sharpeRatio: 0,
        sortinoRatio: null,
        breakevenAprPct: 0,
      },
      executionRisk: {
        healthTier: 'LIQUID' as const,
        survivorshipRiskScore: 10,
        historicalPeakToTroughPct: -10,
        customSwapCostBps: 5,
        flags: [],
      },
    };
    expect(() => buildSplMemoPayload(fakeReport, 'a'.repeat(64))).toThrow();
  });

  it('changes SHA-256 digest on any single parameter mutation and safely detects no wallets in Node', async () => {
    expect(detectInjectedWallets()).toEqual([]);

    const pool = SOLANA_POOL_PRESETS[0]!;
    const candles = getSnapshotCandlesForPool(pool.address, '4h_30d');
    const entry = candles[0]!.open;
    const bt = runClmmBacktest(candles, {
      lowerPrice: entry * 0.85,
      upperPrice: entry * 1.15,
      positionUsd: 10_000,
      feeBps: pool.feeBps,
      poolTvlUsd: pool.tvlUsd,
      poolConcentrationFactor: pool.poolConcentrationFactor,
    });
    const ex = analyzePoolExecution(pool, candles, 10_000);
    const r1 = buildCanonicalRiskReport({
      pool,
      timeframe: '4h_30d',
      swapSizeUsd: 10_000,
      dataSource: 'live',
      backtest: bt,
      execution: ex,
      generatedAtUtc: '2026-12-05T12:00:00.000Z',
    });
    const r2 = buildCanonicalRiskReport({
      pool,
      timeframe: '4h_30d',
      swapSizeUsd: 10_001, // 1 USD difference
      dataSource: 'live',
      backtest: bt,
      execution: ex,
      generatedAtUtc: '2026-12-05T12:00:00.000Z',
    });

    const d1 = (await hashCanonicalReport(r1)).sha256Hex;
    const d2 = (await hashCanonicalReport(r2)).sha256Hex;
    expect(d1).not.toBe(d2);
  });

  it('verifies canonical report digests and detects single-field tampering deterministically', async () => {
    const pool = SOLANA_POOL_PRESETS[0]!;
    const candles = getSnapshotCandlesForPool(pool.address, '4h_30d');
    const entry = candles[0]!.open;
    const bt = runClmmBacktest(candles, {
      lowerPrice: entry * 0.85,
      upperPrice: entry * 1.15,
      positionUsd: 10_000,
      feeBps: pool.feeBps,
      poolTvlUsd: pool.tvlUsd,
      poolConcentrationFactor: pool.poolConcentrationFactor,
    });
    const ex = analyzePoolExecution(pool, candles, 10_000);
    const report = buildCanonicalRiskReport({
      pool,
      timeframe: '4h_30d',
      swapSizeUsd: 10_000,
      dataSource: 'live',
      backtest: bt,
      execution: ex,
      generatedAtUtc: '2026-12-05T12:00:00.000Z',
    });

    const hashed = await hashCanonicalReport(report);
    const ok = await verifyCanonicalReportDigest(report, hashed.sha256Hex);
    expect(ok.valid).toBe(true);

    const tampered = {
      ...report,
      metrics: { ...report.metrics, netLpPnlUsd: report.metrics.netLpPnlUsd + 0.01 },
    };
    const bad = await verifyCanonicalReportDigest(tampered, hashed.sha256Hex);
    expect(bad.valid).toBe(false);
    expect(bad.recomputedHex).not.toBe(hashed.sha256Hex);
  });

  it('strips ASCII control characters and rejects malformed digests in buildSplMemoPayload', () => {
    const pool = SOLANA_POOL_PRESETS[0]!;
    const candles = getSnapshotCandlesForPool(pool.address, '4h_30d');
    const entry = candles[0]!.open;
    const bt = runClmmBacktest(candles, {
      lowerPrice: entry * 0.85,
      upperPrice: entry * 1.15,
      positionUsd: 10_000,
      feeBps: pool.feeBps,
      poolTvlUsd: pool.tvlUsd,
      poolConcentrationFactor: pool.poolConcentrationFactor,
    });
    const ex = analyzePoolExecution(pool, candles, 10_000);
    const report = buildCanonicalRiskReport({
      pool: { ...pool, address: `${pool.address}\r\n` },
      timeframe: '4h_30d',
      swapSizeUsd: 10_000,
      dataSource: 'live',
      backtest: bt,
      execution: ex,
      generatedAtUtc: '2026-12-05T12:00:00.000Z',
    });

    const memo = buildSplMemoPayload(report, 'A'.repeat(64));
    expect(memo).not.toMatch(/[\r\n]/);
    expect(memo).toContain(`sha256:${'a'.repeat(64)}`);
    expect(() => buildSplMemoPayload(report, 'not-a-sha256')).toThrow();
  });
});
