"""Build an engine atmosphereTable [[z m ASL, p Pa, T K], ...] from UWyo soundings.

Rule (frozen in RUN-RECORD-L1-soundings.md):
  1. Each sounding: geopotential height H -> geometric z = Re H / (Re - H).
  2. Soundings are combined on a common 250 m grid (bottom = highest first
     level, top = lowest last level): T linear and ln p linear in z, then a
     weighted mean of T and ln p (weights from the documented launch time).
  3. Pad layer (site altitude up to the first grid level): T linear between
     the documented site temperature and the sounding's first-level mean;
     p hydrostatic from the first level down with the layer-mean T.
  4. Above the sounding top up to 50 km: 1976 US Standard Atmosphere lapse
     rates (+1.0 K/km to 32 km, +2.8 K/km to 47 km, 0 above) continued from
     the sounding's top temperature; p hydrostatic with g(z) = g0 (Re/(Re+z))^2.
Usage: build_table.py SITE_ALT_M SITE_T_C OUT.json FILE:WEIGHT [FILE:WEIGHT ...]
"""
import json, math, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from parse_uwyo import parse

RE = 6356766.0
G0 = 9.80665
R = 287.05287


def geometric(h):
    return RE * h / (RE - h)


def g_at(z):
    return G0 * (RE / (RE + z)) ** 2


def interp(prof, z):
    for a, b in zip(prof, prof[1:]):
        if a[0] <= z <= b[0]:
            f = (z - a[0]) / (b[0] - a[0]) if b[0] > a[0] else 0.0
            return a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])
    raise ValueError(f"{z} outside profile")


ISOTHERMAL_TOP = os.environ.get("SOUNDING_ISOTHERMAL_TOP") == "1"  # sensitivity only


def ussa_lapse(z):
    if ISOTHERMAL_TOP:
        return 0.0
    if z < 32000.0:
        return 0.0010
    if z < 47000.0:
        return 0.0028
    return 0.0


def build(site_alt, site_t_c, inputs):
    profs, weights = [], []
    for path, w in inputs:
        rows = parse(path)
        prof = []
        for p_hpa, h, t_c in rows:
            z = geometric(h)
            if prof and z <= prof[-1][0]:
                continue
            prof.append((z, math.log(p_hpa * 100.0), t_c + 273.15))
        profs.append(prof)
        weights.append(w)
    wsum = sum(weights)
    weights = [w / wsum for w in weights]
    bottom = max(p[0][0] for p in profs)
    top = min(p[-1][0] for p in profs)
    grid = [bottom]
    z = math.ceil(bottom / 250.0) * 250.0
    while z < top:
        if z > bottom:
            grid.append(z)
        z += 250.0
    grid.append(top)
    mid = []
    for z in grid:
        lp = t = 0.0
        for prof, w in zip(profs, weights):
            a, b = interp(prof, z)
            lp += w * a
            t += w * b
        mid.append([z, math.exp(lp), t])
    # Pad layer.
    zb, pb, tb = mid[0]
    if site_alt > zb:
        raise ValueError("site above sounding bottom: not handled by the frozen rule")
    ts = site_t_c + 273.15
    tm = 0.5 * (ts + tb)
    ps = pb * math.exp(g_at(0.5 * (site_alt + zb)) * (zb - site_alt) / (R * tm))
    low = [[site_alt - 100.0, ps * math.exp(g_at(site_alt) * 100.0 / (R * ts)), ts], [site_alt, ps, ts]]
    # Upper extension.
    up = []
    z, p, t = mid[-1]
    step = 250.0
    while z < 50000.0:
        z2 = min(z + step, 50000.0)
        t2 = t + ussa_lapse(z) * (z2 - z)
        p2 = p * math.exp(-g_at(0.5 * (z + z2)) * (z2 - z) / (R * 0.5 * (t + t2)))
        up.append([z2, p2, t2])
        z, p, t = z2, p2, t2
    knots = low + mid + up
    return [[round(k[0], 2), round(k[1], 4), round(k[2], 4)] for k in knots]


if __name__ == "__main__":
    site_alt, site_t, out = float(sys.argv[1]), float(sys.argv[2]), sys.argv[3]
    inputs = []
    for a in sys.argv[4:]:
        f, w = a.rsplit(":", 1)
        inputs.append((f, float(w)))
    k = build(site_alt, site_t, inputs)
    json.dump({"inputs": [[os.path.basename(f), w] for f, w in inputs], "siteAltitudeM": site_alt,
               "siteTemperatureC": site_t, "atmosphereTable": k}, open(out, "w"))
    print(out, len(k), "knots", k[0], k[1], k[2], "...", k[-1])
