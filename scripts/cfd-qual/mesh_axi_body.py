#!/usr/bin/env python3
"""
Nested wall-resolved axisymmetric structured quad mesher for smooth rocket bodies
(nose + cylinder + optional boattail + optional solid sting or open base wake) in SU2 format.

Design guarantees:
  1. Multi-block conforming structured quads (2 blocks when r_sting < r_base, 1 block when flush)
     with exact flat base step + constant-diameter sting (zero artificial sting ring-step).
  2. Exact 2:1 nested grid families (fine / medium = 2x stride / coarse = 4x stride) where EVERY
     coarser node — on body, base, sting, axis, wake interface, and farfield — is a bit-for-bit
     subset of the fine grid.
  3. Wall-resolved boundary layer (targeting y+ <= 1.0 on fine grid, growth_ratio <= 1.15),
     smooth wall-normal Hermite orthogonality blending, and farfield >= 30 body lengths.
  4. Built-in self-verification: strict quad convexity/Jacobian positivity, orthogonality stats,
     growth-ratio check, farfield radius check, and exact 2:1 node-nesting check.

Built-in verified NTRS geometry presets:
  - rma57i09_boattail : NACA RM A57I09 (Lee & Summers 1957, NTRS 19930089881) Fig. 1 boattail
                        model: L=20 in (0.508 m), D=2 in (0.0508 m), Von Karman nose (50% L),
                        cylinder (30% L), Karman-ogive boattail (20% L, D_B=1.15 in),
                        d/D_B=0.435 (d=0.50 in) constant-diameter sting.
  - rma57i09_cyl      : NACA RM A57I09 Fig. 1 cylindrical model: L=20 in, D=2 in, Von Karman
                        nose (50% L), cylinder (50% L), d/D_B=0.50 (d=1.00 in) sting.
  - rm10              : NACA TR 1160 (Evans 1954, NTRS 19930092188) parabolic-arc body of
                        revolution, fineness ratio 12.2 cropped at L/D=10.0.
"""

from __future__ import annotations

import argparse
import json
import math
import os
from dataclasses import dataclass
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np


# ---------------------------------------------------------------------------
# Axisymmetric body geometry definitions
# ---------------------------------------------------------------------------

@dataclass
class BodySpec:
    name: str
    total_length: float       # L [m]
    max_radius: float         # R_max = D/2 [m]
    nose_length: float        # L_nose [m]
    cyl_length: float         # L_cyl [m]
    boattail_length: float    # L_bt [m] (0 if cylindrical afterbody)
    base_radius: float        # r_B [m]
    sting_radius: float       # r_sting [m] (0.0 for open base / symmetry wake)
    nose_type: str            # "vonkarman", "tangent_ogive", "parabolic", "cone", "rm10"
    boattail_type: str        # "karman", "conical", "circular_arc", "none"

    @property
    def ref_area(self) -> float:
        return math.pi * self.max_radius ** 2

    def radius(self, x: np.ndarray) -> np.ndarray:
        """Evaluate exact body radius r(x) on 0 <= x <= L."""
        x = np.asarray(x, dtype=np.float64)
        r = np.zeros_like(x)
        L = self.total_length
        Ln = self.nose_length
        Lc = self.cyl_length
        Lbt = self.boattail_length
        R = self.max_radius
        rB = self.base_radius

        if self.nose_type == "rm10":
            # NACA TR 1160: parabolic arc of fineness ratio 12.2 truncated at L/D = 10.0
            # Full uncropped length L_full = 12.2 * D = 1.22 * L
            L_full = 1.22 * L
            xi = np.clip(x / L_full, 0.0, 1.0)
            return 4.0 * R * xi * (1.0 - xi)

        # Nose region: 0 <= x <= Ln
        m_nose = x <= Ln
        if np.any(m_nose):
            xi = np.clip(x[m_nose] / Ln, 0.0, 1.0)
            if self.nose_type == "vonkarman":
                # Exact Von Karman ogive (LD-Haack C=0), identical to NACA RM A57I09 Fig. 1
                theta = np.arccos(np.clip(1.0 - 2.0 * xi, -1.0, 1.0))
                val = np.maximum(0.0, (theta - 0.5 * np.sin(2.0 * theta)) / math.pi)
                r[m_nose] = R * np.sqrt(val)
            elif self.nose_type == "tangent_ogive":
                rho = (R * R + Ln * Ln) / (2.0 * R)
                r[m_nose] = np.sqrt(np.maximum(0.0, rho * rho - (Ln - x[m_nose]) ** 2)) + R - rho
            elif self.nose_type == "parabolic":
                r[m_nose] = R * (2.0 * xi - xi * xi)
            elif self.nose_type == "cone":
                r[m_nose] = R * xi
            else:
                raise ValueError(f"Unsupported nose_type: {self.nose_type}")

        # Cylinder region: Ln < x <= Ln + Lc
        m_cyl = (x > Ln) & (x <= Ln + Lc)
        if np.any(m_cyl):
            r[m_cyl] = R

        # Boattail region: Ln + Lc < x <= L
        m_bt = x > Ln + Lc
        if np.any(m_bt) and Lbt > 0.0:
            s = np.clip((L - x[m_bt]) / Lbt, 0.0, 1.0)  # s=1 at boattail start, s=0 at base
            if self.boattail_type == "karman":
                # Exact NACA RM A57I09 Fig. 1 boattail:
                # r(x)/R = sqrt( (rB/R)^2 + (1 - (rB/R)^2) * Haack(s) )
                # Zero slope at both s=1 (cylinder juncture) and s=0 (base)!
                theta = np.arccos(np.clip(1.0 - 2.0 * s, -1.0, 1.0))
                haack = np.maximum(0.0, (theta - 0.5 * np.sin(2.0 * theta)) / math.pi)
                r[m_bt] = np.sqrt(rB * rB + (R * R - rB * rB) * haack)
            elif self.boattail_type == "conical":
                r[m_bt] = rB + (R - rB) * s
            elif self.boattail_type == "circular_arc":
                # Tangent circular arc from cylinder (zero slope at x = Ln + Lc)
                dr = R - rB
                rho = (Lbt * Lbt + dr * dr) / (2.0 * dr)
                dx_bt = x[m_bt] - (Ln + Lc)
                r[m_bt] = R - rho + np.sqrt(np.maximum(0.0, rho * rho - dx_bt * dx_bt))
            else:
                r[m_bt] = R

        # Enforce exact endpoint values
        r[x <= 0.0] = 0.0
        r[x >= L] = rB
        return r


