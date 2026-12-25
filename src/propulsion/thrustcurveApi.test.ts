/**
 * ThrustCurve.org API client tests (C4, engine only).
 *
 * Contracts under test: search response mapping to validated MotorSummary
 * records (finite/positive, absent fields dropped, never fabricated),
 * fail-closed on HTTP errors with Retry-After surfaced, TTL cache behaviour,
 * and the search -> download -> parse round trip into parseRaspEng/
 * parseRseXml. Fetch is fully mocked — no network in tests.
 */
import { describe, it, expect, vi } from 'vitest';
import { searchMotors, searchMotorsByText, matchManufacturer, downloadMotorSimfile, ThrustCurveApiError } from './thrustcurveApi';
import { parseRaspEng, parseRseXml } from '../formats/engParser';

const SAMPLE_ENG = [
  '; Estes C6 certified thrust curve (RASP .eng layout)',
  'Estes C6 18 70 Estes 8.8 6.06 14.2 0.0125 0.0248',
  '0.00 0.0',
  '0.08 4.5',
  '0.18 14.2',
  '0.28 8.5',
  '0.50 4.8',
  '1.00 4.4',
  '1.50 4.2',
  '1.86 0.0',
  '',
].join('\n');

const SAMPLE_RSE = `<?xml version="1.0" encoding="UTF-8"?>
<rocket-engine-data>
  <motor-type>solid</motor-type>
  <manufacturer>Estes</manufacturer>
  <code>C6</code>
  <description>Estes C6-3</description>
  <diameter>18</diameter>
  <length>70</length>
  <init-weight>24.8</init-weight>
  <prop-weight>12.5</prop-weight>
  <burn-time>1.86</burn-time>
  <avg-thrust>6.06</avg-thrust>
  <peak-thrust>14.2</peak-thrust>
  <data>
    <data-point><time>0.00</time><thrust>0</thrust></data-point>
    <data-point><time>0.08</time><thrust>4.5</thrust></data-point>
    <data-point><time>0.18</time><thrust>14.2</thrust></data-point>
    <data-point><time>0.28</time><thrust>8.5</thrust></data-point>
    <data-point><time>0.50</time><thrust>4.8</thrust></data-point>
    <data-point><time>1.00</time><thrust>4.4</thrust></data-point>
    <data-point><time>1.50</time><thrust>4.2</thrust></data-point>
    <data-point><time>1.86</time><thrust>0</thrust></data-point>
  </data>
</rocket-engine-data>`;

const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/** Mock fetch consuming one canned Response per call, recording RequestInit. */
function fetchMock(...responses: Response[]) {
  const calls: RequestInit[] = [];
  const fn = vi.fn(async (_url: string, init?: RequestInit) => {
    calls.push(init ?? {});
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch call');
    return next;
  });
  return { fn, calls };
}

const C6_RESULT = {
  motorId: '5872d0980002310000000015',
  manufacturer: 'Estes Industries',
  manufacturerAbbrev: 'Estes',
  designation: 'C6',
  commonName: 'C6',
  impulseClass: 'C',
  diameter: 18,
  length: 70,
  avgThrustN: 4.7,
  maxThrustN: 14.1,
  totImpulseNs: 8.8,
  burnTimeS: 1.9,
  dataFiles: 3,
};

async function caught<T>(p: Promise<T>): Promise<unknown> {
  try {
    await p;
    return undefined;
  } catch (err) {
    return err;
  }
}

