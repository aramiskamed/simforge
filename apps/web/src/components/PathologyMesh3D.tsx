"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { PathologyHomeostasisResult, Vec3 } from "@simforge/sim-core-ts";

export type PathologyResult = PathologyHomeostasisResult;

export interface PathologyMesh3DProps {
  result: PathologyResult;
  progression: number;
  edemaFactor: number;
  clippingPlanes?: THREE.Plane[];
  showLabels?: boolean;
  interventionFraction?: number;
  isClipped?: boolean;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function volumeMlToRadiusMm(volumeMl: number): number {
  if (volumeMl <= 0) return 0;
  return Math.cbrt((3 * volumeMl * 1000) / (4 * Math.PI));
}

/** Deterministic PRNG (Mulberry32) so Moyamoya collateral filaments are 100% reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function applyClippingPlanes(
  materials: THREE.Material[],
  clippingPlanes?: THREE.Plane[],
): void {
  const activePlanes = clippingPlanes && clippingPlanes.length > 0 ? clippingPlanes : [];
  const hasPlanes = activePlanes.length > 0;
  for (const mat of materials) {
    const hadPlanes = (mat.clippingPlanes?.length ?? 0) > 0;
    mat.clippingPlanes = activePlanes;
    mat.clipShadows = hasPlanes;
    if (hadPlanes !== hasPlanes) {
      mat.needsUpdate = true;
    }
  }
}

function TuberculumMeningiomaMesh({
  result,
  edemaFactor,
  clippingPlanes,
  showLabels,
  interventionFraction = 0,
}: {
  result: PathologyResult;
  edemaFactor: number;
  clippingPlanes?: THREE.Plane[];
  showLabels: boolean;
  interventionFraction?: number;
}) {
  const anchor = result.anchorSim3dMm; // [0.0, -16.5, 11.5]
  const resectFrac = clamp(interventionFraction, 0, 1);
  const resectScale = Math.cbrt(Math.max(0.06, 1.0 - resectFrac * 0.92));
  const r = Math.max(0.9, Math.max(2.6, result.lesionRadiusMm) * resectScale);
  const totalVolRadius = volumeMlToRadiusMm(
    result.lesionVolumeMl + result.edemaVolumeMl,
  );
  const edemaRadius =
    result.edemaVolumeMl > 0.05
      ? Math.max(r * 1.15, totalVolRadius * (0.42 + 0.58 * resectScale))
      : 0;

  const { tumorMat, duralTailMat, edemaMat, arrowMat } = useMemo(() => {
    return {
      tumorMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#d946ef"),
        emissive: new THREE.Color("#4a044e"),
        emissiveIntensity: 0.34,
        roughness: 0.35,
        metalness: 0.04,
        clearcoat: 0.55,
        clearcoatRoughness: 0.22,
        side: THREE.DoubleSide,
      }),
      duralTailMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#f0abfc"),
        emissive: new THREE.Color("#701a75"),
        emissiveIntensity: 0.24,
        roughness: 0.38,
        metalness: 0.02,
        clearcoat: 0.35,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      edemaMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#38bdf8"),
        emissive: new THREE.Color("#0284c7"),
        emissiveIntensity: 0.18,
        roughness: 0.25,
        metalness: 0.0,
        transparent: true,
        opacity: 0.14 * (0.3 + edemaFactor),
        depthWrite: false,
        side: THREE.FrontSide,
      }),
      arrowMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#fbbf24"),
        emissive: new THREE.Color("#d97706"),
        emissiveIntensity: 0.8,
        roughness: 0.25,
        transparent: true,
        opacity: 0.9,
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    edemaMat.opacity = clamp(
      0.14 * (0.3 + edemaFactor) * (1 - resectFrac * 0.68),
      0.015,
      0.28,
    );
  }, [edemaFactor, edemaMat, resectFrac]);

  useEffect(() => {
    applyClippingPlanes(
      [tumorMat, duralTailMat, edemaMat, arrowMat],
      clippingPlanes,
    );
  }, [arrowMat, clippingPlanes, duralTailMat, edemaMat, tumorMat]);

  useEffect(() => {
    return () => {
      tumorMat.dispose();
      duralTailMat.dispose();
      edemaMat.dispose();
      arrowMat.dispose();
    };
  }, [arrowMat, duralTailMat, edemaMat, tumorMat]);

  // Subtle upward amber elevation arrows from tumor dome toward optic chiasm [0, -13, 4]
  const chiasmArrows = useMemo(() => {
    const chiasmWorld = new THREE.Vector3(0, -13, 4);
    const anchorVec = new THREE.Vector3(...anchor);
    const chiasmRel = chiasmWorld.sub(anchorVec);
    const origins: Vec3[] = [
      [-r * 0.34, r * 0.45, -r * 0.25],
      [0, r * 0.55, -r * 0.32],
      [r * 0.34, r * 0.45, -r * 0.25],
    ];
    return origins.map((orig) => {
      const start = new THREE.Vector3(...orig);
      const target = chiasmRel
        .clone()
        .add(new THREE.Vector3(orig[0] * 0.5, result.opticChiasmElevationMm * 0.35, 0));
      const dir = target.clone().sub(start);
      const totalLen = Math.max(3.5, Math.min(11.5, dir.length()));
      const unit = dir.lengthSq() > 1e-5 ? dir.normalize() : UP_AXIS.clone();
      const shaftLen = Math.max(2.0, totalLen - 2.2);
      const shaftMid = start.clone().add(unit.clone().multiplyScalar(shaftLen * 0.5));
      const conePos = start.clone().add(unit.clone().multiplyScalar(shaftLen + 1.0));
      const quat = new THREE.Quaternion().setFromUnitVectors(UP_AXIS, unit);
      return { shaftMid, conePos, shaftLen, quat };
    });
  }, [anchor, r, result.opticChiasmElevationMm]);

  // Planum sphenoidale is at world y = -18.5 => relative dy = -18.5 - anchor[1]
  const duralBaseRelY = -18.5 - anchor[1];

  return (
    <group name="pathology-tuberculum-meningioma" position={anchor}>
      {/* Multilobulated extra-axial dural-based mass (4 organic overlapping spheres) */}
      <group position={[0, r * 0.12, 0]}>
        <mesh material={tumorMat} scale={[1.08, 0.88, 1.02]}>
          <sphereGeometry args={[r, 32, 24]} />
        </mesh>
        <mesh
          material={tumorMat}
          position={[r * 0.46, r * 0.14, -r * 0.18]}
          scale={[0.92, 0.82, 0.94]}
        >
          <sphereGeometry args={[r * 0.72, 26, 20]} />
        </mesh>
        <mesh
          material={tumorMat}
          position={[-r * 0.44, r * 0.12, -r * 0.12]}
          scale={[0.9, 0.84, 0.92]}
        >
          <sphereGeometry args={[r * 0.7, 26, 20]} />
        </mesh>
        <mesh
          material={tumorMat}
          position={[0.08 * r, r * 0.34, r * 0.24]}
          scale={[0.88, 0.8, 0.86]}
        >
          <sphereGeometry args={[r * 0.64, 24, 18]} />
        </mesh>
      </group>

      {/* Broad flat dural tail disc hugging planum sphenoidale (y = -18.5) */}
      <mesh
        position={[0, duralBaseRelY, 0.6]}
        material={duralTailMat}
        renderOrder={2}
      >
        <cylinderGeometry args={[r * 1.48, r * 1.62, 1.05, 40]} />
      </mesh>
      <mesh
        position={[0, duralBaseRelY - 0.15, 0.6]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={duralTailMat}
        renderOrder={2}
      >
        <ringGeometry args={[r * 1.45, r * 1.88, 44]} />
      </mesh>

      {/* Translucent perilesional vasogenic edema halo */}
      {edemaRadius > 0 && (
        <mesh
          position={[0, r * 0.25, -0.5]}
          scale={[1.1, 0.95, 1.05]}
          material={edemaMat}
          renderOrder={3}
        >
          <sphereGeometry args={[edemaRadius, 30, 22]} />
        </mesh>
      )}

      {/* Upward amber elevation arrows toward optic chiasm when elevation > 1.5 mm and not decompressed */}
      {result.opticChiasmElevationMm > 1.5 && resectFrac < 0.5 && (
        <group name="chiasm-elevation-indicators">
          {chiasmArrows.map((arr, idx) => (
            <group key={idx}>
              <mesh
                position={arr.shaftMid}
                quaternion={arr.quat}
                material={arrowMat}
              >
                <cylinderGeometry args={[0.26, 0.26, arr.shaftLen, 8]} />
              </mesh>
              <mesh
                position={arr.conePos}
                quaternion={arr.quat}
                material={arrowMat}
              >
                <coneGeometry args={[0.85, 2.1, 10]} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {showLabels && (
        <Html
          position={[0, r + 6.5, 0]}
          center
          distanceFactor={195}
          style={{ pointerEvents: "none" }}
        >
          <div className="whitespace-nowrap rounded border border-fuchsia-400/60 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-fuchsia-200 shadow-lg">
            Tuberculum Meningioma · Ø {(r * 2).toFixed(1)}mm
            {result.opticChiasmElevationMm > 1.5
              ? ` · Chiasm ↑${result.opticChiasmElevationMm.toFixed(1)}mm`
              : ""}
          </div>
        </Html>
      )}
    </group>
  );
}

function IntraventricularTumorMesh({
  result,
  edemaFactor,
  clippingPlanes,
  showLabels,
  interventionFraction = 0,
}: {
  result: PathologyResult;
  edemaFactor: number;
  clippingPlanes?: THREE.Plane[];
  showLabels: boolean;
  interventionFraction?: number;
}) {
  const anchor = result.anchorSim3dMm; // [2.5, 9.5, -1.5]
  const resectFrac = clamp(interventionFraction, 0, 1);
  const resectScale = Math.cbrt(Math.max(0.06, 1.0 - resectFrac * 0.92));
  const r = Math.max(0.85, Math.max(2.4, result.lesionRadiusMm) * resectScale);
  const totalEdemaR = volumeMlToRadiusMm(
    result.lesionVolumeMl + result.edemaVolumeMl,
  );
  const edemaRadius =
    result.edemaVolumeMl > 0.05
      ? Math.max(r * 1.18, totalEdemaR * (0.42 + 0.58 * resectScale))
      : 0;

  const obstructionFrac = clamp(
    (result.monroObstructionPct / 100) * (1 - resectFrac * 0.85),
    0,
    1,
  );

  const { tumorMat, edemaMat, monroRingMat } = useMemo(() => {
    return {
      tumorMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#a855f7"),
        emissive: new THREE.Color("#3b0764"),
        emissiveIntensity: 0.36,
        roughness: 0.32,
        metalness: 0.05,
        clearcoat: 0.6,
        clearcoatRoughness: 0.18,
        side: THREE.DoubleSide,
      }),
      edemaMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#38bdf8"),
        emissive: new THREE.Color("#0369a1"),
        emissiveIntensity: 0.16,
        roughness: 0.22,
        metalness: 0.0,
        transparent: true,
        opacity: 0.15,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
      monroRingMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#f43f5e"),
        emissive: new THREE.Color("#e11d48"),
        emissiveIntensity: 0.4,
        roughness: 0.25,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
    };
  }, []);

  useEffect(() => {
    edemaMat.opacity = clamp(
      0.15 * (0.35 + 0.85 * edemaFactor) * (1 - resectFrac * 0.68),
      0.015,
      0.24,
    );
  }, [edemaFactor, edemaMat, resectFrac]);

  useEffect(() => {
    monroRingMat.emissiveIntensity = 0.2 + 1.35 * obstructionFrac;
    monroRingMat.opacity = clamp(0.18 + 0.77 * obstructionFrac, 0.12, 0.95);
  }, [monroRingMat, obstructionFrac]);

  useEffect(() => {
    applyClippingPlanes([tumorMat, edemaMat, monroRingMat], clippingPlanes);
  }, [clippingPlanes, edemaMat, monroRingMat, tumorMat]);

  useEffect(() => {
    return () => {
      tumorMat.dispose();
      edemaMat.dispose();
      monroRingMat.dispose();
    };
  }, [edemaMat, monroRingMat, tumorMat]);

  // Foramen of Monro at world [1.5, 6.5, -2.5] => relative to [2.5, 9.5, -1.5]
  const monroRelPos: Vec3 = [1.5 - anchor[0], 6.5 - anchor[1], -2.5 - anchor[2]];

  return (
    <group name="pathology-intraventricular-tumor" position={anchor}>
      {/* Lobulated pearlescent-violet intraventricular mass */}
      <mesh material={tumorMat} scale={[1.02, 0.96, 1.08]}>
        <sphereGeometry args={[r, 32, 24]} />
      </mesh>
      <mesh
        material={tumorMat}
        position={[r * 0.42, r * 0.24, r * 0.22]}
        scale={[0.88, 0.94, 0.86]}
      >
        <sphereGeometry args={[r * 0.68, 24, 18]} />
      </mesh>
      <mesh
        material={tumorMat}
        position={[-r * 0.36, -r * 0.18, -r * 0.28]}
        scale={[0.86, 0.85, 0.92]}
      >
        <sphereGeometry args={[r * 0.66, 24, 18]} />
      </mesh>
      <mesh
        material={tumorMat}
        position={[r * 0.15, -r * 0.34, r * 0.25]}
        scale={[0.82, 0.8, 0.88]}
      >
        <sphereGeometry args={[r * 0.56, 22, 16]} />
      </mesh>

      {/* Translucent periventricular transependymal edema shell */}
      {edemaRadius > 0 && (
        <mesh
          scale={[1.08, 1.02, 1.24]}
          material={edemaMat}
          renderOrder={3}
        >
          <sphereGeometry args={[edemaRadius, 28, 20]} />
        </mesh>
      )}

      {/* Crimson obstruction ring right at the Foramen of Monro [1.5, 6.5, -2.5] */}
      {result.monroObstructionPct > 2 && (
        <group
          position={monroRelPos}
          rotation={[Math.PI * 0.36, Math.PI * 0.18, 0]}
        >
          <mesh material={monroRingMat} renderOrder={4}>
            <torusGeometry
              args={[3.2 + obstructionFrac * 1.4, 0.45 + obstructionFrac * 0.35, 16, 40]}
            />
          </mesh>
        </group>
      )}

      {showLabels && (
        <Html
          position={[0, r + 6.5, 0]}
          center
          distanceFactor={195}
          style={{ pointerEvents: "none" }}
        >
          <div className="whitespace-nowrap rounded border border-violet-400/60 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-violet-200 shadow-lg">
            Foramen of Monro Tumor · Obstruction {result.monroObstructionPct.toFixed(0)}% · Vent{" "}
            {result.ventricularScaleFactor.toFixed(2)}×
          </div>
        </Html>
      )}
    </group>
  );
}

function AcomaAneurysmMesh({
  result,
  edemaFactor,
  clippingPlanes,
  showLabels,
  isClipped = false,
}: {
  result: PathologyResult;
  edemaFactor: number;
  clippingPlanes?: THREE.Plane[];
  showLabels: boolean;
  isClipped?: boolean;
}) {
  const domePulseRef = useRef<THREE.Group | null>(null);
  const acomaBase: Vec3 = [0, -10, 14.5];
  const domeR = Math.max(1.5, result.aneurysmDomeDiameterMm * 0.5);
  const neckR = Math.max(0.95, result.aneurysmNeckMm * 0.5);
  const stressKpa = result.aneurysmWallStressKpa;

  // Direction projecting antero-superiorly from AComA [0, -10, 14.5] through anchor [0.5, -9.8, 14.2]
  const projDir = useMemo(
    () => new THREE.Vector3(0.22, 0.58, 0.78).normalize(),
    [],
  );
  const projQuat = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(UP_AXIS, projDir),
    [projDir],
  );
  const torusAlignQuat = useMemo(
    () =>
      projQuat
        .clone()
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(1, 0, 0),
            Math.PI / 2,
          ),
        ),
    [projQuat],
  );

  const neckLen = Math.max(1.6, neckR * 0.95);
  const neckMid = useMemo(
    () => projDir.clone().multiplyScalar(neckLen * 0.5),
    [neckLen, projDir],
  );
  const domeCenter = useMemo(
    () => projDir.clone().multiplyScalar(neckLen * 0.85 + domeR * 0.82),
    [domeR, neckLen, projDir],
  );

  const { domeMat, neckMat, perforatorMat, edemaMat } = useMemo(() => {
    return {
      domeMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#f43f5e"),
        emissive: new THREE.Color("#881337"),
        emissiveIntensity: 0.35,
        roughness: 0.16,
        metalness: 0.06,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
        side: THREE.DoubleSide,
      }),
      neckMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#fb7185"),
        emissive: new THREE.Color("#6b0f26"),
        emissiveIntensity: 0.28,
        roughness: 0.22,
        metalness: 0.06,
        clearcoat: 0.75,
        clearcoatRoughness: 0.12,
        side: THREE.DoubleSide,
      }),
      perforatorMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#fda4af"),
        emissive: new THREE.Color("#9f1239"),
        emissiveIntensity: 0.32,
        roughness: 0.2,
        metalness: 0.05,
        clearcoat: 0.75,
      }),
      edemaMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#38bdf8"),
        emissive: new THREE.Color("#0284c7"),
        emissiveIntensity: 0.15,
        roughness: 0.25,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      }),
    };
  }, []);

  // Wall-stress emissive shift (or subdued dark-slate/rose obliteration state when clipped)
  useEffect(() => {
    if (isClipped) {
      domeMat.color.set("#475569");
      domeMat.emissive.set("#4c1d2e");
      domeMat.emissiveIntensity = 0.14;
      domeMat.roughness = 0.44;
      domeMat.clearcoat = 0.24;
      neckMat.color.set("#64748b");
      neckMat.emissive.set("#334155");
      neckMat.emissiveIntensity = 0.12;
      return;
    }

    domeMat.roughness = 0.16;
    domeMat.clearcoat = 0.9;
    neckMat.color.set("#fb7185");
    neckMat.emissive.set("#6b0f26");
    neckMat.emissiveIntensity = 0.28;

    if (stressKpa < 150) {
      const t = clamp(stressKpa / 150, 0, 1);
      domeMat.color.set("#f43f5e");
      domeMat.emissive.set("#9f1239");
      domeMat.emissiveIntensity = 0.25 + 0.3 * t;
    } else if (stressKpa <= 300) {
      const t = clamp((stressKpa - 150) / 150, 0, 1);
      domeMat.color.set("#f43f5e").lerp(new THREE.Color("#fb7185"), t * 0.5);
      domeMat.emissive.set("#dc2626").lerp(new THREE.Color("#ea580c"), t);
      domeMat.emissiveIntensity = 0.55 + 0.35 * t;
    } else {
      const t = clamp((stressKpa - 300) / 220, 0, 1);
      domeMat.color.set("#fb7185").lerp(new THREE.Color("#fde047"), t * 0.35);
      domeMat.emissive.set("#f97316").lerp(new THREE.Color("#f59e0b"), t);
      domeMat.emissiveIntensity = 0.92 + 0.48 * t;
    }
  }, [domeMat, isClipped, neckMat, stressKpa]);

  useEffect(() => {
    edemaMat.opacity = clamp(0.11 * (0.25 + edemaFactor), 0.02, 0.2);
  }, [edemaFactor, edemaMat]);

  useEffect(() => {
    applyClippingPlanes(
      [domeMat, neckMat, perforatorMat, edemaMat],
      clippingPlanes,
    );
  }, [clippingPlanes, domeMat, edemaMat, neckMat, perforatorMat]);

  // 4 ultra-thin perforator vessel arcs (Recurrent Artery of Heubner & hypothalamic perforators)
  const perforatorGeometries = useMemo(() => {
    const nr = neckR + 0.55;
    const dr = domeR;
    const paths: THREE.Vector3[][] = [
      // Right Recurrent Artery of Heubner draping lateral-posteriorly
      [
        new THREE.Vector3(nr * 0.85, 0.1, 0.3),
        new THREE.Vector3(nr * 1.25 + dr * 0.25, 0.9, -0.6),
        new THREE.Vector3(nr * 1.7 + dr * 0.45, 1.4, -2.5),
        new THREE.Vector3(nr * 2.4 + dr * 0.55, 2.2, -5.2),
      ],
      // Left Recurrent Artery of Heubner
      [
        new THREE.Vector3(-nr * 0.85, 0.1, 0.3),
        new THREE.Vector3(-nr * 1.28 - dr * 0.24, 0.8, -0.7),
        new THREE.Vector3(-nr * 1.75 - dr * 0.42, 1.3, -2.7),
        new THREE.Vector3(-nr * 2.45 - dr * 0.52, 2.0, -5.4),
      ],
      // Superior hypothalamic perforator draping posteriorly around neck
      [
        new THREE.Vector3(0.45, 0.3, -nr * 0.75),
        new THREE.Vector3(0.95, 1.6 + dr * 0.22, -nr * 1.15 - 0.8),
        new THREE.Vector3(1.2, 3.1 + dr * 0.3, -nr * 1.5 - 2.6),
        new THREE.Vector3(0.85, 4.4 + dr * 0.32, -nr * 1.7 - 4.8),
      ],
      // Inferior chiasmatic/lamina terminalis perforator
      [
        new THREE.Vector3(-0.45, -0.2, -nr * 0.72),
        new THREE.Vector3(-1.1, -0.8, -nr * 1.2 - 1.1),
        new THREE.Vector3(-1.35, -1.6, -nr * 1.6 - 3.0),
        new THREE.Vector3(-0.9, -2.4, -nr * 1.9 - 5.1),
      ],
    ];
    return paths.map((pts) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      return new THREE.TubeGeometry(curve, 24, 0.28, 8, false);
    });
  }, [domeR, neckR]);

  useEffect(() => {
    return () => {
      for (const g of perforatorGeometries) {
        g.dispose();
      }
    };
  }, [perforatorGeometries]);

  useEffect(() => {
    return () => {
      domeMat.dispose();
      neckMat.dispose();
      perforatorMat.dispose();
      edemaMat.dispose();
    };
  }, [domeMat, edemaMat, neckMat, perforatorMat]);

  // Subtle ~1.1 Hz cardiac systolic pulsation scaled by wall stress (stops once clipped)
  useFrame((state) => {
    if (!domePulseRef.current) return;
    if (isClipped) {
      domePulseRef.current.scale.set(0.92, 0.92, 0.92);
      return;
    }
    const t = state.clock.elapsedTime;
    const wave = Math.sin(t * Math.PI * 2 * 1.1);
    const systole = Math.pow(Math.max(0, wave), 3);
    const stressAmp = 0.018 + 0.055 * clamp(stressKpa / 380, 0, 1);
    const s = 1 + systole * stressAmp;
    domePulseRef.current.scale.set(s, s * (1 + systole * stressAmp * 0.25), s);
  });

  const edemaR =
    result.edemaVolumeMl > 0.04
      ? Math.max(
          domeR * 1.3,
          volumeMlToRadiusMm(result.lesionVolumeMl + result.edemaVolumeMl),
        )
      : 0;

  return (
    <group name="pathology-acoma-aneurysm" position={acomaBase}>
      {/* Distinct neck collar anchored onto AComA [0, -10, 14.5] */}
      <mesh position={neckMid} quaternion={projQuat} material={neckMat}>
        <cylinderGeometry args={[neckR * 0.92, neckR * 1.08, neckLen, 24]} />
      </mesh>
      <mesh
        position={[0, 0, 0]}
        quaternion={torusAlignQuat}
        material={neckMat}
      >
        <torusGeometry args={[neckR * 1.05, 0.34, 12, 28]} />
      </mesh>

      {/* Glossy arterial crimson saccular dome with systolic pulse */}
      <group ref={domePulseRef} position={domeCenter}>
        <mesh material={domeMat} scale={[1.0, 1.06, 1.0]}>
          <sphereGeometry args={[domeR, 34, 24]} />
        </mesh>
        {/* Subtle apical daughter bleb when aspect ratio is elevated (>2.2) */}
        {result.aneurysmAspectRatio > 2.2 && (
          <mesh
            position={[
              projDir.x * domeR * 0.78,
              projDir.y * domeR * 0.78,
              projDir.z * domeR * 0.78,
            ]}
            material={domeMat}
          >
            <sphereGeometry args={[domeR * 0.36, 20, 16]} />
          </mesh>
        )}
      </group>

      {/* 4 ultra-thin perforator vessel arcs draping around the neck */}
      {perforatorGeometries.map((geo, idx) => (
        <mesh key={idx} geometry={geo} material={perforatorMat} />
      ))}

      {/* Optional subtle perilesional edema halo */}
      {edemaR > 0 && (
        <mesh position={domeCenter} material={edemaMat} renderOrder={3}>
          <sphereGeometry args={[edemaR, 24, 18]} />
        </mesh>
      )}

      {showLabels && (
        <Html
          position={[
            domeCenter.x,
            domeCenter.y + domeR + 5.5,
            domeCenter.z,
          ]}
          center
          distanceFactor={185}
          style={{ pointerEvents: "none" }}
        >
          <div className="whitespace-nowrap rounded border border-rose-400/60 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-rose-200 shadow-lg">
            AComA Aneurysm · Ø {result.aneurysmDomeDiameterMm.toFixed(1)}mm ·{" "}
            {isClipped ? "CLIPPED" : `σ ${stressKpa.toFixed(0)} kPa`}
          </div>
        </Html>
      )}
    </group>
  );
}