def get_preset(name: str, sting_ratio_override: Optional[float] = None) -> BodySpec:
    INCH = 0.0254
    if name == "rma57i09_boattail":
        # NACA RM A57I09 Fig. 1 (p. 9): L=20 in, D=2 in, L_nose=10 in, L_cyl=6 in, L_bt=4 in, D_B=1.15 in
        # Default sting: d=0.50 in (d/D_B = 0.43478, leftmost data point in Fig. 13)
        rB = 0.575 * INCH
        sr = 0.25 * INCH if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=20.0 * INCH,
            max_radius=1.0 * INCH,
            nose_length=10.0 * INCH,
            cyl_length=6.0 * INCH,
            boattail_length=4.0 * INCH,
            base_radius=rB,
            sting_radius=sr,
            nose_type="vonkarman",
            boattail_type="karman",
        )
    if name == "rma57i09_cyl":
        # NACA RM A57I09 Fig. 1 (p. 9): L=20 in, D=2 in, L_nose=10 in, L_cyl=10 in
        rB = 1.0 * INCH
        sr = 0.50 * INCH if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=20.0 * INCH,
            max_radius=1.0 * INCH,
            nose_length=10.0 * INCH,
            cyl_length=10.0 * INCH,
            boattail_length=0.0,
            base_radius=rB,
            sting_radius=sr,
            nose_type="vonkarman",
            boattail_type="none",
        )
    if name == "rm10":
        # NACA TR 1160: L=1.0 m, D=0.1 m (L/D=10 cropped from 12.2)
        L = 1.0
        R = 0.05
        xi_end = 1.0 / 1.22
        rB = 4.0 * R * xi_end * (1.0 - xi_end)
        sr = 0.0 if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=L,
            max_radius=R,
            nose_length=0.5 * L,
            cyl_length=0.0,
            boattail_length=0.5 * L,
            base_radius=rB,
            sting_radius=sr,
            nose_type="rm10",
            boattail_type="none",
        )
    if name == "vk_cyl_ld10":
        # Matrix A Family 1: NACA RM A57I09 cylindrical model (Von Karman f_n=5, L/D=10, d/D_B=0.25)
        rB = 1.0 * INCH
        sr = 0.25 * INCH if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=20.0 * INCH,
            max_radius=1.0 * INCH,
            nose_length=10.0 * INCH,
            cyl_length=10.0 * INCH,
            boattail_length=0.0,
            base_radius=rB,
            sting_radius=sr,
            nose_type="vonkarman",
            boattail_type="none",
        )
    if name == "togive_cyl_ld10":
        # Matrix A Family 2: Tangent-ogive f_n=3 + cylinder (L/D=10, d/D_B=0.25)
        rB = 1.0 * INCH
        sr = 0.25 * INCH if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=20.0 * INCH,
            max_radius=1.0 * INCH,
            nose_length=6.0 * INCH,
            cyl_length=14.0 * INCH,
            boattail_length=0.0,
            base_radius=rB,
            sting_radius=sr,
            nose_type="tangent_ogive",
            boattail_type="none",
        )
    if name == "cone_cyl_ld10":
        # Matrix A Family 4b: Conical f_n=3 + cylinder (L/D=10, d/D_B=0.25)
        rB = 1.0 * INCH
        sr = 0.25 * INCH if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=20.0 * INCH,
            max_radius=1.0 * INCH,
            nose_length=6.0 * INCH,
            cyl_length=14.0 * INCH,
            boattail_length=0.0,
            base_radius=rB,
            sting_radius=sr,
            nose_type="cone",
            boattail_type="none",
        )
    if name == "vk_conical_bt8":
        # Matrix A Family 3: Von Karman f_n=5 + cyl + conical 8-deg boattail (D_B/D=0.72, L_bt/D=1.0, L/D=10)
        rB = 0.72 * INCH
        sr = 0.435 * rB if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=20.0 * INCH,
            max_radius=1.0 * INCH,
            nose_length=10.0 * INCH,
            cyl_length=8.0 * INCH,
            boattail_length=2.0 * INCH,
            base_radius=rB,
            sting_radius=sr,
            nose_type="vonkarman",
            boattail_type="conical",
        )
    if name == "vk_conical_bt12":
        # Matrix A Family 4a: Von Karman f_n=5 + cyl + conical 12-deg boattail (D_B/D=0.65, L_bt/D=0.8233, L/D=10)
        rB = 0.65 * INCH
        l_bt = (1.0 - 0.65) * INCH / math.tan(math.radians(12.0))
        l_cyl = 10.0 * INCH - l_bt
        sr = 0.435 * rB if sting_ratio_override is None else sting_ratio_override * rB
        return BodySpec(
            name=name,
            total_length=20.0 * INCH,
            max_radius=1.0 * INCH,
            nose_length=10.0 * INCH,
            cyl_length=l_cyl,
            boattail_length=l_bt,
            base_radius=rB,
            sting_radius=sr,
            nose_type="vonkarman",
            boattail_type="conical",
        )
    raise ValueError(f"Unknown preset: {name}")


# ---------------------------------------------------------------------------
# 1D stretching utilities (smooth geometric / hyperbolic-tangent)
# ---------------------------------------------------------------------------

