/**
 * 3D flight-playback visual effects:
 * - Animated multi-gore scalloped parachute canopy with staged ejection,
 *   line-stretch, blossom inflation, aerodynamic breathing, damped sway,
 *   and smooth drogue → main handoff.
 * - Thrust-driven motor exhaust plume anchored at the aft nozzle exit.
 *
 * Every cue is strictly driven by the run's recorded events and telemetry
 * (`CanopyAnimationState` and `PlumeState`) and disposes all GPU geometries cleanly.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { PALETTE } from '../kit/theme';
import type { ThemeMode } from '../../state/session';
import type { PlumeState } from '../stages/flightPlayback';
import { CANOPY_LINES, canopyGeometry, type CanopyAnimationState, type CanopyGeometry } from './canopy';

const GORES = CANOPY_LINES; // 12 gores — one shroud line at every gore seam
const SUBS_PER_GORE = 4;
const RINGS = 14;
const APEX_VENT_PHI = 0.22; // real open spill-hole vent at canopy apex

interface GorePalette {
  primary: string;
  secondary: string;
  skirtTrim: string;
  ventTrim: string;
}

function gorePalette(role: 'drogue' | 'main', theme: ThemeMode): GorePalette {
  const light = theme === 'light';
  if (role === 'main') {
    return {
      primary: light ? '#EA580C' : '#F97316',   // high-vis safety coral-orange
      secondary: light ? '#F8FAFC' : '#E2E8F0', // crisp ripstop off-white
      skirtTrim: light ? '#C2410C' : '#C2410C',
      ventTrim: light ? '#9A3412' : '#7C2D12',
    };
  }
  return {
    primary: light ? '#D97706' : '#F59E0B',     // high-vis amber-gold drogue
    secondary: light ? '#64748B' : '#334155',   // technical slate
    skirtTrim: light ? '#B45309' : '#92400E',
    ventTrim: light ? '#78350F' : '#78350F',
  };
}

/**
 * Unit-radius scalloped multi-gore parachute dome with razor-sharp alternating
 * ripstop gore colors (per-gore vertex strips so panel seams never bleed),
 * subtle aerodynamic gore billowing, and an open apex spill-hole vent.
 */
