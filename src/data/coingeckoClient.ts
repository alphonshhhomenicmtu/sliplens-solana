import type { DataSourceMode, OhlcvCandle, PoolMetadata, PoolModel, TimeframeKey } from '../quant/types';
import { isValidSolanaAddress } from '../solana/validation';
import { ALL_COINGECKO_SPOT_IDS, ALL_MONITORED_POOL_ADDRESSES, SOLANA_POOL_PRESETS } from './presets';
import { VERIFIED_MAINNET_SNAPSHOT } from './snapshots';

export type CoinGeckoApiTier = 'public' | 'demo' | 'pro';

export interface CoinGeckoClientConfig {
  apiKey?: string;
  tier?: CoinGeckoApiTier;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export interface CoinGeckoSpotMap {
  [coingeckoId: string]: {
    usd: number;
    usd_24h_change?: number;
  };
}

export interface LiveFetchEnvelope<T> {
  data: T;
  source: DataSourceMode;
  fetchedAtIso: string;
  notice?: string;
}

export interface RawGeckoPoolItem {
  id?: string;
  attributes?: {
    address?: string;
    name?: string;
    reserve_in_usd?: string | number | null;
    volume_usd?: { h24?: string | number | null };
    base_token_price_usd?: string | number | null;
    quote_token_price_usd?: string | number | null;
    base_token_price_quote_token?: string | number | null;
    price_change_percentage?: { h24?: string | number | null };
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships?: {
    dex?: { data?: { id?: string } };
  };
}

const PUBLIC_CG_BASE = 'https://api.coingecko.com/api/v3';
const PRO_CG_BASE = 'https://pro-api.coingecko.com/api/v3';
const GECKOTERMINAL_BASE = 'https://api.geckoterminal.com/api/v2';

export function resolveCoinGeckoEndpoints(config: {
  apiKey?: string;
  tier?: CoinGeckoApiTier;
}): {
  spotBaseUrl: string;
  onchainBaseUrl: string;
  spotHeaders: Record<string, string>;
  onchainHeaders: Record<string, string>;
  effectiveTier: CoinGeckoApiTier;
} {
  const cleanKey = (config.apiKey ?? '').trim();
  const tier: CoinGeckoApiTier =
    cleanKey.length === 0 ? 'public' : config.tier === 'pro' ? 'pro' : 'demo';

  if (tier === 'pro') {
    const authHeaders = {
      Accept: 'application/json',
      'x-cg-pro-api-key': cleanKey,
    };
    return {
      spotBaseUrl: PRO_CG_BASE,
      onchainBaseUrl: `${PRO_CG_BASE}/onchain`,
      spotHeaders: authHeaders,
      onchainHeaders: authHeaders,
      effectiveTier: 'pro',
    };
  }

  if (tier === 'demo') {
    return {
      spotBaseUrl: PUBLIC_CG_BASE,
      onchainBaseUrl: GECKOTERMINAL_BASE,
      spotHeaders: {
        'x-cg-demo-api-key': cleanKey,
      },
      // Keep GeckoTerminal GET requests CORS-simple (no custom headers => zero OPTIONS preflight)
      onchainHeaders: {},
      effectiveTier: 'demo',
    };
  }

  return {
    spotBaseUrl: PUBLIC_CG_BASE,
    onchainBaseUrl: GECKOTERMINAL_BASE,
    // Empty headers preserve browser CORS simple-request mode (zero preflight overhead)
    spotHeaders: {},
    onchainHeaders: {},
    effectiveTier: 'public',
  };
}

export function inferFeeBpsFromPoolName(name: string, dex: string): number {
  const pctMatch = name.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch?.[1]) {
    const parsedPct = Number(pctMatch[1]);
    if (Number.isFinite(parsedPct) && parsedPct > 0 && parsedPct <= 10) {
      return Math.round(parsedPct * 100);
    }
  }
  const lowerDex = dex.toLowerCase();
  if (lowerDex.includes('raydium-clmm') || lowerDex.includes('orca')) return 4;
  if (lowerDex.includes('meteora')) return 20;
  return 25;
}

export function inferPoolModel(dex: string): PoolModel {
  const lower = dex.toLowerCase();
  if (
    lower.includes('clmm') ||
    lower.includes('orca') ||
    lower.includes('whirlpool') ||
    lower.includes('meteora') ||
    lower.includes('v3')
  ) {
    return 'clmm';
  }
  return 'cpmm';
}

export function parsePoolObject(
  raw: RawGeckoPoolItem,
  existingPreset?: PoolMetadata,
): PoolMetadata | null {
  const attrs = raw.attributes;
  const address = attrs?.address?.trim();
  if (!address || !isValidSolanaAddress(address)) {
    return null;
  }

  const name = attrs?.name?.trim() || existingPreset?.pairName || 'UNKNOWN / SOL';
  const dex = raw.relationships?.dex?.data?.id?.trim() || existingPreset?.dex || 'solana-dex';
  const cleanPair = name.replace(/\s+\d+(?:\.\d+)?%$/, '').trim();
  const [rawBase, rawQuote] = cleanPair.split('/').map((s) => s.trim());

  const poolModel = existingPreset?.poolModel ?? inferPoolModel(dex);
  const feeBps = existingPreset?.feeBps ?? inferFeeBpsFromPoolName(name, dex);
  const tvlUsd = Math.max(0, Number(attrs?.reserve_in_usd ?? existingPreset?.tvlUsd ?? 0) || 0);
  const volume24hUsd = Math.max(
    0,
    Number(attrs?.volume_usd?.h24 ?? existingPreset?.volume24hUsd ?? 0) || 0,
  );
  const basePriceUsd = Math.max(
    0,
    Number(attrs?.base_token_price_usd ?? existingPreset?.basePriceUsd ?? 0) || 0,
  );
  const quotePriceUsd = Math.max(
    0,
    Number(attrs?.quote_token_price_usd ?? existingPreset?.quotePriceUsd ?? 1) || 0,
  );
  const basePriceInQuote = Math.max(
    0,
    Number(attrs?.base_token_price_quote_token ?? existingPreset?.basePriceInQuote ?? 0) || 0,
  );
  const priceChange24hPct = Number(
    attrs?.price_change_percentage?.h24 ?? existingPreset?.priceChange24hPct ?? 0,
  ) || 0;
  const txns24h =
    (attrs?.transactions?.h24?.buys ?? 0) + (attrs?.transactions?.h24?.sells ?? 0) ||
    existingPreset?.txns24h ||
    0;

  return {
    address,
    label: existingPreset?.label ?? `${cleanPair} · ${dex}`,
    pairName: existingPreset?.pairName ?? cleanPair,
    baseSymbol: existingPreset?.baseSymbol ?? rawBase ?? 'BASE',
    quoteSymbol: existingPreset?.quoteSymbol ?? rawQuote ?? 'QUOTE',
    dex,
    poolModel,
    feeBps,
    protocolFeeCutPct: existingPreset?.protocolFeeCutPct ?? (poolModel === 'clmm' ? 12 : 0),
    poolConcentrationFactor:
      existingPreset?.poolConcentrationFactor ?? (poolModel === 'clmm' ? 8 : 1),
    activeDepthShare: existingPreset?.activeDepthShare ?? (poolModel === 'clmm' ? 0.35 : 1.0),
    tvlUsd,
    volume24hUsd,
    basePriceUsd,
    quotePriceUsd,
    basePriceInQuote,
    priceChange24hPct,
    txns24h,
    coingeckoBaseId: existingPreset?.coingeckoBaseId,
    coingeckoQuoteId: existingPreset?.coingeckoQuoteId,
    isStressPreset: existingPreset?.isStressPreset,
    presetNote: existingPreset?.presetNote,
  };
}

/**
 * Strictly validate, sanitize, deduplicate, and chronologically sort raw GeckoTerminal / CoinGecko OHLCV tuples.
 * Raw tuple order: [timestampSec, open, high, low, close, volumeUsd].
 */
export function parseOhlcvList(rawList: unknown): OhlcvCandle[] {
  if (!Array.isArray(rawList)) return [];
  const byTimestamp = new Map<number, OhlcvCandle>();

  for (const row of rawList) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const timestamp = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volumeUsd = Number(row[5]);

    if (
      !Number.isFinite(timestamp) ||
      timestamp <= 0 ||
      !Number.isFinite(open) ||
      open <= 0 ||
      !Number.isFinite(high) ||
      high <= 0 ||
      !Number.isFinite(low) ||
      low <= 0 ||
      !Number.isFinite(close) ||
      close <= 0 ||
      !Number.isFinite(volumeUsd) ||
      volumeUsd < 0
    ) {
      continue;
    }

    const trueHigh = Math.max(open, high, low, close);
    const trueLow = Math.min(open, high, low, close);
    const tsSec = timestamp > 1e12 ? Math.floor(timestamp / 1000) : Math.floor(timestamp);

    byTimestamp.set(tsSec, {
      timestamp: tsSec,
      open,
      high: trueHigh,
      low: trueLow,
      close,
      volumeUsd,
    });
  }