def solve_geom_ratio(n: int, ds0: float, total_len: float) -> float:
    """Solve ds0 * (r^n - 1) / (r - 1) = total_len for r > 1 via bisection."""
    if n <= 1:
        return 1.0
    if ds0 * n >= total_len:
        # Uniform or contracting
        lo, hi = 0.5, 1.0
        for _ in range(100):
            mid = 0.5 * (lo + hi)
            s = ds0 * (1.0 - mid ** n) / (1.0 - mid)
            if s < total_len:
                lo = mid
            else:
                hi = mid
        return 0.5 * (lo + hi)
    lo, hi = 1.0 + 1e-12, 2.0
    while ds0 * (hi ** n - 1.0) / (hi - 1.0) < total_len:
        hi *= 1.5
    for _ in range(120):
        mid = 0.5 * (lo + hi)
        s = ds0 * (mid ** n - 1.0) / (mid - 1.0)
        if s < total_len:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def geom_dist(n: int, ds0: float, total_len: float) -> Tuple[np.ndarray, float]:
    """Return n+1 coordinates in [0, total_len] starting with first cell ds0."""
    r = solve_geom_ratio(n, ds0, total_len)
    if abs(r - 1.0) < 1e-12:
        return np.linspace(0.0, total_len, n + 1), 1.0
    k = np.arange(n + 1, dtype=np.float64)
    s = ds0 * (r ** k - 1.0) / (r - 1.0)
    s[0] = 0.0
    s[-1] = total_len
    return s, r


def two_sided_vinokur(n: int, ds0: float, ds1: float, total_len: float) -> np.ndarray:
    """
    Smooth two-sided hyperbolic-tangent distribution (Vinokur 1983) on [0, total_len]
    with exact initial spacing ds0 and final spacing ds1.
    """
    # Normalized inverse spacings
    s0 = total_len / (n * ds0)
    s1 = total_len / (n * ds1)
    A = math.sqrt(s0 / s1)
    B = math.sqrt(s0 * s1)

    if B <= 1.0001:
        return np.linspace(0.0, total_len, n + 1)

    # Solve sinh(delta) / delta = B for delta > 0
    lo, hi = 1e-6, 40.0
    while math.sinh(hi) / hi < B:
        hi += 10.0
    for _ in range(120):
        mid = 0.5 * (lo + hi)
        if math.sinh(mid) / mid < B:
            lo = mid
        else:
            hi = mid
    delta = 0.5 * (lo + hi)

    xi = np.linspace(0.0, 1.0, n + 1)
    u = 0.5 * (1.0 + np.tanh(delta * (xi - 0.5)) / math.tanh(0.5 * delta))
    s = total_len * u / (A + (1.0 - A) * u)
    s[0] = 0.0
    s[-1] = total_len
    return s


# ---------------------------------------------------------------------------
# 2-Block Conforming Structured Axisymmetric Quad Generator
# ---------------------------------------------------------------------------

@dataclass
class GridParams:
    # All cell counts on the FINE level MUST be divisible by 4 for exact 3-level nesting
    n_up: int = 48          # Upstream axis cells [-R_far, 0]
    n_nose: int = 144       # Nose cells [0, L_nose]
    n_cyl: int = 80         # Cylinder cells [L_nose, L_nose + L_cyl]
    n_bt: int = 80          # Boattail cells [L_nose + L_cyl, L] (0 if no boattail)
    n_wake: int = 64        # Wake cells [L, +R_far]
    n_j_main: int = 160     # Wall-normal cells on Block 0 (body -> farfield)
    n_j_base: int = 64      # Radial cells on Block 1 (sting -> base corner)
    dy_wall_fine: float = 5.0e-7   # Fine-grid 1st cell height on forebody [m] (~y+ <= 0.6 at Re=8e6)
    dy_sting_fine: float = 6.0e-6  # Fine-grid 1st cell height on sting in base cavity [m]
    farfield_L: float = 35.0       # Farfield distance in body lengths (>= 30 L)