function buildScallopedCanopyGeometry(role: 'drogue' | 'main', theme: ThemeMode): THREE.BufferGeometry {
  const pal = gorePalette(role, theme);
  const cPrimary = new THREE.Color(pal.primary);
  const cSecondary = new THREE.Color(pal.secondary);
  const cSkirt = new THREE.Color(pal.skirtTrim);
  const cVent = new THREE.Color(pal.ventTrim);

  const vertsPerGore = (SUBS_PER_GORE + 1) * (RINGS + 1);
  const positions = new Float32Array(GORES * vertsPerGore * 3);
  const colors = new Float32Array(GORES * vertsPerGore * 3);
  const indices: number[] = [];

  const goreAngle = (Math.PI * 2) / GORES;
  let vCursor = 0;

  for (let g = 0; g < GORES; g++) {
    const baseVertex = vCursor;
    const baseColor = g % 2 === 0 ? cPrimary : cSecondary;
    const aStart = g * goreAngle;

    for (let r = 0; r <= RINGS; r++) {
      const vFrac = r / RINGS; // 0 = apex vent, 1 = lower skirt rim
      const phi = APEX_VENT_PHI + vFrac * (Math.PI / 2 - APEX_VENT_PHI);
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      // Subtle color accent along the reinforced vent collar and bottom skirt hem.
      const ringColor = r === 0
        ? baseColor.clone().lerp(cVent, 0.35)
        : r === RINGS
          ? baseColor.clone().lerp(cSkirt, 0.28)
          : baseColor;

      for (let s = 0; s <= SUBS_PER_GORE; s++) {
        const goreFrac = s / SUBS_PER_GORE; // 0..1 across gore width
        const theta = aStart + goreFrac * goreAngle;
        const pillow = Math.sin(goreFrac * Math.PI);
        // Gore billowing between shroud seams + gentle scalloped arch at the skirt hem.
        const radialScale = 1 + 0.055 * pillow * sinPhi;
        const rad = sinPhi * radialScale;
        const scallopY = 0.048 * pillow * Math.pow(sinPhi, 3);
        const y = cosPhi + scallopY;

        const idx3 = vCursor * 3;
        positions[idx3] = Math.cos(theta) * rad;
        positions[idx3 + 1] = y;
        positions[idx3 + 2] = Math.sin(theta) * rad;

        colors[idx3] = ringColor.r;
        colors[idx3 + 1] = ringColor.g;
        colors[idx3 + 2] = ringColor.b;
        vCursor++;
      }
    }

    const rowStride = SUBS_PER_GORE + 1;
    for (let r = 0; r < RINGS; r++) {
      for (let s = 0; s < SUBS_PER_GORE; s++) {
        const a = baseVertex + r * rowStride + s;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function ShroudRig({
  swivelY,
  rimY,
  radius,
  color,
  opacity = 1,
}: {
  swivelY: number;
  rimY: number;
  radius: number;
  color: string;
  opacity?: number;
}) {
  const geomRef = useRef<THREE.BufferGeometry>(null);
  const buffer = useMemo(() => new Float32Array(CANOPY_LINES * 6), []);

  useLayoutEffect(() => {
    for (let i = 0; i < CANOPY_LINES; i++) {
      const a = (i / CANOPY_LINES) * Math.PI * 2;
      const offset = i * 6;
      buffer[offset] = 0;
      buffer[offset + 1] = swivelY;
      buffer[offset + 2] = 0;
      buffer[offset + 3] = Math.cos(a) * radius;
      buffer[offset + 4] = rimY;
      buffer[offset + 5] = Math.sin(a) * radius;
    }
    const attr = geomRef.current?.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (attr) {
      attr.needsUpdate = true;
      geomRef.current?.computeBoundingSphere();
    }
  }, [buffer, swivelY, rimY, radius]);

  return (
    <lineSegments>
      <bufferGeometry ref={geomRef}>
        <bufferAttribute attach="attributes-position" args={[buffer, 3]} />
      </bufferGeometry>
      <lineBasicMaterial color={color} transparent={opacity < 1} opacity={opacity} />
    </lineSegments>
  );
}

export function CanopyModel({
  geometry,
  state,
  envelopeRadiusM,
  theme,
}: {
  geometry: CanopyGeometry;
  state: CanopyAnimationState;
  envelopeRadiusM: number;
  theme: ThemeMode;
}) {
  const hex = PALETTE[theme];
  const meshGeom = useMemo(() => buildScallopedCanopyGeometry(state.role, theme), [state.role, theme]);
  useEffect(() => () => meshGeom.dispose(), [meshGeom]);

  const prevDrogueGeom = useMemo(
    () => (state.previousDrogue ? buildScallopedCanopyGeometry('drogue', theme) : null),
    [state.previousDrogue !== null, theme], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => () => prevDrogueGeom?.dispose(), [prevDrogueGeom]);

  // Unit geometries reused across animation frames via mesh scale (avoids per-frame GPU buffer churn).
  const unitGeoms = useMemo(() => ({
    puffTorus: new THREE.TorusGeometry(1, 0.075, 10, 32),
    riserCyl: new THREE.CylinderGeometry(1, 1, 1, 8),
    swivelSphere: new THREE.SphereGeometry(1, 12, 10),
    ventTorus: new THREE.TorusGeometry(1, 0.065, 8, 24),
  }), []);
  useEffect(() => () => {
    unitGeoms.puffTorus.dispose();
    unitGeoms.riserCyl.dispose();
    unitGeoms.swivelSphere.dispose();
    unitGeoms.ventTorus.dispose();
  }, [unitGeoms]);

  // Animate canopy extraction along riser from rocket recovery bay up to deployed rimY.
  const launchY = envelopeRadiusM * 0.42;
  const currentRimY = launchY + (geometry.rimY - launchY) * state.lineExtension;
  const currentRadius = Math.max(0.025, geometry.radius * state.inflation * state.skirtFlare * state.breathe);
  // Reefed canopy starts tall & narrow, compressing into a full dome as air fills it.
  const currentDomeHeight = Math.max(
    0.06,
    geometry.radius * (0.28 + 0.72 * Math.min(1.06, state.inflation)) * state.verticalStretch,
  );
  // Confluence swivel sits cleanly between rocket harness and canopy skirt.
  const swivelY = Math.max(0.02, currentRimY * 0.46);
  const riserRadius = Math.max(0.004, Math.min(0.016, geometry.radius * 0.012));
  const swivelRadius = riserRadius * 2.4;
  const ventRadius = Math.max(0.008, currentRadius * Math.sin(APEX_VENT_PHI));

  // Brief ejection-charge puff ring near the rocket separation plane.
  const puff = state.puffProgress;
  const puffRadius = puff === null ? 0 : Math.max(0.08, envelopeRadiusM * 0.14 + puff * Math.max(0.28, geometry.radius * 0.72));
  const puffOpacity = puff === null ? 0 : 0.42 * Math.pow(1 - puff, 1.5);
  const puffTubeScale = puff === null ? 1 : Math.max(0.5, 1 - puff * 0.5);

  // Outgoing drogue geometry during smooth drogue → main handoff.
  const prevDrogue = state.previousDrogue;
  const prevDrogueTarget = prevDrogue ? canopyGeometry(prevDrogue.diameterM, envelopeRadiusM) : null;
  const prevDrift = prevDrogue ? 1 - prevDrogue.fade : 0;

  return (
    <group>
      {/* Brief ejection-charge puff ring on deployment */}
      {puff !== null && puffOpacity > 0.01 && (
        <mesh
          geometry={unitGeoms.puffTorus}
          position={[0, launchY, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[puffRadius, puffRadius, puffRadius * puffTubeScale]}
        >
          <meshBasicMaterial
            color={theme === 'light' ? '#94A3B8' : '#E2E8F0'}
            transparent
            opacity={puffOpacity}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Outgoing drogue trailing aside & fading smoothly when main deploys */}
      {prevDrogue && prevDrogueTarget && prevDrogueGeom && prevDrogue.fade > 0.02 && (
        <group
          position={[
            prevDrift * Math.max(0.35, prevDrogueTarget.radius * 1.4),
            prevDrift * prevDrogueTarget.radius * 0.4,
            -prevDrift * Math.max(0.25, prevDrogueTarget.radius * 0.9),
          ]}
          rotation={[0.08 * prevDrift, 0, -0.22 * prevDrift]}
        >
          <mesh
            geometry={prevDrogueGeom}
            position={[0, prevDrogueTarget.rimY, 0]}
            scale={[prevDrogueTarget.radius, prevDrogueTarget.radius, prevDrogueTarget.radius]}
          >
            <meshStandardMaterial
              vertexColors
              side={THREE.DoubleSide}
              roughness={0.78}
              metalness={0}
              transparent
              opacity={0.86 * prevDrogue.fade}
              depthWrite={false}
            />
          </mesh>
          <ShroudRig
            swivelY={prevDrogueTarget.rimY * 0.46}
            rimY={prevDrogueTarget.rimY}
            radius={prevDrogueTarget.radius}
            color={hex.muted}
            opacity={0.7 * prevDrogue.fade}
          />
        </group>
      )}

      {/* Primary swaying harness + riser + shroud cone + multi-gore scalloped canopy */}
      <group rotation={[state.swayX, 0, state.swayZ]}>
        {/* Shock cord / riser from rocket harness up to swivel confluence */}
        <mesh
          geometry={unitGeoms.riserCyl}
          position={[0, swivelY / 2, 0]}
          scale={[riserRadius, Math.max(0.01, swivelY), riserRadius]}
        >
          <meshStandardMaterial color={hex.muted} roughness={0.85} metalness={0.1} />
        </mesh>

        {/* Confluence swivel link */}
        <mesh
          geometry={unitGeoms.swivelSphere}
          position={[0, swivelY, 0]}
          scale={[swivelRadius, swivelRadius, swivelRadius]}
        >
          <meshStandardMaterial color={theme === 'light' ? '#64748B' : '#CBD5E1'} roughness={0.35} metalness={0.7} />
        </mesh>

        {/* 12 shroud lines fanning from swivel to every gore seam */}
        <ShroudRig
          swivelY={swivelY}
          rimY={currentRimY}
          radius={currentRadius}
          color={hex.muted}
        />

        {/* Scalloped multi-gore ripstop canopy */}
        <mesh
          geometry={meshGeom}
          position={[0, currentRimY, 0]}
          scale={[currentRadius, currentDomeHeight, currentRadius]}
        >
          <meshStandardMaterial
            vertexColors
            side={THREE.DoubleSide}
            roughness={0.72}
            metalness={0.02}
            transparent
            opacity={0.94}
          />
        </mesh>

        {/* Reinforced apex spill-hole vent collar */}
        <mesh
          geometry={unitGeoms.ventTorus}
          position={[0, currentRimY + currentDomeHeight * Math.cos(APEX_VENT_PHI), 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[ventRadius, ventRadius, ventRadius]}
        >
          <meshStandardMaterial
            color={state.role === 'main' ? '#9A3412' : '#78350F'}
            roughness={0.7}
            metalness={0.05}
          />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Thrust-driven rocket motor exhaust plume anchored at the aft nozzle exit
 * inside the posed rocket group (points along -Y in rocket coordinates).
 */
export function ExhaustPlume({
  aftY,
  nozzleRadius,
  plume,
}: {
  aftY: number;
  nozzleRadius: number;
  plume: PlumeState;
}) {
  // Unit geometries reused across animation frames via mesh scale (avoids per-frame GPU buffer churn).
  const geoms = useMemo(() => ({
    outerCone: new THREE.ConeGeometry(1, 1, 20, 1, true),
    midCone: new THREE.ConeGeometry(1, 1, 18),
    coreCone: new THREE.ConeGeometry(1, 1, 16),
    diamond: new THREE.OctahedronGeometry(1, 0),
  }), []);
  useEffect(() => () => {
    geoms.outerCone.dispose();
    geoms.midCone.dispose();
    geoms.coreCone.dispose();
    geoms.diamond.dispose();
  }, [geoms]);

  const r = Math.max(0.012, nozzleRadius);
  const amp = plume.intensity * plume.flicker;
  const outerLen = r * (4.5 + 8.5 * amp);
  const midLen = outerLen * 0.68;
  const coreLen = outerLen * 0.38;
  const outerRad = r * (0.85 + 0.55 * plume.intensity);
  const midRad = outerRad * 0.64;
  const coreRad = r * 0.52;

  return (
    <group position={[0, aftY, 0]}>
      {/* Outer amber-orange flame envelope */}
      <mesh
        geometry={geoms.outerCone}
        position={[0, -outerLen / 2, 0]}
        rotation={[Math.PI, 0, 0]}
        scale={[outerRad, outerLen, outerRad]}
      >
        <meshBasicMaterial
          color="#FB923C"
          transparent
          opacity={0.36 * plume.intensity}
          side={THREE.DoubleSide}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Mid golden-yellow flame core */}
      <mesh
        geometry={geoms.midCone}
        position={[0, -midLen / 2, 0]}
        rotation={[Math.PI, 0, 0]}
        scale={[midRad, midLen, midRad]}
      >
        <meshBasicMaterial
          color="#FDE047"
          transparent
          opacity={0.62 * plume.intensity}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Inner white-hot nozzle core */}
      <mesh
        geometry={geoms.coreCone}
        position={[0, -coreLen / 2, 0]}
        rotation={[Math.PI, 0, 0]}
        scale={[coreRad, coreLen, coreRad]}
      >
        <meshBasicMaterial
          color="#FFFBEB"
          transparent
          opacity={0.88 * plume.intensity}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Subtle Mach shock diamonds at high thrust */}
      {plume.intensity > 0.45 && [0.22, 0.44, 0.64].map((frac, idx) => {
        const s = (1 - idx * 0.22) * r * 0.42 * plume.intensity;
        return (
          <mesh key={idx} geometry={geoms.diamond} position={[0, -outerLen * frac, 0]} scale={[s, s * 1.4, s]}>
            <meshBasicMaterial
              color="#FEF08A"
              transparent
              opacity={(0.65 - idx * 0.16) * plume.intensity}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        );
      })}
    </group>
  );
}
