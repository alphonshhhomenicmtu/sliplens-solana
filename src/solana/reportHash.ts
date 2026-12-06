import type {
  CanonicalRiskReport,
  ClmmBacktestResult,
  DataSourceMode,
  PoolExecutionAnalysis,
  PoolMetadata,
  TimeframeKey,
} from '../quant/types';

export const MAX_SOLANA_MEMO_UTF8_BYTES = 566;

/**
 * Recursively sort object keys and normalize numeric values for byte-identical canonical JSON.
 */
export function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // Eliminate -0
    return Object.is(value, -0) ? 0 : Number(value.toFixed(8));
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const val = record[key];
      if (val !== undefined) {
        sorted[key] = canonicalizeValue(val);
      }
    }
    return sorted;
  }
  return String(value);
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export async function sha256Hex(message: string): Promise<string> {
  const bytes = new TextEncoder().encode(message);
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
    throw new Error('Web Crypto API (crypto.subtle.digest) is required for SHA-256 hashing.');
  }
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildCanonicalRiskReport(args: {
  pool: PoolMetadata;
  timeframe: TimeframeKey;
  swapSizeUsd: number;
  dataSource: DataSourceMode;
  backtest: ClmmBacktestResult;
  execution: PoolExecutionAnalysis;
  generatedAtUtc?: string;
}): CanonicalRiskReport {
  const { pool, timeframe, swapSizeUsd, dataSource, backtest, execution } = args;
  const s = backtest.summary;

  return {
    schema: 'sliplens.solana.risk-report.v1',
    generatedAtUtc: args.generatedAtUtc ?? new Date().toISOString(),
    dataSource,
    attribution: 'Data provided by CoinGecko (https://www.coingecko.com/)',
    pool: {
      address: pool.address,
      pairName: pool.pairName,
      dex: pool.dex,
      poolModel: pool.poolModel,
      tvlUsd: Number(pool.tvlUsd.toFixed(2)),
      volume24hUsd: Number(pool.volume24hUsd.toFixed(2)),
      feeBps: pool.feeBps,
    },
    backtestParams: {
      timeframe,
      lowerPrice: Number(s.lowerPrice.toPrecision(8)),
      upperPrice: Number(s.upperPrice.toPrecision(8)),
      positionUsd: Number(s.positionUsd.toFixed(2)),
      feeBps: pool.feeBps,
      swapSizeUsd: Number(swapSizeUsd.toFixed(2)),
    },
    metrics: {
      netLpPnlUsd: Number(s.netLpPnlUsd.toFixed(2)),
      netLpPnlPct: Number(s.netLpPnlPct.toFixed(4)),
      netVsHodlUsd: Number(s.netVsHodlUsd.toFixed(2)),
      totalFeesEarnedUsd: Number(s.totalFeesEarnedUsd.toFixed(2)),
      impermanentLossUsd: Number(s.impermanentLossUsd.toFixed(2)),
      impermanentLossPct: Number(s.impermanentLossPct.toFixed(4)),
      timeInRangePct: Number(s.timeInRangePct.toFixed(2)),
      maxDrawdownPct: Number(s.maxDrawdownPct.toFixed(4)),
      sharpeRatio: Number(s.sharpeRatio.toFixed(4)),
      sortinoRatio: s.sortinoRatio === null ? null : Number(s.sortinoRatio.toFixed(4)),
      breakevenAprPct: Number(s.breakevenAprPct.toFixed(2)),
    },
    executionRisk: {
      healthTier: execution.health.tier,
      survivorshipRiskScore: execution.health.survivorshipRiskScore,
      historicalPeakToTroughPct: Number(execution.health.historicalPeakToTroughPct.toFixed(2)),
      customSwapCostBps: Number(execution.customPoint.totalCostBps.toFixed(2)),
      flags: [...execution.health.flags],
    },
  };
}

function stripControlChars(value: string): string {
  return value.replace(/[\x00-\x1f\x7f]/g, '').trim();
}

/**
 * Format compact, human-verifiable SPL Memo UTF-8 payload anchored to Solana Devnet.
 * Strips ASCII control characters and enforces Solana's 566-byte memo instruction payload limit.
 */
export function buildSplMemoPayload(report: CanonicalRiskReport, sha256DigestHex: string): string {
  const cleanPool = stripControlChars(report.pool.address);
  const cleanTf = stripControlChars(report.backtestParams.timeframe);
  const cleanTier = stripControlChars(report.executionRisk.healthTier);
  const cleanDigest = stripControlChars(sha256DigestHex).toLowerCase();

  if (!/^[0-9a-f]{64}$/.test(cleanDigest)) {
    throw new Error('SPL Memo requires a valid 64-character lowercase SHA-256 hex digest.');
  }

  const payload = [
    'sliplens:v1',
    `pool:${cleanPool}`,
    `tf:${cleanTf}`,
    `tier:${cleanTier}`,
    `pnl:${report.metrics.netLpPnlPct.toFixed(2)}%`,
    `dd:${report.metrics.maxDrawdownPct.toFixed(2)}%`,
    `sha256:${cleanDigest}`,
  ].join('|');

  const byteLen = new TextEncoder().encode(payload).length;
  if (byteLen > MAX_SOLANA_MEMO_UTF8_BYTES) {
    throw new Error(
      `SPL Memo payload exceeded Solana ${MAX_SOLANA_MEMO_UTF8_BYTES}-byte limit (${byteLen} bytes).`,
    );
  }
  return payload;
}

export async function hashCanonicalReport(report: CanonicalRiskReport): Promise<{
  canonicalJson: string;
  sha256Hex: string;
  memoPayload: string;
}> {
  const canonicalJson = canonicalJsonStringify(report);
  const digest = await sha256Hex(canonicalJson);
  const memoPayload = buildSplMemoPayload(report, digest);
  return {
    canonicalJson,
    sha256Hex: digest,
    memoPayload,
  };
}

/**
 * Independently recompute a CanonicalRiskReport SHA-256 digest and verify tamper-evidence.
 */
export async function verifyCanonicalReportDigest(
  report: CanonicalRiskReport,
  expectedSha256Hex: string,
): Promise<{ valid: boolean; recomputedHex: string }> {
  const canonicalJson = canonicalJsonStringify(report);
  const recomputedHex = await sha256Hex(canonicalJson);
  return {
    valid: recomputedHex === expectedSha256Hex.trim().toLowerCase(),
    recomputedHex,
  };
}