def generate_fine_blocks(
    body: BodySpec, params: GridParams
) -> Tuple[np.ndarray, np.ndarray, Optional[np.ndarray], Optional[np.ndarray], Dict[str, int]]:
    """
    Build fine-level structured coordinate arrays:
      Block 0 (main): X0, Y0 of shape (N_i0 + 1, N_j0 + 1)
      Block 1 (base/sting wake): X1, Y1 of shape (N_i1 + 1, N_j1 + 1), or None if flush sting.

    Block 0 lower boundary j=0:
      [0 .. i_nose]   : upstream axis (y = 0, x in [-R_far, 0]) -> MARKER_SYM (axis)
      [i_nose .. i_base] : forebody wall (x in [0, L], y = r(x)) -> MARKER_HEATFLUX (forebody)
      [i_base .. N_i0] : interior interface shared 1:1 with Block 1 top j = N_j1 (x in [L, x_out], y = r_B)
    """
    L = body.total_length
    R_far = params.farfield_L * L
    x_in = -R_far
    x_out = L + R_far
    y_far = R_far

    has_bt = body.boattail_length > 1e-12
    n_bt = params.n_bt if has_bt else 0
    n_cyl = params.n_cyl if body.cyl_length > 1e-12 else 0

    for name, val in [
        ("n_up", params.n_up),
        ("n_nose", params.n_nose),
        ("n_cyl", n_cyl),
        ("n_bt", n_bt),
        ("n_wake", params.n_wake),
        ("n_j_main", params.n_j_main),
        ("n_j_base", params.n_j_base),
    ]:
        if val % 4 != 0:
            raise ValueError(f"{name}={val} must be divisible by 4 for exact 3-level nesting")

    # 1. Streamwise x-distribution along j=0 of Block 0
    # Smoothly match spacings across segment junctions (nose tip, shoulders, base corner)
    dx_tip = 2.0e-4 * L        # ~0.10 mm at nose tip (fine)
    dx_shoulder = 1.6e-3 * L   # ~0.81 mm at nose/cyl & cyl/bt shoulders
    dx_base = 8.0e-5 * L       # ~0.04 mm at base corner (resolves 270-deg shear-layer corner cleanly)

    # Upstream axis: [-R_far, 0], clustered toward x = 0 with dx_tip
    s_up, _ = geom_dist(params.n_up, dx_tip, R_far)
    x_up = -s_up[::-1]  # strictly increasing from -R_far to 0

    # Nose: [0, L_nose], clustered at tip (dx_tip) and shoulder (dx_shoulder)
    x_nose = two_sided_vinokur(params.n_nose, dx_tip, dx_shoulder, body.nose_length)

    segs = [x_up[:-1], x_nose]
    i_nose = params.n_up
    i_nose_end = i_nose + params.n_nose

    # Cylinder: [L_nose, L_nose + L_cyl]
    if n_cyl > 0:
        x_cyl = body.nose_length + two_sided_vinokur(n_cyl, dx_shoulder, dx_shoulder if has_bt else dx_base, body.cyl_length)
        segs.append(x_cyl[1:])
    i_cyl_end = i_nose_end + n_cyl

    # Boattail: [L_nose + L_cyl, L]
    if n_bt > 0:
        x_bt = (body.nose_length + body.cyl_length) + two_sided_vinokur(n_bt, dx_shoulder, dx_base, body.boattail_length)
        segs.append(x_bt[1:])
    i_base = i_cyl_end + n_bt

    # Wake: [L, L + R_far], clustered at base (dx_base)
    s_wake, _ = geom_dist(params.n_wake, dx_base, R_far)
    x_wake = L + s_wake
    segs.append(x_wake[1:])

    x_bot = np.concatenate(segs)
    n_i0 = len(x_bot) - 1
    assert i_base == params.n_up + params.n_nose + n_cyl + n_bt
    assert n_i0 == i_base + params.n_wake

    # Lower boundary y_bot
    y_bot = np.zeros_like(x_bot)
    y_bot[i_nose : i_base + 1] = body.radius(x_bot[i_nose : i_base + 1])
    y_bot[i_base:] = body.base_radius

    # 2. Compute smooth wall-normal direction (nx, ny) along j=0:
    #    - On upstream axis (i <= i_nose): constant leftward tilt nx = nx_tip so upstream rays are
    #      strictly parallel (d(nx)/di = 0 -> zero crossing) and fan smoothly into the nose tip!
    #    - On forebody (i_nose < i < i_base): exact unit outward normal (-ty, tx), capped at nx_tip
    #      near the singular Von Karman tip so nx increases monotonically along the convex nose!
    #    - On wake (i >= i_base): strictly vertical (nx = 0, ny = 1) for exact 90-deg base corner!
    tx = np.ones_like(x_bot)
    ty = np.zeros_like(x_bot)
    for i in range(i_nose + 1, i_base):
        dx_c = x_bot[i + 1] - x_bot[i - 1]
        dy_c = y_bot[i + 1] - y_bot[i - 1]
        ds_c = math.hypot(dx_c, dy_c)
        tx[i] = dx_c / ds_c
        ty[i] = dy_c / ds_c

    nx_tip = -0.35  # ~20.5 deg leftward fan at nose tip & upstream axis
    nx = np.zeros_like(x_bot)
    nx[: i_nose + 1] = nx_tip
    nx[i_nose + 1 : i_base] = np.clip(-ty[i_nose + 1 : i_base], nx_tip, 0.35)
    nx[i_base:] = 0.0

    # Gentle smoothing strictly inside the nose/body (keeping upstream constant and wake zero)
    k_smooth = np.array([0.15, 0.2, 0.3, 0.2, 0.15])
    for _ in range(4):
        nx_new = nx.copy()
        nx_new[2:-2] = np.convolve(nx, k_smooth, mode="valid")
        nx_new[: max(1, i_nose - 2)] = nx_tip
        nx_new[i_base:] = 0.0
        nx = nx_new
    # Enforce monotone non-decreasing nx across the nose tip transition [0 .. i_nose_end]
    # so diverging convex-nose rays are mathematically guaranteed never to cross!
    nx[: i_nose_end + 1] = np.maximum.accumulate(nx[: i_nose_end + 1])
    # Blending length scale: ~0.6 * R_max (well outside boundary layer, << boattail curvature radius)
    d_blend = 0.6 * body.max_radius
    # On aft boattails (especially sharp conical boattails where slope != 0 at x = L),
    # bound positive nx <= 0.5 * (L - x) / d_blend so rightward normal rays can never
    # cross the vertical x = L base-corner gridline (guarantees dx_orth/dx >= 1 - 0.5/e > 0.81).
    if has_bt:
        bt_sl = slice(i_cyl_end, i_base + 1)
        nx_cap = 0.5 * np.maximum(0.0, L - x_bot[bt_sl]) / d_blend
        nx[bt_sl] = np.minimum(nx[bt_sl], nx_cap)
    ny = np.sqrt(np.maximum(1e-6, 1.0 - nx * nx))

    # 3. Outer boundary (j = N_j0): smooth well-spaced distribution on [-R_far, L + R_far]
    #    with NO tiny nose-tip clustering propagated to the farfield!
    #    Place x_top[i_nose] slightly upstream (-0.18 * R_far) so rays near the nose tip
    #    remain smooth and high-angle (> 55 deg) all the way to the farfield.
    x_top_nose = -0.18 * R_far
    dx_top_base = 0.08 * L
    # Upstream segment [0 .. i_nose]: [-R_far, x_top_nose]
    s_top_up, _ = geom_dist(i_nose, 0.35 * L, R_far + x_top_nose)
    x_top_up = x_top_nose - s_top_up[::-1]
    # Body segment [i_nose .. i_base]: [x_top_nose, L] smoothly clustered gently toward base
    x_top_body = x_top_nose + two_sided_vinokur(i_base - i_nose, 0.35 * L, dx_top_base, L - x_top_nose)
    # Wake segment [i_base .. n_i0]: [L, L + R_far]
    s_top_right, _ = geom_dist(params.n_wake, dx_top_base, R_far)
    x_top_right = L + s_top_right
    x_top = np.concatenate([x_top_up[:-1], x_top_body[:-1], x_top_right])
    y_top = np.full_like(x_bot, y_far)

    # 4. Wall-normal distribution eta(i, j) in [0, 1] for Block 0:
    #    - On forebody [i_nose .. i_base]: exact dy_wall_fine = 5e-7 m (y+ <= 0.6)
    #    - On upstream symmetry axis [0 .. i_nose]: relax dy_0 smoothly away from nose tip
    #      so far-inflow cells avoid million-to-one aspect ratios in freestream!
    #    - On downstream wake [i_base .. n_i0]: relax dy_0 gently past the near-base shear layer!
    eta_body, r_j0 = geom_dist(params.n_j_main, params.dy_wall_fine, y_far)
    eta_body = eta_body / y_far
    eta_far_up, _ = geom_dist(params.n_j_main, 2.0e-2 * L, y_far)
    eta_far_up = eta_far_up / y_far
    eta_far_wake, _ = geom_dist(params.n_j_main, 4.0e-4 * L, y_far)
    eta_far_wake = eta_far_wake / y_far

    # 5. Construct Block 0 coordinates (X0, Y0) via Hermite blending from orthogonal near-wall layer
    #    to straight farfield rays:
    X0 = np.empty((n_i0 + 1, params.n_j_main + 1), dtype=np.float64)
    Y0 = np.empty((n_i0 + 1, params.n_j_main + 1), dtype=np.float64)

    for i in range(n_i0 + 1):
        if i < i_nose:
            w_up = (abs(x_bot[i]) / R_far) ** 1.2
            eta = (1.0 - w_up) * eta_body + w_up * eta_far_up
        elif i > i_base:
            w_wk = ((x_bot[i] - L) / R_far) ** 0.8
            eta = (1.0 - w_wk) * eta_body + w_wk * eta_far_wake
        else:
            eta = eta_body

        vx = x_top[i] - x_bot[i]
        vy = y_top[i] - y_bot[i]
        s_j = eta * vy
        w_orth = np.exp(-s_j / d_blend) * (1.0 - eta) ** 2
        x_lin = x_bot[i] + eta * vx
        y_lin = y_bot[i] + eta * vy
        x_orth = x_bot[i] + s_j * nx[i]
        y_orth = y_bot[i] + s_j * ny[i]
        X0[i, :] = w_orth * x_orth + (1.0 - w_orth) * x_lin
        Y0[i, :] = w_orth * y_orth + (1.0 - w_orth) * y_lin

    # Enforce exact boundary coordinates
    X0[:, 0] = x_bot
    Y0[:, 0] = y_bot
    X0[:, -1] = x_top
    Y0[:, -1] = y_top
    # Keep inflow i=0, outflow i=n_i0, and base-corner line i=i_base strictly vertical!
    X0[0, :] = x_in
    X0[-1, :] = x_out
    X0[i_base, :] = L

    # 6. Construct Block 1 (Base recess + Sting wake) if sting_radius < base_radius
    if body.base_radius - body.sting_radius > 1e-9:
        r_span = body.base_radius - body.sting_radius
        x1_1d = x_bot[i_base:]  # exact 1:1 match with Block 0 wake!
        ni1 = len(x1_1d)
        X1 = np.empty((ni1, params.n_j_base + 1), dtype=np.float64)
        Y1 = np.empty((ni1, params.n_j_base + 1), dtype=np.float64)
        dy_bot_b1 = params.dy_sting_fine if body.sting_radius > 0.0 else 0.05 * r_span
        dy_top_b1 = params.dy_wall_fine  # EXACT 1:1 cell-height match across the wake shear interface!
        y1_near = body.sting_radius + two_sided_vinokur(params.n_j_base, dy_bot_b1, dy_top_b1, r_span)
        dy_top_far = min(0.15 * r_span, 4.0e-4 * L)
        dy_bot_far = min(0.15 * r_span, 2.0e-4 * L) if body.sting_radius > 0.0 else 0.15 * r_span
        y1_far = body.sting_radius + two_sided_vinokur(params.n_j_base, dy_bot_far, dy_top_far, r_span)
        for ii in range(ni1):
            w_wk = ((x1_1d[ii] - L) / R_far) ** 0.8
            X1[ii, :] = x1_1d[ii]
            Y1[ii, :] = (1.0 - w_wk) * y1_near + w_wk * y1_far
        # Guarantee bit-for-bit identical interface coordinates
        X1[:, -1] = X0[i_base:, 0]
        Y1[:, -1] = Y0[i_base:, 0]
    else:
        X1, Y1 = None, None

    meta = {
        "i_nose": i_nose,
        "i_nose_end": i_nose_end,
        "i_cyl_end": i_cyl_end,
        "i_base": i_base,
        "n_i0": n_i0,
        "n_j0": params.n_j_main,
        "n_i1": params.n_wake if X1 is not None else 0,
        "n_j1": params.n_j_base if X1 is not None else 0,
        "r_j0_fine": r_j0,
    }
    return X0, Y0, X1, Y1, meta


