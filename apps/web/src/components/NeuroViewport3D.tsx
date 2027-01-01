"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type {
  AvoidanceStructure,
  BiomechResult,
  MonteCarloResult,
  PathologyHomeostasisResult,
  StructureCategory,
  SurgeryTimelineResult,
  SyntheticPhantom,
  Vec3,
} from "@simforge/sim-core-ts";
import {
  DEFAULT_ANATOMY_CONFIG,
  DEFAULT_ANATOMY_LAYERS,
  DEFAULT_CLIPPING_CONFIG,
  MniAnatomyAtlasMesh,
  type AnatomyConfig,
  type AnatomyLayerVisibility,
  type MniAnatomyLayerVisibility,
  type MniClippingConfig,
} from "@/components/MniAnatomyAtlasMesh";
import { PathologyMesh3D } from "@/components/PathologyMesh3D";
import { SurgicalApproach3D } from "@/components/SurgicalApproach3D";

export {
  DEFAULT_ANATOMY_CONFIG,
  DEFAULT_ANATOMY_LAYERS,
  DEFAULT_CLIPPING_CONFIG,
  type AnatomyConfig,
  type AnatomyLayerVisibility,
  type MniAnatomyLayerVisibility,
  type MniClippingConfig,
};

export type CameraPreset =
  | "anterior"
  | "lateral"
  | "superior"
  | "corridor"
  | "lesion"
  | "approach";
export type SimulationMode = "deterministic" | "stochastic";

export interface NeuroViewport3DHandle {
  captureSnapshot: () => string | null;
}

