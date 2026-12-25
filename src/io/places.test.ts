import { describe, expect, it, vi } from 'vitest';
import { searchPlaces } from './net';

const rows = [
  { name: 'Huntsville', latitude: 34.73, longitude: -86.59, elevation: 193, admin1: 'Alabama', country: 'United States', country_code: 'US' },
  { name: 'Huntsville', latitude: 30.72, longitude: -95.55, elevation: 122, admin1: 'Texas', country: 'United States', country_code: 'US' },
];
const reply = (body: unknown, ok = true) => vi.fn(async () => ({ ok, status: ok ? 200 : 503, json: async () => body })) as unknown as typeof fetch;

describe('searchPlaces', () => {
  it('searches the town and narrows by state abbreviation', async () => {
    const fetchImpl = reply({ results: rows });
    expect(await searchPlaces('Huntsville, AL', fetchImpl)).toEqual([{ label: 'Huntsville, Alabama, United States', latDeg: 34.73, lonDeg: -86.59, elevationM: 193 }]);
    expect(String(vi.mocked(fetchImpl).mock.calls[0][0])).toContain('name=Huntsville&');
  });
  it('returns every match for a bare name, none when nothing matches, and explains a failure', async () => {
    expect(await searchPlaces('Huntsville', reply({ results: rows }))).toHaveLength(2);
    expect(await searchPlaces('Nowhereville', reply({}))).toEqual([]);
    await expect(searchPlaces('Huntsville', reply({}, false))).rejects.toThrow(/unavailable \(HTTP 503\).*Enter the coordinates yourself/);
  });
});