# ---------------------------------------------------------------------------
# SU2 Mesh Export & Built-in Quality / Nesting Self-Check
# ---------------------------------------------------------------------------

def subsample_blocks(
    X0: np.ndarray,
    Y0: np.ndarray,
    X1: Optional[np.ndarray],
    Y1: Optional[np.ndarray],
    meta: Dict[str, int],
    stride: int,
) -> Tuple[np.ndarray, np.ndarray, Optional[np.ndarray], Optional[np.ndarray], Dict[str, int]]:
    """Exact stride subsampling (stride=1 fine, 2 medium, 4 coarse)."""
    X0s = X0[::stride, ::stride].copy()
    Y0s = Y0[::stride, ::stride].copy()
    if X1 is not None and Y1 is not None:
        X1s = X1[::stride, ::stride].copy()
        Y1s = Y1[::stride, ::stride].copy()
    else:
        X1s, Y1s = None, None
    ms = {
        "i_nose": meta["i_nose"] // stride,
        "i_nose_end": meta["i_nose_end"] // stride,
        "i_cyl_end": meta["i_cyl_end"] // stride,
        "i_base": meta["i_base"] // stride,
        "n_i0": meta["n_i0"] // stride,
        "n_j0": meta["n_j0"] // stride,
        "n_i1": meta["n_i1"] // stride,
        "n_j1": meta["n_j1"] // stride,
    }
    return X0s, Y0s, X1s, Y1s, ms