describe('searchMotors', () => {
  it('maps a search response to validated MotorSummary records', async () => {
    const { fn, calls } = fetchMock(jsonResponse({ results: [C6_RESULT] }));
    const summaries = await searchMotors({ designation: 'C6' }, fn, { baseUrl: 'https://search.test' });

    expect(summaries).toEqual([
      {
        id: '5872d0980002310000000015',
        designation: 'C6',
        manufacturer: 'Estes Industries',
        totalImpulseNs: 8.8,
        avgThrustN: 4.7,
        burnTimeS: 1.9,
        diameterMm: 18,
        lengthMm: 70,
      },
    ]);
    const firstCall = calls[0];
    if (!firstCall) throw new Error('expected a search request');
    expect(JSON.parse(String(firstCall.body))).toEqual({ designation: 'C6' });
  });

  it('falls back to manufacturerAbbrev when the full name is absent', async () => {
    const { manufacturer: _manufacturer, ...rest } = C6_RESULT;
    const { fn } = fetchMock(jsonResponse({ results: [{ ...rest, length: 70 }] }));
    const [summary] = await searchMotors({ manufacturer: 'Estes' }, fn, { baseUrl: 'https://search.test1' });
    if (!summary) throw new Error('expected exactly one summary');
    expect(summary.manufacturer).toBe('Estes');
  });

  it('drops records with non-finite, non-positive, or missing metrics', async () => {
    const { fn } = fetchMock(
      jsonResponse({
        results: [
          C6_RESULT,
          { ...C6_RESULT, motorId: 'neg', avgThrustN: -4.7 },
          { ...C6_RESULT, motorId: 'zero', burnTimeS: 0 },
          { ...C6_RESULT, motorId: 'str', diameter: '18' },
          { ...C6_RESULT, motorId: 'no-length', length: undefined },
          { ...C6_RESULT, motorId: 'no-name', designation: undefined },
          'not-an-object',
        ],
      }),
    );
    const summaries = await searchMotors({ designation: 'C6' }, fn, { baseUrl: 'https://search.test2' });
    expect(summaries.map((s) => s.id)).toEqual(['5872d0980002310000000015']);
  });

  it('throws on structurally invalid payloads', async () => {
    const bad = [
      jsonResponse({ results: 'nope' }),
      jsonResponse([1, 2, 3]),
      jsonResponse({ error: 'Invalid commonName value "X6".' }),
    ];
    for (const response of bad) {
      const { fn } = fetchMock(response);
      const err = await caught(searchMotors({ designation: 'C6' }, fn, { baseUrl: 'https://bad.test' }));
      expect(err).toBeInstanceOf(ThrustCurveApiError);
    }
  });

  it('rejects an empty query without calling the network', async () => {
    const { fn } = fetchMock();
    const err = await caught(searchMotors({}, fn, { baseUrl: 'https://noop.test' }));
    expect(err).toBeInstanceOf(ThrustCurveApiError);
    expect(fn).not.toHaveBeenCalled();
  });

  it('keeps hasDataFiles out of the request and filters results client-side', async () => {
    // Upstream hasDataFiles matches 0 motors (verified 2026-09-27) even
    // though records report dataFiles > 0, so the criterion must not reach
    // the wire and the promise (importable curves only) is kept locally.
    const { fn, calls } = fetchMock(
      jsonResponse({
        results: [
          C6_RESULT,
          { ...C6_RESULT, motorId: 'no-files', dataFiles: 0 },
          { ...C6_RESULT, motorId: 'bad-count', dataFiles: -2 },
          { ...C6_RESULT, motorId: 'missing-count', dataFiles: undefined },
        ],
      }),
    );
    const summaries = await searchMotors(
      { designation: 'C6', hasDataFiles: true, maxResults: 25 },
      fn,
      { baseUrl: 'https://hasdata.test' },
    );
    expect(summaries.map((s) => s.id)).toEqual(['5872d0980002310000000015']);
    const firstCall = calls[0];
    if (!firstCall) throw new Error('expected a search request');
    expect(JSON.parse(String(firstCall.body))).toEqual({ designation: 'C6', maxResults: 25 });
  });

  it('does not filter on dataFiles when hasDataFiles is not requested', async () => {
    const { fn } = fetchMock(
      jsonResponse({ results: [{ ...C6_RESULT, motorId: 'no-files', dataFiles: 0 }] }),
    );
    const summaries = await searchMotors(
      { designation: 'C6' },
      fn,
      { baseUrl: 'https://nofilter.test' },
    );
    expect(summaries.map((s) => s.id)).toEqual(['no-files']);
  });
});

describe('searchMotors error handling', () => {
  it('surfaces HTTP status and Retry-After on rate limits', async () => {
    const { fn } = fetchMock(new Response('rate limited', { status: 429, headers: { 'retry-after': '120' } }));
    const err = await caught(searchMotors({ designation: 'C6' }, fn, { baseUrl: 'https://err.test' }));
    expect(err).toBeInstanceOf(ThrustCurveApiError);
    expect((err as ThrustCurveApiError).status).toBe(429);
    expect((err as ThrustCurveApiError).retryAfterSeconds).toBe(120);
  });

  it('throws fail-closed on 5xx and on transport failures', async () => {
    const server = fetchMock(new Response('boom', { status: 503 }));
    const err = await caught(searchMotors({ designation: 'C6' }, server.fn, { baseUrl: 'https://err.test1' }));
    expect(err).toBeInstanceOf(ThrustCurveApiError);
    expect((err as ThrustCurveApiError).status).toBe(503);
    expect((err as ThrustCurveApiError).retryAfterSeconds).toBeUndefined();

    const network = vi.fn(async () => {
      throw new Error('ECONNRESET');
    });
    const netErr = await caught(searchMotors({ designation: 'C6' }, network, { baseUrl: 'https://err.test2' }));
    expect(netErr).toBeInstanceOf(ThrustCurveApiError);
    expect((netErr as ThrustCurveApiError).status).toBe(0);
    expect((netErr as Error).message).toContain('ECONNRESET');
  });
});

