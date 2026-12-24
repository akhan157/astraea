/** Sky, plain field, exhaust and smoke for the 3D flight. All follow the recorded time, so scrubbing back undoes them. */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Vec } from '../studio/stage';

export const HAZE = '#dbe6e8';
const NOISE = `
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }`;

export function Sky() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ camera }) => { ref.current?.position.copy(camera.position); });
  const material = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 d; void main(){ vec3 n = normalize(d); float h = max(0.0, n.y); vec3 low = vec3(.859,.902,.910), mid = vec3(.55,.72,.86), high = vec3(.24,.46,.72);
      vec3 c = mix(low, mid, smoothstep(0.0, .22, h)); c = mix(c, high, smoothstep(.15, .95, h));
      float sun = max(0.0, dot(n, normalize(vec3(-3.,6.,4.)))); c += vec3(1.,.93,.8) * (pow(sun, 900.) * .9 + pow(sun, 24.) * .12);
      gl_FragColor = vec4(c, 1.0); }`,
  }), []);
  useEffect(() => () => material.dispose(), [material]);
  return <mesh ref={ref} material={material} renderOrder={-20} frustumCulled={false} scale={1000}><sphereGeometry args={[1, 48, 32]} /></mesh>;
}

/** Mown field with patches at every scale, so speed and height still read with no map loaded. */
export function PlainField({ haze }: { haze: number }) {
  const material = useMemo(() => new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false, toneMapped: false, uniforms: { haze: { value: haze } },
    vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position,1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `varying vec3 w; uniform float haze; ${NOISE}
      float layer(float size){ float px = fwidth(w.x/size)+fwidth(w.z/size); return (noise(w.xz/size)-.5) * (1.-smoothstep(.25,.9,px)); }
      void main(){ float far = length(w - cameraPosition);
        float n = layer(900.)*.9 + layer(210.)*.7 + layer(47.)*.6 + layer(9.)*.45 + layer(1.7)*.35 + layer(.25)*.3;
        vec3 c = mix(vec3(.43,.49,.31), vec3(.66,.66,.46), clamp(.5+n*.55,0.,1.));
        gl_FragColor = vec4(mix(c, vec3(.859,.902,.910), 1.-exp(-pow(far/haze,1.4))), 1.); }`,
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  material.uniforms.haze.value = haze;
  useEffect(() => () => material.dispose(), [material]);
  return <mesh material={material} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-10} frustumCulled={false}><circleGeometry args={[haze * 8, 96]} /></mesh>;
}

/** Exhaust from the nozzle, pointing down the rocket's own axis. `power` is recorded thrust over its peak, square-rooted. */
export function Flame({ radius, length, power, t }: { radius: number; length: number; power: number; t: number }) {
  const geometry = useMemo(() => new THREE.LatheGeometry(
    Array.from({ length: 29 }, (_, i) => { const k = i / 28; return new THREE.Vector2((0.62 + 1.5 * Math.pow(k, 0.55) * (1 - k)) * Math.pow(1 - k, 0.35) + 0.001, -k); }), 28), []);
  const material = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, uniforms: { t: { value: 0 }, power: { value: 0 } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 n, v; varying vec2 q; uniform float t; void main(){ q = uv; float k = -position.y;
      vec3 p = position; p.x += sin(t*61.+k*9.)*.10*k; p.z += cos(t*53.+k*11.)*.10*k;
      vec4 m = modelViewMatrix * vec4(p,1.); n = normalize(normalMatrix*normal); v = normalize(-m.xyz); gl_Position = projectionMatrix*m;
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 n, v; varying vec2 q; uniform float t, power; ${NOISE}
      void main(){
      #include <logdepthbuf_fragment>
      float k = q.y; float face = abs(dot(normalize(n), normalize(v)));
      float lick = noise(vec2(q.x*18., k*7. - t*38.));
      float heat = clamp(face*1.25 - k*.95 + (lick-.5)*.35, 0., 1.);
      vec3 c = mix(vec3(.95,.30,.08), vec3(1.,.70,.22), smoothstep(.05,.45,heat)); c = mix(c, vec3(1.,.97,.86), smoothstep(.45,.85,heat));
      float a = pow(face,1.3) * (1.-smoothstep(.35,1.,k + (lick-.5)*.35)) * (.55+.45*power);
      gl_FragColor = vec4(c, a); }`,
  }), []);
  material.uniforms.t.value = t;
  material.uniforms.power.value = power;
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  const flicker = 1 + 0.06 * Math.sin(t * 47) + 0.04 * Math.cos(t * 79);
  return <mesh geometry={geometry} material={material} scale={[radius, length * power * flicker, radius]} renderOrder={6} />;
}

export interface Puff { at: Vec; born: number }

/** The smoke a motor leaves along the recorded path while it burns, spreading and drifting off downwind. */
export function Smoke({ puffs, t, size, wind }: { puffs: readonly Puff[]; t: number; size: number; wind: Vec }) {
  const { size: view, gl } = useThree();
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(puffs.flatMap((p) => p.at)), 3));
    g.setAttribute('born', new THREE.BufferAttribute(new Float32Array(puffs.map((p) => p.born)), 1));
    return g;
  }, [puffs]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, uniforms: { t: { value: 0 }, size: { value: 1 }, wind: { value: new THREE.Vector3() }, high: { value: 1 } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float born; uniform float t, size, high; uniform vec3 wind; varying float a, seed; ${NOISE}
      void main(){ float age = t - born; seed = fract(born*37.17);
      float grow = size*(1. + 2.6*sqrt(max(0.,age)));
      vec3 p = position + wind*max(0.,age)*.8 + (vec3(seed, fract(seed*7.3), fract(seed*13.7))-.5)*grow*.5;
      vec4 m = modelViewMatrix*vec4(p,1.); gl_Position = projectionMatrix*m;
      float px = grow*projectionMatrix[1][1]*high/max(.01,-m.z);
      gl_PointSize = age < 0. ? 0. : clamp(px, 2.5, 420.);
      a = age < 0. ? 0. : .5*exp(-age/9.)*min(1.,px/2.5+.35)*smoothstep(0.,.05,age);
      if (a <= .003) gl_Position = vec4(2.,2.,2.,1.);
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      varying float a, seed; ${NOISE}
      void main(){
      #include <logdepthbuf_fragment>
      vec2 p = gl_PointCoord*2.-1.; float r = length(p);
      float n = noise(p*2.6+seed*40.)*.6+noise(p*6.+seed*90.)*.4;
      float d = smoothstep(1., .15, r + (n-.5)*.55); if (d*a < .004) discard;
      float lit = .80 + .16*(-p.y*.6-p.x*.4) + (n-.5)*.10; gl_FragColor = vec4(vec3(lit)*vec3(1.,.99,.97), d*a); }`,
  }), []);
  const u = material.uniforms;
  u.t.value = t; u.size.value = size; u.wind.value.set(...wind); u.high.value = (view.height * gl.getPixelRatio()) / 2 * 2;
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />;
}