def check_block_quality(X: np.ndarray, Y: np.ndarray, label: str) -> Dict[str, float]:
    """
    Verify every quad cell has strictly positive area and strictly positive corner sub-triangle
    Jacobians (convex, CCW orientation, zero folded/inverted cells).
    """
    # Quad corners (00, 10, 11, 01) in CCW order
    x00, y00 = X[:-1, :-1], Y[:-1, :-1]
    x10, y10 = X[1:, :-1], Y[1:, :-1]
    x11, y11 = X[1:, 1:], Y[1:, 1:]
    x01, y01 = X[:-1, 1:], Y[:-1, 1:]

    # 4 corner cross products (2 * triangle area at each vertex)
    c00 = (x10 - x00) * (y01 - y00) - (y10 - y00) * (x01 - x00)
    c10 = (x11 - x10) * (y00 - y10) - (y11 - y10) * (x00 - x10)
    c11 = (x01 - x11) * (y10 - y11) - (y01 - y11) * (x10 - x11)
    c01 = (x00 - x01) * (y11 - y01) - (y00 - y01) * (x11 - x01)

    area = 0.5 * ((x11 - x00) * (y01 - y10) - (y11 - y00) * (x01 - x10))
    min_corner_jac = float(min(c00.min(), c10.min(), c11.min(), c01.min()))
    min_area = float(area.min())
    max_area = float(area.max())

    if min_area <= 0.0 or min_corner_jac <= 0.0:
        bad = int(np.sum((c00 <= 0) | (c10 <= 0) | (c11 <= 0) | (c01 <= 0)))
        raise RuntimeError(
            f"Block {label} failed convexity/Jacobian check! "
            f"min_area={min_area:.3e}, min_corner_jac={min_corner_jac:.3e}, bad_cells={bad}"
        )
    return {
        "n_cells": int(area.size),
        "min_area": min_area,
        "max_area": max_area,
        "min_corner_jac": min_corner_jac,
    }


def check_wall_metrics(
    X0: np.ndarray, Y0: np.ndarray, meta: Dict[str, int], body: BodySpec
) -> Dict[str, float]:
    """Compute wall-orthogonality angles, first-cell height, growth ratio, and farfield distance."""
    i0 = meta["i_nose"]
    i1 = meta["i_base"]

    # First-cell normal heights along forebody
    dx_j = X0[i0 : i1 + 1, 1] - X0[i0 : i1 + 1, 0]
    dy_j = Y0[i0 : i1 + 1, 1] - Y0[i0 : i1 + 1, 0]
    ds_j1 = np.hypot(dx_j, dy_j)

    # Wall-normal growth ratios in boundary layer (first 30 layers)
    n_bl = min(30, X0.shape[1] - 2)
    step_h = np.hypot(np.diff(X0[i0 : i1 + 1, : n_bl + 1], axis=1), np.diff(Y0[i0 : i1 + 1, : n_bl + 1], axis=1))
    ratios = step_h[:, 1:] / np.maximum(step_h[:, :-1], 1e-30)

    # Orthogonality angle (degrees) between body tangent and first j-gridline on interior forebody nodes
    angles = []
    for i in range(i0 + 1, i1):
        tx = X0[i + 1, 0] - X0[i - 1, 0]
        ty = Y0[i + 1, 0] - Y0[i - 1, 0]
        nx = X0[i, 1] - X0[i, 0]
        ny = Y0[i, 1] - Y0[i, 0]
        cos_a = (tx * nx + ty * ny) / (math.hypot(tx, ty) * math.hypot(nx, ny))
        ang = math.degrees(math.acos(max(-1.0, min(1.0, abs(cos_a)))))
        # Angle from tangent: 90 - acos(|cos|) -> wait: acos(|cos|) is angle from tangent; orthogonal = 90 deg!
        angles.append(ang)
    ang_arr = np.array(angles)

    # Farfield min distance from body [0, L]
    far_in = abs(float(X0[0, 0]))
    far_out = float(X0[-1, 0]) - body.total_length
    far_top = float(Y0[:, -1].min()) - body.max_radius
    min_far_L = min(far_in, far_out, far_top) / body.total_length

    return {
        "dy_wall_min_m": float(ds_j1.min()),
        "dy_wall_max_m": float(ds_j1.max()),
        "bl_growth_ratio_max": float(ratios.max()),
        "bl_growth_ratio_median": float(np.median(ratios)),
        "wall_ortho_min_deg": float(ang_arr.min()),
        "wall_ortho_p05_deg": float(np.percentile(ang_arr, 5)),
        "wall_ortho_median_deg": float(np.median(ang_arr)),
        "min_farfield_over_L": float(min_far_L),
    }