  return Array.from(byTimestamp.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export function getTimeframeQueryParams(timeframe: TimeframeKey): {
  endpointUnit: 'hour' | 'day';
  aggregate: number;
  limit: number;
} {
  if (timeframe === '1h_7d') {
    return { endpointUnit: 'hour', aggregate: 1, limit: 168 };
  }
  if (timeframe === '1d_90d') {
    return { endpointUnit: 'day', aggregate: 1, limit: 90 };
  }
  return { endpointUnit: 'hour', aggregate: 4, limit: 180 };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function redactApiKey(text: string, apiKey?: string): string {
  let clean = text
    .replace(/CG-[A-Za-z0-9_-]{6,}/g, '[REDACTED_KEY]')
    .replace(/(x_cg_(?:demo|pro)_api_key=)[^&\s]+/gi, '$1[REDACTED]');
  const key = apiKey?.trim();
  if (key && key.length >= 6) {
    clean = clean.split(key).join('[REDACTED_KEY]');
  }
  return clean;
}

class NonRetryableHttpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableHttpError';
  }
}

export class CoinGeckoSolanaClient {
  private readonly apiKey: string;
  private readonly tier: CoinGeckoApiTier;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly cache = new Map<string, { expiresAt: number; value: unknown }>();

  constructor(config: CoinGeckoClientConfig = {}) {
    this.apiKey = (config.apiKey ?? '').trim();
    this.tier = config.tier ?? (this.apiKey ? 'demo' : 'public');
    this.fetchImpl = config.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.maxRetries = config.maxRetries ?? 2;
    this.baseBackoffMs = config.baseBackoffMs ?? 1200;
  }