describe('searchMotors cache', () => {
  it('serves identical queries from cache within TTL and refetches after expiry', async () => {
    vi.useFakeTimers();
    try {
      const baseUrl = 'https://cache.test';
      const { fn } = fetchMock(
        jsonResponse({ results: [C6_RESULT] }),
        jsonResponse({ results: [C6_RESULT] }),
      );
      const options = { baseUrl, cacheTtlMs: 1000 };
      const query = { designation: 'C6' };

      const first = await searchMotors(query, fn, options);
      await searchMotors(query, fn, options);
      expect(first.length).toBe(1);
      expect(fn).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(999);
      await searchMotors(query, fn, options);
      expect(fn).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(2);
      await searchMotors(query, fn, options);
      expect(fn).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not share cache entries between different queries', async () => {
    const baseUrl = 'https://cache.test1';
    const { fn } = fetchMock(
      jsonResponse({ results: [C6_RESULT] }),
      jsonResponse({ results: [C6_RESULT] }),
    );
    await searchMotors({ designation: 'C6' }, fn, { baseUrl });
    await searchMotors({ designation: 'C6', maxResults: 10 }, fn, { baseUrl });
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('downloadMotorSimfile', () => {
  it('downloads a certified RASP .eng that parseRaspEng consumes (round trip)', async () => {
    const motorId = '5872d0980002310000000015';
    const { fn, calls } = fetchMock(
      jsonResponse({
        results: [{ motorId, simfileId: 'sim1', format: 'RASP', source: 'cert', data: b64(SAMPLE_ENG) }],
      }),
    );
    const text = await downloadMotorSimfile(motorId, fn, { baseUrl: 'https://dl.test' });
    expect(text).toBe(SAMPLE_ENG);

    expect(calls[0].method).toBe('POST');
    expect(JSON.parse(String(calls[0].body))).toEqual({ motorIds: [motorId], format: 'RASP', data: 'file' });

    const spec = parseRaspEng(text);
    expect(spec.designation).toBe('Estes C6');
    expect(spec.diameter).toBeCloseTo(0.018, 6);
    expect(spec.burnTime).toBeCloseTo(1.86, 3);
  });

  it('falls back to RockSim .rse when no RASP file exists', async () => {
    const motorId = 'rocket-rs';
    const { fn, calls } = fetchMock(
      jsonResponse({ results: [] }),
      jsonResponse({ results: [{ motorId, simfileId: 'sim2', format: 'RockSim', source: 'mfr', data: b64(SAMPLE_RSE) }] }),
    );
    const text = await downloadMotorSimfile(motorId, fn, { baseUrl: 'https://dl.test1' });
    expect(fn).toHaveBeenCalledTimes(2);
    const rockSimCall = calls[1];
    if (!rockSimCall) throw new Error('expected a RockSim download request');
    expect(JSON.parse(String(rockSimCall.body))).toEqual({ motorIds: [motorId], format: 'RockSim', data: 'file' });

    const spec = parseRseXml(text);
    expect(spec.designation).toBe('Estes C6');
    expect(spec.manufacturer).toBe('Estes');
    expect(spec.diameter).toBeCloseTo(0.018, 6);
  });

  it('prefers certified simfiles over user uploads', async () => {
    const motorId = 'm1';
    const certified = '; certified file\nEstes C6 18 70 Estes 8.8 6.06 14.2 0.0125 0.0248\n0 0\n1 0\n';
    const { fn } = fetchMock(
      jsonResponse({
        results: [
          { motorId, simfileId: 'u', format: 'RASP', source: 'user', data: b64('; user junk\n') },
          { motorId, simfileId: 'c', format: 'RASP', source: 'cert', data: b64(certified) },
        ],
      }),
    );
    const text = await downloadMotorSimfile(motorId, fn, { baseUrl: 'https://dl.test2' });
    expect(text).toBe(certified);
  });

  it('fails closed when no simfile exists for the motor', async () => {
    const { fn } = fetchMock(jsonResponse({ results: [] }), jsonResponse({ results: [] }));
    const err = await caught(downloadMotorSimfile('ghost', fn, { baseUrl: 'https://dl.test3' }));
    expect(err).toBeInstanceOf(ThrustCurveApiError);
    expect(fn).toHaveBeenCalledTimes(2); // RASP then RockSim, both empty
  });

  it('fails closed on undecodable simfile data and on HTTP errors', async () => {
    const motorId = 'bad';
    const { fn } = fetchMock(
      jsonResponse({ results: [{ motorId, simfileId: 's', format: 'RASP', source: 'cert', data: '!!!not-base64!!!' }] }),
    );
    const err = await caught(downloadMotorSimfile(motorId, fn, { baseUrl: 'https://dl.test4' }));
    expect(err).toBeInstanceOf(ThrustCurveApiError);

    const httpOnly = fetchMock(new Response('gone', { status: 404, headers: { 'retry-after': '30' } }));
    const httpErr = await caught(downloadMotorSimfile('x', httpOnly.fn, { baseUrl: 'https://dl.test5' }));
    expect(httpErr).toBeInstanceOf(ThrustCurveApiError);
    expect((httpErr as ThrustCurveApiError).status).toBe(404);
    expect((httpErr as ThrustCurveApiError).retryAfterSeconds).toBe(30);
  });
});
describe('searchMotorsByText', () => {
  const MANUFACTURERS = { manufacturers: [{ name: 'AeroTech', abbrev: 'AeroTech' }, { name: 'Estes Industries', abbrev: 'Estes' }, { name: 'Cesaroni Technology', abbrev: 'Cesaroni' }] };
  const K550W = { ...C6_RESULT, motorId: 'k550w', manufacturer: 'AeroTech', manufacturerAbbrev: 'AeroTech', designation: 'K550W', commonName: 'K550' };
  const SCR_C6 = { ...C6_RESULT, motorId: 'scr-c6', manufacturer: 'Southern Cross Rocketry', designation: 'SCR-C6' };

  /** Routes like the live API (probed 2026-11-17): exact designation, patterned commonName, listed manufacturer only. */
  function api(base: string) {
    const bodies: Array<Record<string, unknown>> = [];
    const fn = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (url === `${base}/metadata.json`) return jsonResponse(MANUFACTURERS);
      bodies.push(body);
      const all = [C6_RESULT, SCR_C6, K550W];
      const results = all.filter((r) =>
        (body.designation === undefined || r.designation.toLowerCase() === String(body.designation).toLowerCase()) &&
        (body.commonName === undefined || r.commonName.toLowerCase() === String(body.commonName).toLowerCase()) &&
        (body.manufacturer === undefined || r.manufacturerAbbrev === body.manufacturer));
      return jsonResponse({ matches: body.manufacturer === 'AeroTech' && body.designation === undefined ? 307 : results.length, results });
    });
    return { fn, bodies };
  }

  it('finds a motor by common name when the designation differs (K550 → K550W)', async () => {
    const { fn, bodies } = api('https://text1.test');
    const out = await searchMotorsByText('k550', fn, { baseUrl: 'https://text1.test', minRequestIntervalMs: 0 });
    expect(out.results.map((r) => r.designation)).toEqual(['K550W']);
    expect(bodies.map((b) => Object.keys(b).filter((k) => k !== 'maxResults'))).toEqual([['designation'], ['commonName']]);
    // A designation-only query never costs the metadata request.
    expect(fn.mock.calls.some(([url]) => String(url).endsWith('/metadata.json'))).toBe(false);
  });

  it('finds a motor typed with its ejection delay (C6-5, H128W-14A)', async () => {
    const { fn, bodies } = api('https://text-delay.test');
    const out = await searchMotorsByText('C6-5', fn, { baseUrl: 'https://text-delay.test', minRequestIntervalMs: 0 });
    expect(out.results.map((r) => r.id)).toContain(C6_RESULT.motorId);
    expect(bodies.map((b) => b.designation ?? b.commonName)).toEqual(['C6-5', 'C6', 'C6']);
    const k = await searchMotorsByText('AeroTech K550W-14A', fn, { baseUrl: 'https://text-delay.test', minRequestIntervalMs: 0 });
    expect(k.results.map((r) => r.designation)).toEqual(['K550W']);
  });

  it('merges designation and common-name hits by motor id', async () => {
    const { fn } = api('https://text2.test');
    const out = await searchMotorsByText('C6', fn, { baseUrl: 'https://text2.test', minRequestIntervalMs: 0 });
    // The Estes C6 matches both searches but is listed once; SCR-C6 only matches by common name.
    expect(out.results.map((r) => r.id)).toEqual([C6_RESULT.motorId, 'scr-c6']);
  });

  it('reads a manufacturer in any case, alone or before a designation', async () => {
    const { fn, bodies } = api('https://text3.test');
    const byMaker = await searchMotorsByText('aerotech', fn, { baseUrl: 'https://text3.test', minRequestIntervalMs: 0 });
    expect(byMaker.manufacturer?.abbrev).toBe('AeroTech');
    expect(bodies[0].manufacturer).toBe('AeroTech');
    expect(byMaker.attempts[0]).toMatchObject({ field: 'manufacturer', matches: 307, shown: 1 });

    const both = await searchMotorsByText('Aerotech K550W', fn, { baseUrl: 'https://text3.test', minRequestIntervalMs: 0 });
    expect(both.results.map((r) => r.designation)).toEqual(['K550W']);
    expect(bodies[bodies.length - 1]).toMatchObject({ manufacturer: 'AeroTech', designation: 'K550W' });
  });

  it('returns an empty result as a real "no matches", and throws when every request failed', async () => {
    const { fn } = api('https://text4.test');
    const none = await searchMotorsByText('Z9000', fn, { baseUrl: 'https://text4.test', minRequestIntervalMs: 0 });
    expect(none.results).toEqual([]);
    expect(none.failures).toEqual([]);

    const down = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    const err = await caught(searchMotorsByText('estes C6', down, { baseUrl: 'https://text5.test', minRequestIntervalMs: 0 }));
    expect(err).toBeInstanceOf(ThrustCurveApiError);
    expect((err as Error).message).toContain('ECONNREFUSED');
  });

  it('keeps results but reports a failed part of the search', async () => {
    const fn = vi.fn(async (url: string) => {
      if (url.endsWith('/metadata.json')) return new Response('down', { status: 503 });
      return jsonResponse({ results: [C6_RESULT] });
    });
    const out = await searchMotorsByText('C6 estes', fn, { baseUrl: 'https://text6.test', minRequestIntervalMs: 0 });
    expect(out.results).toHaveLength(1);
    expect(out.failures).toEqual([{ field: 'manufacturer lookup', value: 'C6 estes', message: expect.stringContaining('HTTP 503') }]);
  });

  it('spaces its requests for the 2-per-second limit', async () => {
    const { fn } = api('https://text7.test');
    const started: number[] = [];
    const timed = vi.fn(async (url: string, init?: RequestInit) => { started.push(Date.now()); return fn(url, init); });
    await searchMotorsByText('C6', timed, { baseUrl: 'https://text7.test', minRequestIntervalMs: 120 });
    expect(started).toHaveLength(2);
    expect(started[1] - started[0]).toBeGreaterThanOrEqual(110);
  });
});

describe('matchManufacturer', () => {
  const list = [{ name: 'AeroTech', abbrev: 'AeroTech' }, { name: 'Cesaroni Technology', abbrev: 'Cesaroni' }, { name: 'Kosdon by AeroTech', abbrev: 'KBA' }];
  it('matches names and abbreviations ignoring case and punctuation, and unique prefixes of four or more', () => {
    expect(matchManufacturer('aerotech', list)?.abbrev).toBe('AeroTech');
    expect(matchManufacturer('Aero Tech', list)?.abbrev).toBe('AeroTech');
    expect(matchManufacturer('cesar', list)?.abbrev).toBe('Cesaroni');
    expect(matchManufacturer('kba', list)?.abbrev).toBe('KBA');
    expect(matchManufacturer('ces', list)).toBeNull();
    expect(matchManufacturer('C6', list)).toBeNull();
  });
});

describe('ThrustCurve payload bounds', () => {
  it('refuses oversized base64 simfile responses before decoding', async () => {
    const hugeBase64 = 'A'.repeat(6 * 1024 * 1024);
    const fn = vi.fn(async () => jsonResponse({ results: [{ motorId: 'oversized-id', format: 'RASP', source: 'cert', data: hugeBase64 }] }));
    const err = await caught(downloadMotorSimfile('oversized-id', fn, { baseUrl: 'https://bounds.test' }));
    expect(err).toBeInstanceOf(ThrustCurveApiError);
    expect((err as Error).message).toContain('oversized simfile');
  });
});