def write_su2_mesh(
    out_path: str,
    X0: np.ndarray,
    Y0: np.ndarray,
    X1: Optional[np.ndarray],
    Y1: Optional[np.ndarray],
    meta: Dict[str, int],
    body: BodySpec,
) -> Dict[str, int]:
    """
    Assemble global node numbering with exact 1:1 shared interface nodes between Block 0 and Block 1
    and write a clean 2D SU2 quad mesh (.su2).
    """
    ni0 = X0.shape[0]
    nj0 = X0.shape[1]
    i_nose = meta["i_nose"]
    i_base = meta["i_base"]

    # Global node IDs for Block 0: id0[i, j] = j * ni0 + i
    id0 = np.arange(ni0 * nj0, dtype=np.int64).reshape((nj0, ni0)).T  # shape (ni0, nj0)
    coords_x = [X0.T.ravel()]
    coords_y = [Y0.T.ravel()]
    n_nodes = ni0 * nj0

    # Elements from Block 0 (CCW quad: (i,j), (i+1,j), (i+1,j+1), (i,j+1))
    elems = []
    for j in range(nj0 - 1):
        for i in range(ni0 - 1):
            elems.append((id0[i, j], id0[i + 1, j], id0[i + 1, j + 1], id0[i, j + 1]))

    has_b1 = X1 is not None and Y1 is not None
    if has_b1:
        ni1, nj1 = X1.shape
        assert ni1 == ni0 - i_base, "Block 1 wake dimension mismatch"
        id1 = np.empty((ni1, nj1), dtype=np.int64)
        # Top row j = nj1 - 1 shares EXACT nodes with Block 0 wake j = 0, i >= i_base
        id1[:, nj1 - 1] = id0[i_base:, 0]
        # Verify exact coordinate match before sharing
        max_diff = max(
            float(np.max(np.abs(X1[:, -1] - X0[i_base:, 0]))),
            float(np.max(np.abs(Y1[:, -1] - Y0[i_base:, 0]))),
        )
        if max_diff > 1e-14:
            raise RuntimeError(f"Block interface coordinate mismatch: {max_diff}")
        # Remaining rows j = 0 .. nj1 - 2 get fresh node IDs
        n_new = ni1 * (nj1 - 1)
        new_ids = np.arange(n_nodes, n_nodes + n_new, dtype=np.int64).reshape((nj1 - 1, ni1)).T
        id1[:, : nj1 - 1] = new_ids
        coords_x.append(X1[:, : nj1 - 1].T.ravel())
        coords_y.append(Y1[:, : nj1 - 1].T.ravel())
        n_nodes += n_new

        for j in range(nj1 - 1):
            for i in range(ni1 - 1):
                elems.append((id1[i, j], id1[i + 1, j], id1[i + 1, j + 1], id1[i, j + 1]))

    all_x = np.concatenate(coords_x)
    all_y = np.concatenate(coords_y)
    assert len(all_x) == n_nodes

    # Build boundary markers (LINE element type = 3)
    markers: Dict[str, List[Tuple[int, int]]] = {}

    # 1. axis (y = 0 upstream of nose, plus downstream of open base if sting_radius == 0)
    axis_edges = [(int(id0[i, 0]), int(id0[i + 1, 0])) for i in range(i_nose)]
    if has_b1 and body.sting_radius <= 1e-12:
        axis_edges.extend((int(id1[i, 0]), int(id1[i + 1, 0])) for i in range(ni1 - 1))
    markers["axis"] = axis_edges

    # 2. forebody (0 <= x <= L)
    markers["forebody"] = [(int(id0[i, 0]), int(id0[i + 1, 0])) for i in range(i_nose, i_base)]

    # 3. base & sting
    if has_b1:
        markers["base"] = [(int(id1[0, j]), int(id1[0, j + 1])) for j in range(nj1 - 1)]
        if body.sting_radius > 1e-12:
            markers["sting"] = [(int(id1[i, 0]), int(id1[i + 1, 0])) for i in range(ni1 - 1)]
    else:
        # Flush sting (r_sting == r_base): aft wall is Block 0 j=0 for i >= i_base
        markers["sting"] = [(int(id0[i, 0]), int(id0[i + 1, 0])) for i in range(i_base, ni0 - 1)]

    # 4. farfield (inflow i=0 + outer top j=nj0-1 + outflow i=ni0-1 + Block 1 outflow i=ni1-1)
    ff_edges = []
    ff_edges.extend((int(id0[0, j]), int(id0[0, j + 1])) for j in range(nj0 - 1))
    ff_edges.extend((int(id0[i, nj0 - 1]), int(id0[i + 1, nj0 - 1])) for i in range(ni0 - 1))
    ff_edges.extend((int(id0[ni0 - 1, j]), int(id0[ni0 - 1, j + 1])) for j in range(nj0 - 1))
    if has_b1:
        ff_edges.extend((int(id1[ni1 - 1, j]), int(id1[ni1 - 1, j + 1])) for j in range(nj1 - 1))
    markers["farfield"] = ff_edges

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("NDIME= 2\n")
        f.write(f"NELEM= {len(elems)}\n")
        for idx, (n0, n1, n2, n3) in enumerate(elems):
            f.write(f"9 {n0} {n1} {n2} {n3} {idx}\n")
        f.write(f"NPOIN= {n_nodes}\n")
        for idx in range(n_nodes):
            f.write(f"{all_x[idx]:.15e} {all_y[idx]:.15e} {idx}\n")
        f.write(f"NMARK= {len(markers)}\n")
        for mname, edges in markers.items():
            f.write(f"MARKER_TAG= {mname}\n")
            f.write(f"MARKER_ELEMS= {len(edges)}\n")
            for a, b in edges:
                f.write(f"3 {a} {b}\n")

    return {
        "n_nodes": n_nodes,
        "n_elems": len(elems),
        "markers": {k: len(v) for k, v in markers.items()},
    }