  private getCached<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  private setCached<T>(key: string, value: T, ttlMs: number): void {
    this.cache.set(key, { expiresAt: Date.now() + ttlMs, value });
  }

  async fetchJsonWithRetry<T>(url: string, headers: Record<string, string>): Promise<T> {
    let lastError: Error | null = null;
    const safeUrl = redactApiKey(url, this.apiKey);

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const init: RequestInit =
          Object.keys(headers).length > 0 ? { headers } : {};
        const res = await this.fetchImpl(url, init);
        if (res.ok) {
          return (await res.json()) as T;
        }
        const retryable = res.status === 429 || res.status >= 500;
        if (!retryable) {
          throw new NonRetryableHttpError(`HTTP ${res.status} from ${safeUrl}`);
        }
        if (attempt < this.maxRetries) {
          const retryAfterSec = Number(res.headers.get('retry-after'));
          const waitMs =
            Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.min(retryAfterSec * 1000, 6000)
              : this.baseBackoffMs * Math.pow(2, attempt);
          await sleep(waitMs);
          continue;
        }
        throw new Error(`HTTP ${res.status} from ${safeUrl}`);
      } catch (err) {
        if (err instanceof NonRetryableHttpError) {
          throw err;
        }
        const rawMsg = err instanceof Error ? err.message : String(err);
        lastError = new Error(redactApiKey(rawMsg, this.apiKey));
        if (attempt < this.maxRetries) {
          await sleep(this.baseBackoffMs * Math.pow(2, attempt));
        }
      }
    }