export interface NeuroViewport3DProps {
  phantom: SyntheticPhantom;
  entryPoint: Vec3;
  targetPoint: Vec3;
  cannulaRadiusMm: number;
  safetyMarginMm: number;
  mode: SimulationMode;
  result: MonteCarloResult | null;
  cameraPreset: CameraPreset;
  cameraResetNonce: number;
  showLabels?: boolean;
  brainShiftVector?: Vec3;
  brainShiftMeanMm?: number;
  anatomyConfig?: AnatomyConfig;
  biomechResult?: BiomechResult | null;
  biomechPhysicsMask?: number;
  showShiftVectors?: boolean;
  showGhostAura?: boolean;
  pathologyResult?: PathologyHomeostasisResult | null;
  pathologyProgression?: number;
  pathologyEdema?: number;
  surgeryTimeline?: SurgeryTimelineResult | null;
  surgeryPhaseIndex?: number;
  showSurgeryOverlay?: boolean;
  surgeryInterventionFraction?: number;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

const CATEGORY_COLORS: Record<StructureCategory, string> = {
  vessel: "#fb7185",
  tract: "#38bdf8",
  ventricle: "#60a5fa",
  skull_boundary: "#64748b",
};

function computeCameraPose(
  preset: CameraPreset,
  entryPoint: Vec3,
  targetPoint: Vec3,
  lesionAnchor?: Vec3 | null,
  surgeryTimeline?: SurgeryTimelineResult | null,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const entryVec = new THREE.Vector3(...entryPoint);
  const targetVec = new THREE.Vector3(...targetPoint);
  const lateralSign = entryVec.x >= 0 ? 1 : -1;

  switch (preset) {
    case "anterior":
      return {
        position: new THREE.Vector3(32 * lateralSign, 48, 268),
        target: new THREE.Vector3(0, 6, -14),
      };
    case "lateral":
      return {
        position: new THREE.Vector3(286 * lateralSign, 36, 18),
        target: new THREE.Vector3(0, 6, -14),
      };
    case "superior":
      return {
        position: new THREE.Vector3(0, 290, 24),
        target: new THREE.Vector3(0, 6, -14),
      };
    case "lesion": {
      const anchor = lesionAnchor
        ? new THREE.Vector3(...lesionAnchor)
        : new THREE.Vector3(0, 0, 0);
      // ~115 mm oblique anterior-superior framing around active lesion anchor
      const obliqueOffset = new THREE.Vector3(41, 39, 100);
      return {
        position: anchor.clone().add(obliqueOffset),
        target: anchor,
      };
    }
    case "approach": {
      if (surgeryTimeline) {
        const flapCenter = new THREE.Vector3(
          ...surgeryTimeline.approach.flapCenterSim3d,
        );
        const flapNormal = new THREE.Vector3(
          ...surgeryTimeline.approach.flapNormal,
        ).normalize();
        const corridorTarget = new THREE.Vector3(
          ...surgeryTimeline.corridorTargetSim3d,
        );
        const mid = flapCenter.clone().lerp(corridorTarget, 0.44);
        const refUp =
          Math.abs(flapNormal.y) > 0.92 ? new THREE.Vector3(0, 0, 1) : UP_AXIS;
        const sideAxis = new THREE.Vector3()
          .crossVectors(refUp, flapNormal)
          .normalize();
        const localUp = new THREE.Vector3()
          .crossVectors(flapNormal, sideAxis)
          .normalize();
        const position = flapCenter
          .clone()
          .addScaledVector(flapNormal, 165)
          .addScaledVector(localUp, 26)
          .addScaledVector(sideAxis, 22);
        return {
          position,
          target: mid,
        };
      }
      return {
        position: new THREE.Vector3(165, 58, 128),
        target: new THREE.Vector3(18, 6, 12),
      };
    }
    case "corridor": {
      const corridorDir = entryVec.clone().sub(targetVec).normalize();
      const sideAxis = new THREE.Vector3()
        .crossVectors(corridorDir, UP_AXIS)
        .normalize();
      if (sideAxis.lengthSq() < 0.01) {
        sideAxis.set(1, 0, 0);
      }
      const mid = entryVec.clone().lerp(targetVec, 0.48);
      const offset = corridorDir
        .clone()
        .multiplyScalar(205)
        .add(sideAxis.multiplyScalar(105 * lateralSign))
        .add(new THREE.Vector3(0, 36, 0));
      return {
        position: mid.clone().add(offset),
        target: mid,
      };
    }
  }
}

function CranialDome({ phantom }: { phantom: SyntheticPhantom }) {
  const { center, radiusMm, minY } = phantom.skullBoundary;

  const { thetaLength, rimY, rimRadius } = useMemo(() => {
    const ratio = Math.max(-0.99, Math.min(0.99, minY / radiusMm));
    const tLen = Math.acos(ratio);
    const rRim = Math.sqrt(Math.max(0, radiusMm * radiusMm - minY * minY));
    return {
      thetaLength: tLen,
      rimY: center[1] + minY,
      rimRadius: rRim,
    };
  }, [center, minY, radiusMm]);

  const rimGeometry = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const segs = 96;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(
        new THREE.Vector3(
          center[0] + Math.cos(a) * rimRadius,
          rimY,
          center[2] + Math.sin(a) * rimRadius,
        ),
      );
    }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [center, rimRadius, rimY]);

  useEffect(() => {
    return () => {
      rimGeometry.dispose();
    };
  }, [rimGeometry]);

  const rimLineObj = useMemo(() => {
    const mat = new THREE.LineBasicMaterial({
      color: "#38bdf8",
      transparent: true,
      opacity: 0.35,
    });
    return new THREE.Line(rimGeometry, mat);
  }, [rimGeometry]);

  useEffect(() => {
    return () => {
      (rimLineObj.material as THREE.Material).dispose();
    };
  }, [rimLineObj]);

  return (
    <group>
      {/* Translucent glass cranial shell */}
      <mesh position={center}>
        <sphereGeometry
          args={[radiusMm, 56, 36, 0, Math.PI * 2, 0, thetaLength]}
        />
        <meshPhysicalMaterial
          color="#94a3b8"
          transparent
          opacity={0.1}
          roughness={0.18}
          metalness={0.05}
          transmission={0}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Subtle geodesic wireframe */}
      <mesh position={center}>
        <sphereGeometry
          args={[radiusMm + 0.25, 24, 14, 0, Math.PI * 2, 0, thetaLength]}
        />
        <meshBasicMaterial
          color="#64748b"
          wireframe
          transparent
          opacity={0.11}
          depthWrite={false}
        />
      </mesh>

      {/* Equatorial cranial base rim */}
      <primitive object={rimLineObj} />

      {/* Reference axial ring below skull base */}
      <mesh
        position={[center[0], rimY - 4, center[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <ringGeometry args={[rimRadius * 0.98, rimRadius * 1.015, 72]} />
        <meshBasicMaterial
          color="#1e293b"
          transparent
          opacity={0.55}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

function AvoidanceStructureMesh({
  structure,
  collisionProb,
  showLabel,
  showGeometry = true,
  labelOffsetY = 0,
}: {
  structure: AvoidanceStructure;
  collisionProb: number;
  showLabel: boolean;
  showGeometry?: boolean;
  labelOffsetY?: number;
}) {
  const baseColor = CATEGORY_COLORS[structure.category] ?? structure.color;
  const isImpacted = collisionProb > 0.01;

  const transform = useMemo(() => {
    if (structure.shape === "sphere") {
      return {
        position: new THREE.Vector3(...structure.center),
        quaternion: new THREE.Quaternion(),
        length: 0,
      };
    }
    const a = new THREE.Vector3(...structure.a);
    const b = new THREE.Vector3(...structure.b);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dir = b.clone().sub(a);
    const length = dir.length();
    const quat = new THREE.Quaternion();
    if (length > 1e-5) {
      quat.setFromUnitVectors(UP_AXIS, dir.normalize());
    }
    return { position: mid, quaternion: quat, length };
  }, [structure]);

  const materialProps = useMemo(() => {
    if (structure.category === "vessel") {
      return {
        color: isImpacted ? "#ff4d6d" : "#fb7185",
        emissive: isImpacted ? "#be123c" : "#4c0519",
        emissiveIntensity: isImpacted ? 0.65 : 0.22,
        roughness: 0.26,
        metalness: 0.1,
        opacity: 0.9,
        transparent: true,
        depthWrite: true,
      };
    }
    if (structure.category === "tract") {
      return {
        color: "#38bdf8",
        emissive: isImpacted ? "#0284c7" : "#082f49",
        emissiveIntensity: isImpacted ? 0.55 : 0.2,
        roughness: 0.35,
        metalness: 0.05,
        opacity: isImpacted ? 0.78 : 0.56,
        transparent: true,
        depthWrite: false,
      };
    }
    if (structure.category === "ventricle") {
      return {
        color: "#60a5fa",
        emissive: isImpacted ? "#2563eb" : "#172554",
        emissiveIntensity: isImpacted ? 0.45 : 0.15,
        roughness: 0.22,
        metalness: 0.05,
        opacity: isImpacted ? 0.46 : 0.28,
        transparent: true,
        depthWrite: false,
      };
    }
    return {
      color: baseColor,
      emissive: "#0f172a",
      emissiveIntensity: 0.1,
      roughness: 0.65,
      metalness: 0.1,
      opacity: 0.32,
      transparent: true,
      depthWrite: false,
    };
  }, [baseColor, isImpacted, structure.category]);

  return (
    <group
      position={transform.position}
      quaternion={transform.quaternion}
    >
      {showGeometry && (
        <mesh>
          {structure.shape === "sphere" ? (
            <sphereGeometry args={[structure.radiusMm, 24, 18]} />
          ) : (
            <capsuleGeometry
              args={[structure.radiusMm, transform.length, 10, 20]}
            />
          )}
          <meshStandardMaterial {...materialProps} />
        </mesh>
      )}

      {showLabel && (
        <Html
          position={[0, labelOffsetY, 0]}
          center
          style={{ pointerEvents: "none" }}
        >
          <div className="whitespace-nowrap rounded border border-slate-700/75 bg-slate-950/88 px-1.5 py-0.5 font-mono text-[9px] leading-tight text-slate-200 shadow-lg backdrop-blur-sm">
            {structure.name.replace(/^Synthetic\s+/i, "")}
            {collisionProb > 0.001 && (
              <span className="ml-1 font-semibold text-rose-400">
                {(collisionProb * 100).toFixed(1)}%
              </span>
            )}
          </div>
        </Html>
      )}
    </group>
  );
}

function TargetBeacon({
  center,
  radiusMm,
  showLabel,
  name,
}: {
  center: Vec3;
  radiusMm: number;
  showLabel: boolean;
  name: string;
}) {
  const haloRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    if (haloRef.current) {
      const pulse = 1 + Math.sin(state.clock.elapsedTime * 2.6) * 0.08;
      haloRef.current.scale.setScalar(pulse);
    }
  });

  return (
    <group position={center}>
      <mesh>
        <sphereGeometry args={[radiusMm, 28, 20]} />
        <meshStandardMaterial
          color="#34d399"
          emissive="#10b981"
          emissiveIntensity={0.65}
          roughness={0.2}
          metalness={0.15}
        />
      </mesh>
      <mesh ref={haloRef}>
        <sphereGeometry args={[radiusMm * 1.48, 24, 18]} />
        <meshBasicMaterial
          color="#fbbf24"
          transparent
          opacity={0.2}
          depthWrite={false}
        />
      </mesh>
      {showLabel && (
        <Html
          position={[0, radiusMm + 5, 0]}
          center
          style={{ pointerEvents: "none" }}
        >
          <div className="whitespace-nowrap rounded border border-emerald-500/50 bg-emerald-950/90 px-1.5 py-0.5 font-mono text-[9px] font-medium leading-tight text-emerald-200 shadow">
            {name}
          </div>
        </Html>
      )}
    </group>
  );
}

function NominalCorridor({
  entryPoint,
  targetPoint,
  cannulaRadiusMm,
  safetyMarginMm,
  mode,
  result,
  brainShiftVector,
  brainShiftMeanMm,
  showLabel,
}: {
  entryPoint: Vec3;
  targetPoint: Vec3;
  cannulaRadiusMm: number;
  safetyMarginMm: number;
  mode: SimulationMode;
  result: MonteCarloResult | null;
  brainShiftVector: Vec3;
  brainShiftMeanMm: number;
  showLabel: boolean;
}) {
  const { midpoint, quaternion, length, entryNormalQuat } = useMemo(() => {
    const e = new THREE.Vector3(...entryPoint);
    const t = new THREE.Vector3(...targetPoint);
    const mid = e.clone().add(t).multiplyScalar(0.5);
    const dir = t.clone().sub(e);
    const len = dir.length();
    const quat = new THREE.Quaternion();
    if (len > 1e-5) {
      quat.setFromUnitVectors(UP_AXIS, dir.normalize());
    }
    const normalDir = e.clone().normalize();
    const normalQuat = new THREE.Quaternion().setFromUnitVectors(
      UP_AXIS,
      normalDir.lengthSq() > 1e-5 ? normalDir : UP_AXIS,
    );
    return {
      midpoint: mid,
      quaternion: quat,
      length: len,
      entryNormalQuat: normalQuat,
    };
  }, [entryPoint, targetPoint]);

  const { coreColor, emissiveColor } = useMemo(() => {
    if (!result) {
      return { coreColor: "#34d399", emissiveColor: "#059669" };
    }
    if (mode === "deterministic") {
      return result.deterministicCollision
        ? { coreColor: "#f43f5e", emissiveColor: "#be123c" }
        : { coreColor: "#10b981", emissiveColor: "#059669" };
    }
    if (result.collisionProbTotal < 0.01) {
      return { coreColor: "#10b981", emissiveColor: "#059669" };
    }
    if (result.collisionProbTotal <= 0.15) {
      return { coreColor: "#f59e0b", emissiveColor: "#b45309" };
    }
    return { coreColor: "#f43f5e", emissiveColor: "#be123c" };
  }, [mode, result]);

  const shiftArrow = useMemo(() => {
    const v = new THREE.Vector3(...brainShiftVector);
    if (v.lengthSq() < 1e-6) v.set(0, -1, 0);
    v.normalize();
    const arrowLen = Math.min(20, Math.max(7, brainShiftMeanMm * 2.4));
    const q = new THREE.Quaternion().setFromUnitVectors(UP_AXIS, v);
    const start = new THREE.Vector3(...targetPoint).add(
      v.clone().multiplyScalar(6),
    );
    const shaftMid = start.clone().add(v.clone().multiplyScalar(arrowLen * 0.5));
    const tipPos = start.clone().add(v.clone().multiplyScalar(arrowLen));
    return { q, arrowLen, shaftMid, tipPos };
  }, [brainShiftMeanMm, brainShiftVector, targetPoint]);

  return (
    <group>
      {/* Nominal straight cannula shaft */}
      <mesh position={midpoint} quaternion={quaternion}>
        <cylinderGeometry
          args={[
            Math.max(0.7, cannulaRadiusMm * 0.65),
            Math.max(0.7, cannulaRadiusMm * 0.65),
            length,
            16,
          ]}
        />
        <meshStandardMaterial
          color={coreColor}
          emissive={emissiveColor}
          emissiveIntensity={0.75}
          roughness={0.2}
          metalness={0.25}
        />
      </mesh>

      {/* Subtle safety margin sleeve in deterministic mode */}
      {mode === "deterministic" && (
        <mesh position={midpoint} quaternion={quaternion}>
          <cylinderGeometry
            args={[
              cannulaRadiusMm + safetyMarginMm,
              cannulaRadiusMm + safetyMarginMm,
              length,
              20,
              1,
              true,
            ]}
          />
          <meshBasicMaterial
            color={coreColor}
            transparent
            opacity={0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Skull entry port marker + targeting ring */}
      <group position={entryPoint} quaternion={entryNormalQuat}>
        <mesh>
          <sphereGeometry args={[2.6, 18, 14]} />
          <meshStandardMaterial
            color={coreColor}
            emissive={emissiveColor}
            emissiveIntensity={0.85}
            roughness={0.2}
          />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[3.8, 5.2, 32]} />
          <meshBasicMaterial
            color={coreColor}
            transparent
            opacity={0.85}
            side={THREE.DoubleSide}
          />
        </mesh>
        {showLabel && (
          <Html
            position={[0, 7, 0]}
            center
            style={{ pointerEvents: "none" }}
          >
            <div className="whitespace-nowrap rounded border border-slate-600/80 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[9px] leading-tight text-slate-100">
              Entry Port
            </div>
          </Html>
        )}
      </group>

      {/* Gravity / Brain-shift direction indicator in stochastic mode */}
      {mode === "stochastic" && brainShiftMeanMm > 0.25 && (
        <group>
          <mesh position={shiftArrow.shaftMid} quaternion={shiftArrow.q}>
            <cylinderGeometry args={[0.38, 0.38, shiftArrow.arrowLen, 8]} />
            <meshBasicMaterial color="#fbbf24" transparent opacity={0.7} />
          </mesh>
          <mesh position={shiftArrow.tipPos} quaternion={shiftArrow.q}>
            <coneGeometry args={[1.4, 3.6, 10]} />
            <meshBasicMaterial color="#fbbf24" transparent opacity={0.85} />
          </mesh>
        </group>
      )}
    </group>
  );
}

function MonteCarloCloud({
  result,
  visible,
}: {
  result: MonteCarloResult | null;
  visible: boolean;
}) {
  const safeGeometry = useMemo(() => new THREE.BufferGeometry(), []);
  const collidingGeometry = useMemo(() => new THREE.BufferGeometry(), []);

  const safeMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        color: "#10b981",
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      }),
    [],
  );

  const collidingMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        color: "#f43f5e",
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    if (!result || !visible) {
      safeGeometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(0), 3),
      );
      collidingGeometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(0), 3),
      );
      safeGeometry.setDrawRange(0, 0);
      collidingGeometry.setDrawRange(0, 0);
      return;
    }

    const safePos = result.safeLinePositions;
    const colPos = result.collidingLinePositions;

    safeGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(safePos, 3),
    );
    safeGeometry.setDrawRange(0, safePos.length / 3);
    safeGeometry.computeBoundingSphere();

    collidingGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(colPos, 3),
    );
    collidingGeometry.setDrawRange(0, colPos.length / 3);
    collidingGeometry.computeBoundingSphere();
  }, [collidingGeometry, result, safeGeometry, visible]);

  useEffect(() => {
    return () => {
      safeGeometry.dispose();
      collidingGeometry.dispose();
      safeMaterial.dispose();
      collidingMaterial.dispose();
    };
  }, [collidingGeometry, collidingMaterial, safeGeometry, safeMaterial]);

  if (!visible || !result) {
    return null;
  }

  return (
    <group>
      <lineSegments
        geometry={safeGeometry}
        material={safeMaterial}
        frustumCulled={false}
      />
      <lineSegments
        geometry={collidingGeometry}
        material={collidingMaterial}
        frustumCulled={false}
        renderOrder={2}
      />
    </group>
  );
}