function MoyamoyaVasculopathyMesh({
  result,
  progression,
  edemaFactor,
  clippingPlanes,
  showLabels,
}: {
  result: PathologyResult;
  progression: number;
  edemaFactor: number;
  clippingPlanes?: THREE.Plane[];
  showLabels: boolean;
}) {
  const prog = clamp(progression, 0, 1);
  const recruitFrac = clamp(result.collateralRecruitmentPct / 100, 0, 1);

  const {
    collarMat,
    ringMat,
    collateralAmberMat,
    collateralCoralMat,
    ischemicHaloMat,
  } = useMemo(() => {
    return {
      collarMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#f97316"),
        emissive: new THREE.Color("#dc2626"),
        emissiveIntensity: 0.55,
        roughness: 0.24,
        metalness: 0.08,
        clearcoat: 0.65,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
      }),
      ringMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#fbbf24"),
        emissive: new THREE.Color("#ea580c"),
        emissiveIntensity: 0.85,
        roughness: 0.22,
        transparent: true,
        opacity: 0.92,
      }),
      collateralAmberMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#fb923c"),
        emissive: new THREE.Color("#ea580c"),
        emissiveIntensity: 0.6,
        roughness: 0.3,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
      collateralCoralMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#f43f5e"),
        emissive: new THREE.Color("#be123c"),
        emissiveIntensity: 0.55,
        roughness: 0.28,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      }),
      ischemicHaloMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#38bdf8"),
        emissive: new THREE.Color("#0284c7"),
        emissiveIntensity: 0.14,
        roughness: 0.28,
        transparent: true,
        opacity: 0.08,
        depthWrite: false,
      }),
    };
  }, []);

  useEffect(() => {
    collarMat.emissiveIntensity = 0.35 + 0.95 * prog;
    ringMat.emissiveIntensity = 0.45 + 1.0 * prog;
    const colOpacity = clamp(0.14 + 0.76 * recruitFrac, 0.1, 0.9);
    collateralAmberMat.opacity = colOpacity;
    collateralCoralMat.opacity = colOpacity * 0.92;
    ischemicHaloMat.opacity = clamp(0.1 * edemaFactor * prog, 0.0, 0.14);
  }, [
    collarMat,
    collateralAmberMat,
    collateralCoralMat,
    edemaFactor,
    ischemicHaloMat,
    prog,
    recruitFrac,
    ringMat,
  ]);

  useEffect(() => {
    applyClippingPlanes(
      [
        collarMat,
        ringMat,
        collateralAmberMat,
        collateralCoralMat,
        ischemicHaloMat,
      ],
      clippingPlanes,
    );
  }, [
    clippingPlanes,
    collarMat,
    collateralAmberMat,
    collateralCoralMat,
    ischemicHaloMat,
    ringMat,
  ]);

  // Bilateral distal ICA -> proximal M1 & proximal A1 stenotic sleeves + constriction rings
  const stenoticSegments = useMemo(() => {
    const torusFix = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const items: Array<{
      mid: THREE.Vector3;
      quat: THREE.Quaternion;
      ringQuat: THREE.Quaternion;
      len: number;
      ringPositions: THREE.Vector3[];
      isM1: boolean;
    }> = [];

    for (const side of [-1, 1] as const) {
      // Distal ICA -> proximal M1 ([±11, -12, 4] -> [±22, -10, 6])
      const icaStart = new THREE.Vector3(side * 11, -12, 4);
      const m1End = new THREE.Vector3(side * 22, -10, 6);
      const m1Dir = m1End.clone().sub(icaStart);
      const m1Len = m1Dir.length();
      const m1Quat = new THREE.Quaternion().setFromUnitVectors(
        UP_AXIS,
        m1Dir.clone().normalize(),
      );
      items.push({
        mid: icaStart.clone().lerp(m1End, 0.5),
        quat: m1Quat,
        ringQuat: m1Quat.clone().multiply(torusFix),
        len: m1Len,
        ringPositions: [
          icaStart.clone().lerp(m1End, 0.22),
          icaStart.clone().lerp(m1End, 0.52),
          icaStart.clone().lerp(m1End, 0.8),
        ],
        isM1: true,
      });

      // Proximal A1 segment ([±11, -12, 4] -> [±3.5, -10.4, 11.8])
      const a1End = new THREE.Vector3(side * 3.5, -10.4, 11.8);
      const a1Dir = a1End.clone().sub(icaStart);
      const a1Len = a1Dir.length();
      const a1Quat = new THREE.Quaternion().setFromUnitVectors(
        UP_AXIS,
        a1Dir.clone().normalize(),
      );
      items.push({
        mid: icaStart.clone().lerp(a1End, 0.5),
        quat: a1Quat,
        ringQuat: a1Quat.clone().multiply(torusFix),
        len: a1Len,
        ringPositions: [
          icaStart.clone().lerp(a1End, 0.35),
          icaStart.clone().lerp(a1End, 0.7),
        ],
        isM1: false,
      });
    }
    return items;
  }, []);

  // 44 deterministic seeded "Puff-of-Smoke" lenticulostriate collateral filaments (22 per hemisphere)
  // Normalized base curves scaled vertically/radially by collateral recruitment
  const collateralFilaments = useMemo(() => {
    const rand = mulberry32(20260417);
    const list: Array<{
      geometry: THREE.TubeGeometry;
      origin: Vec3;
      isCoral: boolean;
    }> = [];

    for (const side of [-1, 1] as const) {
      for (let i = 0; i < 22; i++) {
        // Origin along distal ICA / proximal M1: x in ±[10..22], y ≈ -11.5, z in [2..7]
        const ox = side * (10.5 + rand() * 11.2);
        const oy = -11.8 + rand() * 1.6;
        const oz = 2.0 + rand() * 5.2;

        // Destination blooming superiorly into basal ganglia:
        // x in ±[10..28], y in [-11..+10], z in [-4..+12]
        const tx = side * (10.0 + rand() * 18.0);
        const ty = -2.0 + rand() * 12.2; // reaches up to +10.2 mm
        const tz = -4.0 + rand() * 16.0;

        // Build 4-point sinuous corkscrew-like microvascular curve in local coordinates around origin
        const dx = tx - ox;
        const dy = ty - oy;
        const dz = tz - oz;

        const w1x = (rand() - 0.5) * 4.2;
        const w1z = (rand() - 0.5) * 4.2;
        const w2x = (rand() - 0.5) * 5.0;
        const w2z = (rand() - 0.5) * 5.0;

        const pts = [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(dx * 0.32 + w1x, dy * 0.36, dz * 0.3 + w1z),
          new THREE.Vector3(dx * 0.68 + w2x, dy * 0.72, dz * 0.68 + w2z),
          new THREE.Vector3(dx, dy, dz),
        ];

        const curve = new THREE.CatmullRomCurve3(pts);
        const tubeRadius = 0.22 + rand() * 0.2;
        const geometry = new THREE.TubeGeometry(curve, 16, tubeRadius, 6, false);
        list.push({
          geometry,
          origin: [ox, oy, oz],
          isCoral: i % 2 === 1,
        });
      }
    }
    return list;
  }, []);

  useEffect(() => {
    return () => {
      for (const f of collateralFilaments) {
        f.geometry.dispose();
      }
      collarMat.dispose();
      ringMat.dispose();
      collateralAmberMat.dispose();
      collateralCoralMat.dispose();
      ischemicHaloMat.dispose();
    };
  }, [
    collarMat,
    collateralAmberMat,
    collateralCoralMat,
    collateralFilaments,
    ischemicHaloMat,
    ringMat,
  ]);

  // Collar radius tightens visually as progression increases (from ~2.1mm down to ~0.95mm)
  const sleeveRadius = 2.05 - prog * 1.05;
  const ringRadius = 2.35 - prog * 1.05;
  // Collateral bloom reach scales proportionally with collateralRecruitmentPct
  const bloomScale = 0.24 + 0.76 * recruitFrac;

  return (
    <group name="pathology-moyamoya-vasculopathy">
      {/* Bilateral stenotic constriction collars around distal ICA & proximal M1/A1 */}
      {stenoticSegments.map((seg, idx) => (
        <group key={idx}>
          <mesh
            position={seg.mid}
            quaternion={seg.quat}
            material={collarMat}
            renderOrder={2}
          >
            <cylinderGeometry
              args={[
                sleeveRadius * (seg.isM1 ? 0.9 : 0.78),
                sleeveRadius * (seg.isM1 ? 1.08 : 0.92),
                seg.len,
                16,
              ]}
            />
          </mesh>
          {seg.ringPositions.map((rp, rIdx) => (
            <mesh
              key={rIdx}
              position={rp}
              quaternion={seg.ringQuat}
              material={ringMat}
              renderOrder={3}
            >
              <torusGeometry
                args={[
                  ringRadius * (seg.isM1 ? 1.0 : 0.85),
                  0.32 + prog * 0.28,
                  10,
                  24,
                ]}
              />
            </mesh>
          ))}
        </group>
      ))}

      {/* 44 Procedural 3D "Puff-of-Smoke" Lenticulostriate Collateral Microvascular Filaments */}
      {result.collateralRecruitmentPct > 1 && (
        <group name="moyamoya-collateral-cloud">
          {collateralFilaments.map((f, idx) => (
            <mesh
              key={idx}
              position={f.origin}
              scale={[bloomScale, bloomScale, bloomScale]}
              geometry={f.geometry}
              material={f.isCoral ? collateralCoralMat : collateralAmberMat}
              renderOrder={3}
            />
          ))}
        </group>
      )}

      {/* Subtle bilateral watershed ischemic edema tint when edemaFactor > 0 */}
      {result.edemaVolumeMl > 0.1 && (
        <>
          <mesh
            position={[18, -1, 4]}
            scale={[1.1, 0.9, 1.2]}
            material={ischemicHaloMat}
            renderOrder={2}
          >
            <sphereGeometry args={[9 + prog * 6, 20, 14]} />
          </mesh>
          <mesh
            position={[-18, -1, 4]}
            scale={[1.1, 0.9, 1.2]}
            material={ischemicHaloMat}
            renderOrder={2}
          >
            <sphereGeometry args={[9 + prog * 6, 20, 14]} />
          </mesh>
        </>
      )}

      {showLabels && (
        <Html
          position={[result.anchorSim3dMm[0], 11.5, result.anchorSim3dMm[2]]}
          center
          distanceFactor={205}
          style={{ pointerEvents: "none" }}
        >
          <div className="whitespace-nowrap rounded border border-amber-400/60 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-200 shadow-lg">
            Moyamoya · Stenosis {result.stenosisPct.toFixed(0)}% · Collaterals{" "}
            {result.collateralRecruitmentPct.toFixed(0)}%
          </div>
        </Html>
      )}
    </group>
  );
}