    throw lastError ?? new Error(`Request failed: ${safeUrl}`);
  }

  async fetchSpotPrices(
    ids: readonly string[] = ALL_COINGECKO_SPOT_IDS,
  ): Promise<LiveFetchEnvelope<CoinGeckoSpotMap>> {
    const key = `spot:${ids.join(',')}:${this.tier}`;
    const cached = this.getCached<LiveFetchEnvelope<CoinGeckoSpotMap>>(key);
    if (cached) return cached;

    const endpoints = resolveCoinGeckoEndpoints({ apiKey: this.apiKey, tier: this.tier });
    const url = `${endpoints.spotBaseUrl}/simple/price?ids=${encodeURIComponent(
      ids.join(','),
    )}&vs_currencies=usd&include_24hr_change=true`;

    try {
      const json = await this.fetchJsonWithRetry<CoinGeckoSpotMap>(url, endpoints.spotHeaders);
      if (json && Object.keys(json).length > 0) {
        const result: LiveFetchEnvelope<CoinGeckoSpotMap> = {
          data: json,
          source: 'live',
          fetchedAtIso: new Date().toISOString(),
        };
        this.setCached(key, result, 60_000);
        return result;
      }
      throw new Error('Empty CoinGecko spot price response.');
    } catch {
      return {
        data: VERIFIED_MAINNET_SNAPSHOT.cgPrices,
        source: 'snapshot',
        fetchedAtIso: VERIFIED_MAINNET_SNAPSHOT.capturedAt,
        notice: 'Public CoinGecko rate limit reached; serving verified Solana mainnet snapshot.',
      };
    }
  }

  async fetchMonitoredPools(
    addresses: readonly string[] = ALL_MONITORED_POOL_ADDRESSES,
  ): Promise<LiveFetchEnvelope<Record<string, PoolMetadata>>> {
    const key = `multi:${addresses.join(',')}:${this.tier}`;
    const cached = this.getCached<LiveFetchEnvelope<Record<string, PoolMetadata>>>(key);
    if (cached) return cached;

    const endpoints = resolveCoinGeckoEndpoints({ apiKey: this.apiKey, tier: this.tier });
    const presetByAddr = new Map(SOLANA_POOL_PRESETS.map((p) => [p.address, p]));
    const url = `${endpoints.onchainBaseUrl}/networks/solana/pools/multi/${addresses.join(',')}`;

    try {
      const json = await this.fetchJsonWithRetry<{ data?: RawGeckoPoolItem[] }>(
        url,
        endpoints.onchainHeaders,
      );
      const map: Record<string, PoolMetadata> = {};
      for (const item of json.data ?? []) {
        const addr = item.attributes?.address?.trim();
        const parsed = parsePoolObject(item, addr ? presetByAddr.get(addr) : undefined);
        if (parsed) {
          map[parsed.address] = parsed;
        }
      }
      if (Object.keys(map).length > 0) {
        const result: LiveFetchEnvelope<Record<string, PoolMetadata>> = {
          data: map,
          source: 'live',
          fetchedAtIso: new Date().toISOString(),
        };
        this.setCached(key, result, 90_000);
        return result;
      }
      throw new Error('No Solana pools returned from batch endpoint.');
    } catch {
      const fallbackMap: Record<string, PoolMetadata> = {};
      for (const preset of SOLANA_POOL_PRESETS) {
        fallbackMap[preset.address] = preset;
      }
      for (const [addr, rec] of Object.entries(VERIFIED_MAINNET_SNAPSHOT.pools)) {
        if (!fallbackMap[addr]) {
          fallbackMap[addr] = {
            address: rec.address,
            label: `${rec.name} · ${rec.dex}`,
            pairName: rec.name,
            baseSymbol: rec.name.split('/')[0]?.trim() ?? 'BASE',
            quoteSymbol: rec.name.split('/')[1]?.trim() ?? 'QUOTE',
            dex: rec.dex,
            poolModel: inferPoolModel(rec.dex),
            feeBps: inferFeeBpsFromPoolName(rec.name, rec.dex),
            protocolFeeCutPct: 12,
            poolConcentrationFactor: 10,
            activeDepthShare: 0.4,
            tvlUsd: rec.reserveUsd,
            volume24hUsd: rec.volume24hUsd,
            basePriceUsd: rec.basePriceUsd,
            quotePriceUsd: rec.quotePriceUsd,
            basePriceInQuote: rec.basePriceInQuote,
            priceChange24hPct: rec.priceChange24hPct,
            txns24h: rec.txns24h,
          };
        }
      }
      return {
        data: fallbackMap,
        source: 'snapshot',
        fetchedAtIso: VERIFIED_MAINNET_SNAPSHOT.capturedAt,
        notice: 'Public GeckoTerminal burst limit reached; showing verified Solana mainnet pool snapshot.',
      };
    }
  }

  async fetchSinglePool(address: string): Promise<LiveFetchEnvelope<PoolMetadata>> {
    const trimmed = address.trim();
    if (!isValidSolanaAddress(trimmed)) {
      throw new Error('Invalid Solana pool address (must decode to a 32-byte base58 public key).');
    }
    const endpoints = resolveCoinGeckoEndpoints({ apiKey: this.apiKey, tier: this.tier });
    const preset = SOLANA_POOL_PRESETS.find((p) => p.address === trimmed);
    const url = `${endpoints.onchainBaseUrl}/networks/solana/pools/${trimmed}`;
    const json = await this.fetchJsonWithRetry<{ data?: RawGeckoPoolItem }>(
      url,
      endpoints.onchainHeaders,
    );
    const parsed = json.data ? parsePoolObject(json.data, preset) : null;
    if (!parsed) {
      throw new Error(`Pool ${trimmed} was not found on Solana via CoinGecko Onchain / GeckoTerminal.`);
    }
    return {
      data: parsed,
      source: 'live',
      fetchedAtIso: new Date().toISOString(),
    };
  }

  async fetchPoolOhlcv(
    poolAddress: string,
    timeframe: TimeframeKey,
  ): Promise<LiveFetchEnvelope<OhlcvCandle[]>> {
    const trimmed = poolAddress.trim();
    if (!isValidSolanaAddress(trimmed)) {
      throw new Error('Invalid Solana pool address for OHLCV request.');
    }

    const cacheKey = `ohlcv:${trimmed}:${timeframe}:${this.tier}`;
    const cached = this.getCached<LiveFetchEnvelope<OhlcvCandle[]>>(cacheKey);
    if (cached) return cached;

    const endpoints = resolveCoinGeckoEndpoints({ apiKey: this.apiKey, tier: this.tier });
    const qp = getTimeframeQueryParams(timeframe);
    const url = `${endpoints.onchainBaseUrl}/networks/solana/pools/${trimmed}/ohlcv/${qp.endpointUnit}?aggregate=${qp.aggregate}&limit=${qp.limit}&currency=token`;

    try {
      const json = await this.fetchJsonWithRetry<{
        data?: { attributes?: { ohlcv_list?: unknown } };
      }>(url, endpoints.onchainHeaders);
      const candles = parseOhlcvList(json.data?.attributes?.ohlcv_list);
      if (candles.length >= 2) {
        const result: LiveFetchEnvelope<OhlcvCandle[]> = {
          data: candles,
          source: 'live',
          fetchedAtIso: new Date().toISOString(),
        };
        this.setCached(cacheKey, result, 120_000);
        return result;
      }
      throw new Error('Insufficient OHLCV candles returned for pool.');
    } catch (err) {
      const snapList =
        timeframe === '1d_90d'
          ? VERIFIED_MAINNET_SNAPSHOT.ohlcv1d[trimmed]
          : VERIFIED_MAINNET_SNAPSHOT.ohlcv4h[trimmed];

      if (snapList && snapList.length >= 2) {
        const sliced = timeframe === '1h_7d' ? snapList.slice(-42) : snapList;
        return {
          data: parseOhlcvList(sliced),
          source: 'snapshot',
          fetchedAtIso: VERIFIED_MAINNET_SNAPSHOT.capturedAt,
          notice:
            'Public GeckoTerminal rate limit (HTTP 429) hit during OHLCV fetch; displaying verified Solana mainnet snapshot. Add an optional CoinGecko API key for higher limits.',
        };
      }
      throw err instanceof Error ? err : new Error('Unable to fetch OHLCV candles for custom pool.');
    }
  }
}

export function getSnapshotCandlesForPool(
  poolAddress: string,
  timeframe: TimeframeKey,
): OhlcvCandle[] {
  const raw =
    timeframe === '1d_90d'
      ? VERIFIED_MAINNET_SNAPSHOT.ohlcv1d[poolAddress]
      : VERIFIED_MAINNET_SNAPSHOT.ohlcv4h[poolAddress];
  if (!raw) return [];
  const sliced = timeframe === '1h_7d' ? raw.slice(-42) : raw;
  return parseOhlcvList(sliced);
}