const BIOMECH_VECTOR_SCALE = 2.2;
const GRAVITY_ARROW_ORIGIN: Vec3 = [-78, 62, 34];
const COLOR_EMERALD = new THREE.Color("#10b981");
const COLOR_AMBER = new THREE.Color("#f59e0b");
const COLOR_ROSE = new THREE.Color("#f43f5e");

function BiomechOverlay3D({
  biomechResult,
}: {
  biomechResult: BiomechResult;
}) {
  const nodeCount = Math.floor(biomechResult.nodeRestPositions.length / 3);

  const lineGeometry = useMemo(() => new THREE.BufferGeometry(), []);
  const lineMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      }),
    [],
  );

  const tipGeometry = useMemo(() => new THREE.SphereGeometry(1.55, 12, 10), []);
  const tipMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#ffffff",
        transparent: true,
        opacity: 0.95,
      }),
    [],
  );
  const tipMeshRef = useRef<THREE.InstancedMesh | null>(null);

  useEffect(() => {
    const positions = new Float32Array(nodeCount * 2 * 3);
    const colors = new Float32Array(nodeCount * 2 * 3);
    const dummy = new THREE.Object3D();

    const rest = biomechResult.nodeRestPositions;
    const disp = biomechResult.nodeDisplacements;

    for (let i = 0; i < nodeCount; i++) {
      const o = i * 3;
      const rx = rest[o] ?? 0;
      const ry = rest[o + 1] ?? 0;
      const rz = rest[o + 2] ?? 0;
      const dx = disp[o] ?? 0;
      const dy = disp[o + 1] ?? 0;
      const dz = disp[o + 2] ?? 0;
      const mag = Math.sqrt(dx * dx + dy * dy + dz * dz);

      const ex = rx + dx * BIOMECH_VECTOR_SCALE;
      const ey = ry + dy * BIOMECH_VECTOR_SCALE;
      const ez = rz + dz * BIOMECH_VECTOR_SCALE;

      const c =
        mag < 2.0 ? COLOR_EMERALD : mag <= 5.0 ? COLOR_AMBER : COLOR_ROSE;

      const vo = i * 6;
      positions[vo] = rx;
      positions[vo + 1] = ry;
      positions[vo + 2] = rz;
      positions[vo + 3] = ex;
      positions[vo + 4] = ey;
      positions[vo + 5] = ez;

      // Subtle dimmer tail at rest node, bright tip color at displaced position
      colors[vo] = c.r * 0.55;
      colors[vo + 1] = c.g * 0.55;
      colors[vo + 2] = c.b * 0.55;
      colors[vo + 3] = c.r;
      colors[vo + 4] = c.g;
      colors[vo + 5] = c.b;

      if (tipMeshRef.current) {
        dummy.position.set(ex, ey, ez);
        const s = mag > 5.0 ? 1.25 : mag >= 2.0 ? 1.05 : 0.85;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        tipMeshRef.current.setMatrixAt(i, dummy.matrix);
        tipMeshRef.current.setColorAt(i, c);
      }
    }

    lineGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3),
    );
    lineGeometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    lineGeometry.setDrawRange(0, nodeCount * 2);
    lineGeometry.computeBoundingSphere();

    if (tipMeshRef.current) {
      tipMeshRef.current.instanceMatrix.needsUpdate = true;
      if (tipMeshRef.current.instanceColor) {
        tipMeshRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [biomechResult, lineGeometry, nodeCount]);

  useEffect(() => {
    return () => {
      lineGeometry.dispose();
      lineMaterial.dispose();
      tipGeometry.dispose();
      tipMaterial.dispose();
    };
  }, [lineGeometry, lineMaterial, tipGeometry, tipMaterial]);

  const gravityArrow = useMemo(() => {
    const g = new THREE.Vector3(...biomechResult.gravityVector);
    if (g.lengthSq() < 1e-6) {
      g.set(0, -1, 0);
    } else {
      g.normalize();
    }
    const quat = new THREE.Quaternion();
    if (g.y < -0.9999) {
      quat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    } else {
      quat.setFromUnitVectors(UP_AXIS, g);
    }
    const shaftLen = 22;
    const origin = new THREE.Vector3(...GRAVITY_ARROW_ORIGIN);
    const shaftMid = origin.clone().add(g.clone().multiplyScalar(shaftLen * 0.5));
    const tipPos = origin.clone().add(g.clone().multiplyScalar(shaftLen + 2.5));
    return { origin, quat, shaftLen, shaftMid, tipPos };
  }, [biomechResult.gravityVector]);

  return (
    <group name="biomech-overlay-3d">
      {/* 36-Node XPBD Displacement Vector Field (2.2x visual amplification) */}
      <lineSegments
        geometry={lineGeometry}
        material={lineMaterial}
        frustumCulled={false}
        renderOrder={6}
      />
      <instancedMesh
        ref={tipMeshRef}
        args={[tipGeometry, tipMaterial, nodeCount]}
        frustumCulled={false}
        renderOrder={7}
      />

      {/* Live 3D Gravity Vector Compass Arrow (Superior-Anterior Cranial Corner) */}
      <group name="biomech-gravity-arrow">
        <mesh position={gravityArrow.origin}>
          <sphereGeometry args={[2.0, 16, 12]} />
          <meshStandardMaterial
            color="#38bdf8"
            emissive="#0284c7"
            emissiveIntensity={0.65}
            roughness={0.2}
          />
        </mesh>
        <mesh position={gravityArrow.origin} rotation={[Math.PI / 2, 0, 0]}>
          <ringGeometry args={[3.4, 4.3, 28]} />
          <meshBasicMaterial
            color="#38bdf8"
            transparent
            opacity={0.45}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        <mesh position={gravityArrow.shaftMid} quaternion={gravityArrow.quat}>
          <cylinderGeometry args={[0.72, 0.72, gravityArrow.shaftLen, 10]} />
          <meshStandardMaterial
            color="#f59e0b"
            emissive="#b45309"
            emissiveIntensity={0.75}
            roughness={0.22}
          />
        </mesh>
        <mesh position={gravityArrow.tipPos} quaternion={gravityArrow.quat}>
          <coneGeometry args={[2.4, 5.8, 14]} />
          <meshStandardMaterial
            color="#fbbf24"
            emissive="#d97706"
            emissiveIntensity={0.85}
            roughness={0.2}
          />
        </mesh>
        <Html
          position={[
            GRAVITY_ARROW_ORIGIN[0],
            GRAVITY_ARROW_ORIGIN[1] + 7,
            GRAVITY_ARROW_ORIGIN[2],
          ]}
          center
          style={{ pointerEvents: "none" }}
        >
          <div className="whitespace-nowrap rounded border border-amber-400/50 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-tight text-amber-200 shadow-lg">
            g [{biomechResult.gravityVector.map((v) => v.toFixed(1)).join(", ")}]
          </div>
        </Html>
      </group>
    </group>
  );
}

