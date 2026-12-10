/**
 * Procedural 3D Nosecone Geometry Generator
 * Constructs smooth analytical curves for Conical, Ogive, Secant Ogive,
 * Parabolic, Von Kármán, LV-Haack, Power Law, and Elliptical profiles.
 */

import * as THREE from 'three';
import { NoseconeShape } from '../../core/types';
import { evaluateNoseconeRadius } from '../../core/noseGeometry';

export function createNoseconeGeometry(
  shape: NoseconeShape,
  length: number,
  baseDiameter: number,
  segments: number = 48,
  slices: number = 32,
  opts?: { shapeParameter?: number; ogiveRadiusRatio?: number },
): THREE.BufferGeometry {
  const baseRadius = baseDiameter / 2;
  const points: THREE.Vector2[] = [];

  // Tip at x = 0 (top), base at x = length (bottom)
  for (let i = 0; i <= slices; i++) {
    const t = i / slices; // 0 at tip, 1 at base
    const x = t * length; // distance from tip along axial direction
    const r = evaluateNoseconeRadius(shape, length, baseRadius, x, opts);

    // In Three.js LatheGeometry, the profile is rotated around Y axis.
    // x coordinate in Vector2 is the radius r, y coordinate is the height.
    // We map tip at y = 0, base at y = -length
    points.push(new THREE.Vector2(Math.max(0, r), -x));
  }

  // Base cap point at center
  points.push(new THREE.Vector2(0, -length));

  const geometry = new THREE.LatheGeometry(points, segments);
  geometry.computeVertexNormals();
  return geometry;
}