export function PathologyMesh3D({
  result,
  progression,
  edemaFactor,
  clippingPlanes,
  showLabels = false,
  interventionFraction = 0,
  isClipped = false,
}: PathologyMesh3DProps) {
  if (result.pathologyId === "none") {
    return null;
  }

  switch (result.pathologyId) {
    case "tuberculum_meningioma":
      return (
        <TuberculumMeningiomaMesh
          result={result}
          edemaFactor={edemaFactor}
          clippingPlanes={clippingPlanes}
          showLabels={showLabels}
          interventionFraction={interventionFraction}
        />
      );
    case "intraventricular_tumor":
      return (
        <IntraventricularTumorMesh
          result={result}
          edemaFactor={edemaFactor}
          clippingPlanes={clippingPlanes}
          showLabels={showLabels}
          interventionFraction={interventionFraction}
        />
      );
    case "acoma_aneurysm":
      return (
        <AcomaAneurysmMesh
          result={result}
          edemaFactor={edemaFactor}
          clippingPlanes={clippingPlanes}
          showLabels={showLabels}
          isClipped={isClipped}
        />
      );
    case "moyamoya_vasculopathy":
      return (
        <MoyamoyaVasculopathyMesh
          result={result}
          progression={progression}
          edemaFactor={edemaFactor}
          clippingPlanes={clippingPlanes}
          showLabels={showLabels}
        />
      );
    default:
      return null;
  }
}