function CameraControllerAndSnapshot({
  cameraPreset,
  cameraResetNonce,
  entryPoint,
  targetPoint,
  lesionAnchor,
  surgeryTimeline,
  snapshotFnRef,
}: {
  cameraPreset: CameraPreset;
  cameraResetNonce: number;
  entryPoint: Vec3;
  targetPoint: Vec3;
  lesionAnchor?: Vec3 | null;
  surgeryTimeline?: SurgeryTimelineResult | null;
  snapshotFnRef: React.MutableRefObject<(() => string | null) | null>;
}) {
  const { camera, gl, scene, size } = useThree();
  const isPortrait = size.height > 0 && size.width < size.height;
  const portraitScale =
    isPortrait && size.width > 0
      ? Math.min(1.62, Math.max(1.0, 0.96 / (size.width / size.height)))
      : 1.0;
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const animatingRef = useRef(false);
  const desiredPosRef = useRef(new THREE.Vector3(26, 44, 212));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 10, -14));

  useEffect(() => {
    snapshotFnRef.current = () => {
      try {
        gl.render(scene, camera);
        return gl.domElement.toDataURL("image/png");
      } catch {
        return null;
      }
    };
    return () => {
      snapshotFnRef.current = null;
    };
  }, [camera, gl, scene, snapshotFnRef]);

  useEffect(() => {
    const pose = computeCameraPose(
      cameraPreset,
      entryPoint,
      targetPoint,
      lesionAnchor,
      surgeryTimeline,
    );
    if (portraitScale > 1.01) {
      const offset = pose.position.clone().sub(pose.target).multiplyScalar(portraitScale);
      pose.position.copy(pose.target).add(offset);
    }
    desiredPosRef.current.copy(pose.position);
    desiredTargetRef.current.copy(pose.target);
    animatingRef.current = true;
    // Intentionally trigger smooth transition only on preset/reset/orientation change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraPreset, cameraResetNonce, isPortrait]);

  useFrame((_, delta) => {
    if (!animatingRef.current) return;
    const t = 1 - Math.exp(-Math.min(delta, 0.1) * 7.5);
    camera.position.lerp(desiredPosRef.current, t);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(desiredTargetRef.current, t);
      controlsRef.current.update();
    }
    if (
      camera.position.distanceTo(desiredPosRef.current) < 0.35 &&
      (!controlsRef.current ||
        controlsRef.current.target.distanceTo(desiredTargetRef.current) < 0.35)
    ) {
      camera.position.copy(desiredPosRef.current);
      if (controlsRef.current) {
        controlsRef.current.target.copy(desiredTargetRef.current);
        controlsRef.current.update();
      }
      animatingRef.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      minDistance={45}
      maxDistance={460}
      onStart={() => {
        animatingRef.current = false;
      }}
    />
  );
}

export const NeuroViewport3D = forwardRef<
  NeuroViewport3DHandle,
  NeuroViewport3DProps
>(function NeuroViewport3D(
  {
    phantom,
    entryPoint,
    targetPoint,
    cannulaRadiusMm,
    safetyMarginMm,
    mode,
    result,
    cameraPreset,
    cameraResetNonce,
    showLabels = false,
    brainShiftVector = [0, -1, 0],
    brainShiftMeanMm = 5,
    anatomyConfig,
    biomechResult = null,
    biomechPhysicsMask,
    showShiftVectors = false,
    showGhostAura = true,
    pathologyResult = null,
    pathologyProgression,
    pathologyEdema,
    surgeryTimeline = null,
    surgeryPhaseIndex = 0,
    showSurgeryOverlay = false,
    surgeryInterventionFraction,
  },
  ref,
) {
  const snapshotFnRef = useRef<(() => string | null) | null>(null);
  const resolvedAnatomy = anatomyConfig ?? DEFAULT_ANATOMY_CONFIG;
  const showParametric =
    resolvedAnatomy.showParametricOverlay || !resolvedAnatomy.showMniAtlas;

  // Persistent 3-axis clipping planes synchronized with MniAnatomyAtlasMesh for pathology meshes
  const pathologyClippingPlanes = useMemo(
    () => ({
      sagittal: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 80),
      axial: new THREE.Plane(new THREE.Vector3(0, -1, 0), 90),
      coronal: new THREE.Plane(new THREE.Vector3(0, 0, -1), 80),
    }),
    [],
  );

  const activePathologyClipPlanes = useMemo(() => {
    pathologyClippingPlanes.sagittal.constant = resolvedAnatomy.clipping.sagittalX;
    pathologyClippingPlanes.axial.constant = resolvedAnatomy.clipping.axialZ;
    pathologyClippingPlanes.coronal.constant = resolvedAnatomy.clipping.coronalY;
    return resolvedAnatomy.clipping.enabled
      ? [
          pathologyClippingPlanes.sagittal,
          pathologyClippingPlanes.axial,
          pathologyClippingPlanes.coronal,
        ]
      : [];
  }, [
    pathologyClippingPlanes,
    resolvedAnatomy.clipping.axialZ,
    resolvedAnatomy.clipping.coronalY,
    resolvedAnatomy.clipping.enabled,
    resolvedAnatomy.clipping.sagittalX,
  ]);

  const parenchymalShiftPosition: [number, number, number] =
    biomechResult?.bulkShiftVectorMm
      ? [
          biomechResult.bulkShiftVectorMm[0],
          biomechResult.bulkShiftVectorMm[1],
          biomechResult.bulkShiftVectorMm[2],
        ]
      : [0, 0, 0];

  const activeLesionAnchor: Vec3 | null =
    pathologyResult && pathologyResult.pathologyId !== "none"
      ? pathologyResult.anchorSim3dMm
      : null;

  const isSurgeryActive = Boolean(showSurgeryOverlay && surgeryTimeline);
  const clampedSurgeryPhase = Math.max(
    0,
    Math.min(5, Math.round(surgeryPhaseIndex ?? 0)),
  );
  const effectiveInterventionFraction =
    isSurgeryActive && clampedSurgeryPhase >= 4
      ? Math.max(
          0,
          Math.min(
            1,
            surgeryInterventionFraction ??
              surgeryTimeline?.params.interventionFraction ??
              0,
          ),
        )
      : 0;
  const isAneurysmClipped =
    isSurgeryActive &&
    surgeryTimeline?.params.pathologyId === "acoma_aneurysm" &&
    clampedSurgeryPhase >= 4 &&
    effectiveInterventionFraction >= 0.5;

  const baseVentricularScale = pathologyResult?.ventricularScaleFactor ?? 1.0;
  const effectiveVentricularScaleFactor = useMemo(() => {
    if (
      !isSurgeryActive ||
      clampedSurgeryPhase < 4 ||
      baseVentricularScale <= 1.0
    ) {
      return baseVentricularScale;
    }
    const decompressFrac =
      clampedSurgeryPhase === 4
        ? effectiveInterventionFraction * 0.55
        : effectiveInterventionFraction * 0.85;
    return 1.0 + (baseVentricularScale - 1.0) * (1.0 - decompressFrac);
  }, [
    baseVentricularScale,
    clampedSurgeryPhase,
    effectiveInterventionFraction,
    isSurgeryActive,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      captureSnapshot: () => {
        return snapshotFnRef.current ? snapshotFnRef.current() : null;
      },
    }),
    [],
  );

  return (
    <div className="relative h-full w-full select-none bg-[radial-gradient(ellipse_at_center,_#0f172a_0%,_#050914_70%)]">
      <Canvas
        className="touch-none"
        dpr={[1, 2]}
        camera={{ position: [26, 44, 212], fov: 38, near: 1, far: 1500 }}
        gl={{
          preserveDrawingBuffer: true,
          antialias: true,
          alpha: false,
          powerPreference: "high-performance",
          localClippingEnabled: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
        }}
        onCreated={({ gl }) => {
          gl.localClippingEnabled = true;
        }}
      >
        <color attach="background" args={["#050914"]} />
        <fog attach="fog" args={["#050914", 380, 780]} />

        {/* Studio 3-point anatomical lighting (zero external HDR CDN fetches) */}
        <ambientLight intensity={0.34} color="#e2e8f0" />
        <hemisphereLight args={["#f0f9ff", "#1e293b", 0.72]} />
        {/* Warm key light sculpting gyri, sulci, Sylvian fissure, and cerebellum */}
        <directionalLight
          position={[150, 210, 175]}
          intensity={1.75}
          color="#fff4e6"
        />
        {/* Cool rim light separating cortical contour and dural venous sinuses */}
        <directionalLight
          position={[-175, 95, -165]}
          intensity={0.95}
          color="#7dd3fc"
        />
        {/* Subtle bottom fill illuminating skull base, Circle of Willis & brainstem */}
        <directionalLight
          position={[-40, -155, 95]}
          intensity={0.55}
          color="#a5b4fc"
        />
        <pointLight
          position={[0, 110, -160]}
          intensity={0.4}
          color="#cbd5e1"
        />

        {/* Subtle polar studio floor grid below MNI152 brainstem / skull base */}
        <gridHelper
          args={[240, 24, "#1e293b", "#0f172a"]}
          position={[0, -76, -14]}
        />

        {/* Stage 2 + Stage 3 + Stage 4 + Stage 5: High-Fidelity 16-Layer MNI152 Atlas + Ghost Physics + Live Parenchymal Shift + Hydrocephalus Dilation/Decompression */}
        {resolvedAnatomy.showMniAtlas && (
          <MniAnatomyAtlasMesh
            layers={resolvedAnatomy.layers}
            cortexOpacity={resolvedAnatomy.cortexOpacity}
            clipping={resolvedAnatomy.clipping}
            parenchymalShiftMm={biomechResult?.bulkShiftVectorMm}
            csfEffacementPct={biomechResult?.csfCisternEffacementPct}
            physicsMask={biomechPhysicsMask}
            showGhostAura={showGhostAura}
            ventricularScaleFactor={effectiveVentricularScaleFactor}
          />
        )}

        {/* Stage 4 + Stage 5: 3D Neuropathology Renderer inside mobile parenchyma group (moves naturally with Biomech shift & responds to surgical resection/clipping) */}
        {pathologyResult && pathologyResult.pathologyId !== "none" && (
          <group
            name="pathology-mobile-parenchyma"
            position={parenchymalShiftPosition}
          >
            <PathologyMesh3D
              result={pathologyResult}
              progression={
                pathologyProgression ?? pathologyResult.params.progression
              }
              edemaFactor={pathologyEdema ?? pathologyResult.params.edemaFactor}
              clippingPlanes={activePathologyClipPlanes}
              showLabels={showLabels}
              interventionFraction={effectiveInterventionFraction}
              isClipped={isAneurysmClipped}
            />
          </group>
        )}

        {/* Stage 5: 3D Craniotomy, Durotomy, Microsurgical Corridor, Retractor Blades & Post-Op Pneumocephalus */}
        {isSurgeryActive && surgeryTimeline && (
          <SurgicalApproach3D
            timeline={surgeryTimeline}
            activePhaseIndex={clampedSurgeryPhase}
            pathologyId={surgeryTimeline.params.pathologyId}
            interventionFraction={effectiveInterventionFraction}
            clippingPlanes={activePathologyClipPlanes}
          />
        )}

        {/* Stage 3: Live 36-Node Monro-Kellie XPBD Displacement Vectors & Gravity Compass */}
        {biomechResult && showShiftVectors && (
          <BiomechOverlay3D biomechResult={biomechResult} />
        )}

        {/* Optional Parametric SDF Cranial Dome Overlay */}
        {showParametric && <CranialDome phantom={phantom} />}

        {/* Parametric Avoidance Structures (or label-only markers when MNI atlas is solo) */}
        {(showParametric || showLabels) &&
          phantom.structures.map((structure, sIdx) => {
            const structProb = result?.collisionProbByStructure[structure.id] ?? 0;
            const isCloseUpPreset =
              cameraPreset === "approach" ||
              cameraPreset === "lesion" ||
              cameraPreset === "corridor";
            const showStructLabel =
              showLabels && (!isCloseUpPreset || structProb > 0.005);
            const labelOffsetY = ((sIdx % 3) - 1) * 5.5;
            return (
              <AvoidanceStructureMesh
                key={structure.id}
                structure={structure}
                collisionProb={structProb}
                showLabel={showStructLabel}
                showGeometry={showParametric}
                labelOffsetY={labelOffsetY}
              />
            );
          })}

        {/* Deep Synthetic Target Sphere */}
        <TargetBeacon
          center={targetPoint}
          radiusMm={phantom.target.radiusMm}
          showLabel={showLabels}
          name={phantom.target.name}
        />

        {/* Nominal Planned Trajectory Cannula */}
        <NominalCorridor
          entryPoint={entryPoint}
          targetPoint={targetPoint}
          cannulaRadiusMm={cannulaRadiusMm}
          safetyMarginMm={safetyMarginMm}
          mode={mode}
          result={result}
          brainShiftVector={brainShiftVector}
          brainShiftMeanMm={brainShiftMeanMm}
          showLabel={showLabels}
        />

        {/* 60fps Stochastic Monte Carlo Trajectory Cloud */}
        <MonteCarloCloud result={result} visible={mode === "stochastic"} />

        {/* Smooth camera presets + snapshot bridge */}
        <CameraControllerAndSnapshot
          cameraPreset={cameraPreset}
          cameraResetNonce={cameraResetNonce}
          entryPoint={entryPoint}
          targetPoint={targetPoint}
          lesionAnchor={activeLesionAnchor}
          surgeryTimeline={surgeryTimeline}
          snapshotFnRef={snapshotFnRef}
        />
      </Canvas>

      {/* Subtle in-viewport synthetic phantom watermark for screenshots / Vision context */}
      <div className="pointer-events-none absolute bottom-3 right-3 z-10 hidden rounded-md border border-slate-800/70 bg-slate-950/70 px-2.5 py-1 text-[10px] text-slate-400 backdrop-blur-sm md:block">
        <span className="font-semibold text-slate-200">{phantom.name}</span>
        <span className="mx-1.5 text-slate-600">•</span>
        <span>
          {resolvedAnatomy.showMniAtlas
            ? "MNI152-ICBM2009c + FreeSurfer Research Atlas (Synthetic)"
            : "Synthetic Parametric Phantom (MNI-Inspired Research Atlas)"}
        </span>
      </div>
    </div>
  );
});