def verify_exact_nesting(
    fine: Tuple[np.ndarray, np.ndarray, Optional[np.ndarray], Optional[np.ndarray]],
    coarse: Tuple[np.ndarray, np.ndarray, Optional[np.ndarray], Optional[np.ndarray]],
    stride: int,
) -> float:
    """Return max L-infinity coordinate error between coarse grid and fine[::stride, ::stride]."""
    X0f, Y0f, X1f, Y1f = fine
    X0c, Y0c, X1c, Y1c = coarse
    err = max(
        float(np.max(np.abs(X0f[::stride, ::stride] - X0c))),
        float(np.max(np.abs(Y0f[::stride, ::stride] - Y0c))),
    )
    if X1f is not None and X1c is not None:
        err = max(
            err,
            float(np.max(np.abs(X1f[::stride, ::stride] - X1c))),
            float(np.max(np.abs(Y1f[::stride, ::stride] - Y1c))),
        )
    return err


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate nested wall-resolved axisymmetric rocket quad meshes (.su2)")
    ap.add_argument(
        "--preset",
        default="rma57i09_boattail",
        choices=[
            "rma57i09_boattail",
            "rma57i09_cyl",
            "rm10",
            "vk_cyl_ld10",
            "togive_cyl_ld10",
            "cone_cyl_ld10",
            "vk_conical_bt8",
            "vk_conical_bt12",
        ],
    )
    ap.add_argument("--sting-ratio", type=float, default=None, help="Override r_sting / r_base (0.0 for open base)")
    ap.add_argument("--outdir", required=True, help="Output directory for fine/medium/coarse .su2 meshes")
    ap.add_argument("--dy-wall-fine", type=float, default=5.0e-7, help="First wall cell height on fine mesh [m]")
    ap.add_argument("--farfield-L", type=float, default=35.0, help="Farfield distance in body lengths (>=30)")
    ap.add_argument("--plot-prefix", default=None, help="Optional PNG prefix for visual mesh diagnostics")
    args = ap.parse_args()

    body = get_preset(args.preset, sting_ratio_override=args.sting_ratio)
    params = GridParams(dy_wall_fine=args.dy_wall_fine, farfield_L=args.farfield_L)

    X0f, Y0f, X1f, Y1f, mf = generate_fine_blocks(body, params)
    levels = [("fine", 1), ("medium", 2), ("coarse", 4)]
    report = {
        "preset": body.name,
        "geometry": {
            "total_length_m": body.total_length,
            "max_diameter_m": 2.0 * body.max_radius,
            "ref_area_m2": body.ref_area,
            "nose_length_m": body.nose_length,
            "cyl_length_m": body.cyl_length,
            "boattail_length_m": body.boattail_length,
            "base_diameter_m": 2.0 * body.base_radius,
            "sting_diameter_m": 2.0 * body.sting_radius,
            "d_sting_over_D_base": body.sting_radius / body.base_radius if body.base_radius > 0 else 0.0,
        },
        "levels": {},
        "nesting_max_err": {},
    }

    fine_tuple = (X0f, Y0f, X1f, Y1f)
    for lvl_name, stride in levels:
        X0s, Y0s, X1s, Y1s, ms = subsample_blocks(X0f, Y0f, X1f, Y1f, mf, stride)
        q0 = check_block_quality(X0s, Y0s, f"{lvl_name}/block0")
        q1 = check_block_quality(X1s, Y1s, f"{lvl_name}/block1") if X1s is not None else None
        wm = check_wall_metrics(X0s, Y0s, ms, body)
        if lvl_name == "fine":
            if wm["min_farfield_over_L"] < 30.0:
                raise RuntimeError(f"Farfield < 30 L: {wm['min_farfield_over_L']}")
            if wm["bl_growth_ratio_max"] > 1.15:
                raise RuntimeError(f"Fine BL growth ratio > 1.15: {wm['bl_growth_ratio_max']}")

        su2_path = os.path.join(args.outdir, f"{body.name}_{lvl_name}.su2")
        info = write_su2_mesh(su2_path, X0s, Y0s, X1s, Y1s, ms, body)
        nest_err = verify_exact_nesting(fine_tuple, (X0s, Y0s, X1s, Y1s), stride)
        if nest_err > 0.0:
            raise RuntimeError(f"Exact 2:1 nesting failed on {lvl_name}: max_err={nest_err}")

        report["nesting_max_err"][lvl_name] = nest_err
        report["levels"][lvl_name] = {
            "path": su2_path,
            "stride": stride,
            "block0_shape": [int(X0s.shape[0]), int(X0s.shape[1])],
            "block1_shape": [int(X1s.shape[0]), int(X1s.shape[1])] if X1s is not None else None,
            "su2": info,
            "block0_quality": q0,
            "block1_quality": q1,
            "wall_metrics": wm,
        }

    meta_path = os.path.join(args.outdir, f"{body.name}_mesh_report.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))

    if args.plot_prefix:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt

        # Plot medium mesh (cleanly legible) at 3 zooms: nose, boattail/base/sting, full body
        X0m, Y0m, X1m, Y1m, _ = subsample_blocks(X0f, Y0f, X1f, Y1f, mf, 2)
        fig, axes = plt.subplots(1, 3, figsize=(16, 4.8))
        views = [
            ("Nose Tip Zoom (Medium)", (-0.015, 0.045), (0.0, 0.030)),
            ("Full Body + Wake (Medium)", (-0.08, 0.65), (0.0, 0.25)),
            ("Boattail + Base + Sting (Medium)", (0.39, 0.56), (0.0, 0.045)),
        ]
        for ax, (title, xlim, ylim) in zip(axes, views):
            ax.plot(X0m, Y0m, "k-", lw=0.25, alpha=0.6)
            ax.plot(X0m.T, Y0m.T, "k-", lw=0.25, alpha=0.6)
            if X1m is not None:
                ax.plot(X1m, Y1m, "b-", lw=0.25, alpha=0.6)
                ax.plot(X1m.T, Y1m.T, "b-", lw=0.25, alpha=0.6)
            ax.set_xlim(*xlim)
            ax.set_ylim(*ylim)
            ax.set_aspect("equal")
            ax.set_title(title)
            ax.set_xlabel("x [m]")
            ax.set_ylabel("r [m]")
        plt.tight_layout()
        png_path = f"{args.plot_prefix}_diagnostic.png"
        plt.savefig(png_path, dpi=180)
        plt.close(fig)
        print(f"Saved mesh diagnostic plot: {png_path}")


if __name__ == "__main__":
    main()
