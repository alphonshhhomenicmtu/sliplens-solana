import { describe, expect, it, vi } from 'vitest';
import {
  CoinGeckoSolanaClient,
  getSnapshotCandlesForPool,
  getTimeframeQueryParams,
  inferFeeBpsFromPoolName,
  inferPoolModel,
  parseOhlcvList,
  parsePoolObject,
  redactApiKey,
  resolveCoinGeckoEndpoints,
} from '../src/data/coingeckoClient';
import { SOLANA_POOL_PRESETS } from '../src/data/presets';

describe('CoinGecko & GeckoTerminal API client, parser, and 429 resilience', () => {
  it('routes public zero-key, demo key, and pro analyst key to exact endpoints and headers', () => {
    const pub = resolveCoinGeckoEndpoints({});
    expect(pub.effectiveTier).toBe('public');
    expect(pub.spotBaseUrl).toBe('https://api.coingecko.com/api/v3');
    expect(pub.onchainBaseUrl).toBe('https://api.geckoterminal.com/api/v2');
    expect(pub.spotHeaders).toEqual({});
    expect(pub.onchainHeaders).toEqual({});

    const demo = resolveCoinGeckoEndpoints({ apiKey: 'CG-demo-example', tier: 'demo' });
    expect(demo.effectiveTier).toBe('demo');
    expect(demo.spotHeaders['x-cg-demo-api-key']).toBe('CG-demo-example');

    const pro = resolveCoinGeckoEndpoints({ apiKey: 'CG-pro-example', tier: 'pro' });
    expect(pro.effectiveTier).toBe('pro');
    expect(pro.spotBaseUrl).toBe('https://pro-api.coingecko.com/api/v3');
    expect(pro.onchainBaseUrl).toBe('https://pro-api.coingecko.com/api/v3/onchain');
    expect(pro.onchainHeaders['x-cg-pro-api-key']).toBe('CG-pro-example');
  });

  it('sanitizes, deduplicates, normalizes ms timestamps, and chronologically sorts OHLCV rows', () => {
    const raw = [
      [1_760_007_200, 100, 102, 99, 101, 5000],
      [1_760_003_600_000, 95, 96, 98, 97, 2000], // ms timestamp + swapped high/low
      [1_760_003_600, 96, 99, 95, 98, 2500], // duplicate timestamp (later row wins)
      [1_760_010_800, 0, 100, 90, 95, 1000], // invalid 0 open -> dropped
      [1_760_014_400, Number.NaN, 100, 90, 95, 1000], // NaN -> dropped
      [1_760_018_000, 101, 104, 100, 103, -50], // negative vol -> dropped
    ];
    const parsed = parseOhlcvList(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.timestamp).toBe(1_760_003_600);
    expect(parsed[1]!.timestamp).toBe(1_760_007_200);
    expect(parsed[0]!.high).toBeGreaterThanOrEqual(parsed[0]!.low);
  });

  it('infers fee tiers and pool models from GeckoTerminal pool names and DEX IDs', () => {
    expect(inferFeeBpsFromPoolName('SOL / USDC 0.04%', 'raydium-clmm')).toBe(4);
    expect(inferFeeBpsFromPoolName('JitoSOL / SOL 0.01%', 'orca')).toBe(1);
    expect(inferFeeBpsFromPoolName('BONK / SOL 0.3%', 'orca')).toBe(30);
    expect(inferPoolModel('raydium-clmm')).toBe('clmm');
    expect(inferPoolModel('orca')).toBe('clmm');
    expect(inferPoolModel('meteora')).toBe('clmm');
    expect(inferPoolModel('raydium')).toBe('cpmm');
  });

  it('parses valid GeckoTerminal pool objects and rejects malformed Solana addresses', () => {
    const valid = parsePoolObject({
      attributes: {
        address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE',
        name: 'SOL / USDC 0.04%',
        reserve_in_usd: '13791376.5',
        volume_usd: { h24: '235890282.1' },
        base_token_price_usd: '56.94',
        quote_token_price_usd: '0.9994',
        base_token_price_quote_token: '56.97',
        price_change_percentage: { h24: '-15.4' },
        transactions: { h24: { buys: 4200, sells: 4800 } },
      },
      relationships: { dex: { data: { id: 'orca' } } },
    });
    expect(valid).not.toBeNull();
    expect(valid!.tvlUsd).toBeCloseTo(13_791_376.5, 1);
    expect(valid!.feeBps).toBe(4);
    expect(valid!.txns24h).toBe(9000);

    const bad = parsePoolObject({
      attributes: { address: 'not-a-valid-solana-pubkey-0OIl' },
    });
    expect(bad).toBeNull();
  });

  it('retries HTTP 429 with backoff and succeeds when subsequent response returns 200', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: { error_code: 429 } }), {
          status: 429,
          headers: { 'retry-after': '0' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ solana: { usd: 57.12, usd_24h_change: -5.1 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const client = new CoinGeckoSolanaClient({
      fetchImpl: fetchMock,
      maxRetries: 2,
      baseBackoffMs: 5,
    });
    const res = await client.fetchSpotPrices(['solana']);
    expect(res.source).toBe('live');
    expect(res.data.solana?.usd).toBe(57.12);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Second call hits in-memory TTL cache without calling fetch again
    const cached = await client.fetchSpotPrices(['solana']);
    expect(cached.source).toBe('live');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back cleanly to verified Solana mainnet snapshot when OHLCV endpoint exhausts 429 retries', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('Rate limited', { status: 429 }),
    );
    const client = new CoinGeckoSolanaClient({
      fetchImpl: fetchMock,
      maxRetries: 1,
      baseBackoffMs: 5,
    });

    const preset = SOLANA_POOL_PRESETS[0]!;
    const res = await client.fetchPoolOhlcv(preset.address, '4h_30d');
    expect(res.source).toBe('snapshot');
    expect(res.data.length).toBeGreaterThanOrEqual(100);
    expect(res.notice).toContain('429');
  });

  it('batches all monitored pools into one multi-pool HTTP request', async () => {
    const sampleAddr = SOLANA_POOL_PRESETS[0]!.address;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              attributes: {
                address: sampleAddr,
                name: 'SOL / USDC',
                reserve_in_usd: '4600000',
                volume_usd: { h24: '47000000' },
                base_token_price_usd: '57.0',
                quote_token_price_usd: '1.0',
                base_token_price_quote_token: '57.0',
              },
              relationships: { dex: { data: { id: 'raydium-clmm' } } },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const client = new CoinGeckoSolanaClient({ fetchImpl: fetchMock, baseBackoffMs: 5 });
    const res = await client.fetchMonitoredPools([sampleAddr]);
    expect(res.source).toBe('live');
    expect(res.data[sampleAddr]?.tvlUsd).toBe(4_600_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(`/networks/solana/pools/multi/${sampleAddr}`);
  });

  it('rejects invalid Solana pool addresses locally before invoking fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = new CoinGeckoSolanaClient({ fetchImpl: fetchMock });
    await expect(client.fetchSinglePool('bad_address_0OIl')).rejects.toThrow();
    await expect(client.fetchPoolOhlcv('bad_address_0OIl', '4h_30d')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps timeframes and snapshot fallback slices consistently', () => {
    expect(getTimeframeQueryParams('1h_7d')).toEqual({ endpointUnit: 'hour', aggregate: 1, limit: 168 });
    expect(getTimeframeQueryParams('4h_30d')).toEqual({ endpointUnit: 'hour', aggregate: 4, limit: 180 });
    expect(getTimeframeQueryParams('1d_90d')).toEqual({ endpointUnit: 'day', aggregate: 1, limit: 90 });

    const addr = SOLANA_POOL_PRESETS[0]!.address;
    expect(getSnapshotCandlesForPool(addr, '1h_7d').length).toBe(42);
    expect(getSnapshotCandlesForPool(addr, '4h_30d').length).toBeGreaterThanOrEqual(150);
    expect(getSnapshotCandlesForPool(addr, '1d_90d').length).toBeGreaterThanOrEqual(80);
  });

  it('fails fast on non-retryable HTTP 404 errors without wasting retry attempts', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('Not Found', { status: 404 }),
    );
    const client = new CoinGeckoSolanaClient({
      fetchImpl: fetchMock,
      maxRetries: 2,
      baseBackoffMs: 5,
    });
    const validAddr = SOLANA_POOL_PRESETS[0]!.address;
    await expect(client.fetchSinglePool(validAddr)).rejects.toThrow(/HTTP 404/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('redacts CoinGecko API key tokens from error strings and URLs', () => {
    const dummyKey = ['CG', 'example', '000000'].join('-');
    const raw = `Failed fetching https://pro-api.coingecko.com/api/v3/simple/price?x_cg_pro_api_key=${dummyKey}`;
    const redacted = redactApiKey(raw, dummyKey);
    expect(redacted).not.toContain(dummyKey);
    expect(redacted).toContain('[REDACTED');
  });
});
