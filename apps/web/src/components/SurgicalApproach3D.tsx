"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type {
  PathologyId,
  SurgeryTimelineResult,
} from "@simforge/sim-core-ts";

export interface SurgicalApproach3DProps {
  timeline: SurgeryTimelineResult;
  activePhaseIndex: number; // 0..5
  pathologyId: PathologyId;
  interventionFraction: number; // 0..1
  clippingPlanes?: THREE.Plane[];
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function quaternionFromUpTo(dir: THREE.Vector3): THREE.Quaternion {
  const unit = dir.clone();
  if (unit.lengthSq() < 1e-10) {
    return new THREE.Quaternion();
  }
  unit.normalize();
  if (unit.y < -0.9999) {
    return new THREE.Quaternion().setFromAxisAngle(X_AXIS, Math.PI);
  }
  return new THREE.Quaternion().setFromUnitVectors(UP_AXIS, unit);
}

function applyClippingPlanes(
  materials: THREE.Material[],
  clippingPlanes?: THREE.Plane[],
): void {
  const activePlanes =
    clippingPlanes && clippingPlanes.length > 0 ? clippingPlanes : [];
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

/**
 * Builds a single curved pearlescent dural leaflet petal hinged at the craniotomy rim
 * along local +X (radius R) and folding outward & slightly superiorly (+Y) to depict
 * a cruciate durotomy opening.
 */
function buildDuralLeafletGeometry(radiusMm: number): THREE.BufferGeometry {
  const arcHalf = Math.PI * 0.21;
  const uSegs = 10;
  const vSegs = 8;
  const petalLen = Math.max(5.5, radiusMm * 0.58);

  const positions: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs; // 0 = hinge on rim, 1 = peeled-back dural tip
    // Taper width toward the cruciate triangular tip
    const halfAngle = arcHalf * (1 - 0.84 * Math.pow(v, 1.15));
    // Curve gently outward and upward away from cortex
    const radialOut = radiusMm * 0.92 + petalLen * (v * 0.72 + 0.14 * v * v);
    const liftY = 0.4 + petalLen * Math.sin(v * Math.PI * 0.52) * 0.62;

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = (iu / uSegs) * 2 - 1; // -1..1 across petal arc
      const angle = u * halfAngle;
      const x = Math.cos(angle) * radialOut;
      const z = Math.sin(angle) * radialOut;
      // Subtle transverse curl along petal edges
      const curlY = liftY + (1 - u * u) * 0.65 * v;
      positions.push(x, curlY, z);
    }
  }

  const rowStride = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * rowStride + iu;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Stage 5 3D Craniotomy, Durotomy, Microsurgical Corridor, Retractor Blades,
 * Pathology-Specific Intervention Visuals (AComA Clip / STA-MCA Bypass Graft),
 * and Post-Op Pneumocephalus Pocket.
 */
export function SurgicalApproach3D({
  timeline,
  activePhaseIndex,
  pathologyId,
  interventionFraction,
  clippingPlanes,
}: SurgicalApproach3DProps) {
  const phaseIdx = clamp(Math.round(activePhaseIndex), 0, 5);
  const activePhase = timeline.phases[phaseIdx] ?? timeline.phases[0];
  const clampedIntervention = clamp(interventionFraction, 0, 1);

  const flapCenter = timeline.approach.flapCenterSim3d;
  const flapNormal = timeline.approach.flapNormal;
  const flapRadiusMm = timeline.approach.flapRadiusMm;
  const corridorTarget = timeline.corridorTargetSim3d;

  const isPreOp = phaseIdx === 0;
  const isLifted = phaseIdx >= 1 && phaseIdx <= 4;
  const isDuraOpen = phaseIdx >= 2 && phaseIdx <= 4;
  const isRetracting = phaseIdx >= 3 && phaseIdx <= 4;
  const isInterventionActive = phaseIdx >= 4 && clampedIntervention >= 0.4;
  const isPostOp = phaseIdx === 5;

  // Local group quaternion aligning local +Y with outward cranial flapNormal
  const flapQuaternion = useMemo(() => {
    const n = new THREE.Vector3(flapNormal[0], flapNormal[1], flapNormal[2]);
    return quaternionFromUpTo(n);
  }, [flapNormal]);

  // Corridor transform connecting flapCenterSim3d -> corridorTargetSim3d
  const corridorTransform = useMemo(() => {
    const start = new THREE.Vector3(flapCenter[0], flapCenter[1], flapCenter[2]);
    const end = new THREE.Vector3(
      corridorTarget[0],
      corridorTarget[1],
      corridorTarget[2],
    );
    const diff = end.clone().sub(start);
    const length = Math.max(4, diff.length());
    const midpoint = start.clone().lerp(end, 0.5);
    const quaternion = quaternionFromUpTo(diff);
    return { midpoint, quaternion, length };
  }, [corridorTarget, flapCenter]);

  const corridorOuterRadius = Math.max(
    3.2,
    activePhase.corridorWorkingWidthMm * 0.42,
  );
  const corridorInnerRadius = Math.max(1.8, corridorOuterRadius * 0.42);

  // Materials (memoized once, updated cleanly via effects & disposed on unmount)
  const materials = useMemo(() => {
    return {
      ringMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#38bdf8"),
        emissive: new THREE.Color("#0284c7"),
        emissiveIntensity: 0.75,
        roughness: 0.24,
        metalness: 0.2,
        clearcoat: 0.6,
        transparent: true,
        opacity: 0.9,
      }),
      boneFlapMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#e7e2d3"),
        emissive: new THREE.Color("#334155"),
        emissiveIntensity: 0.14,
        roughness: 0.48,
        metalness: 0.04,
        clearcoat: 0.18,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
      }),
      strutLineMat: new THREE.LineDashedMaterial({
        color: new THREE.Color("#38bdf8"),
        dashSize: 2.1,
        gapSize: 1.4,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
      titaniumPlateMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#cbd5e1"),
        emissive: new THREE.Color("#475569"),
        emissiveIntensity: 0.22,
        roughness: 0.22,
        metalness: 0.9,
      }),
      screwDotMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#94a3b8"),
        roughness: 0.2,
        metalness: 0.95,
      }),
      duralPetalMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#e2e8f0"),
        emissive: new THREE.Color("#64748b"),
        emissiveIntensity: 0.18,
        roughness: 0.34,
        metalness: 0.06,
        clearcoat: 0.52,
        clearcoatRoughness: 0.2,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      corridorMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#34d399"),
        emissive: new THREE.Color("#059669"),
        emissiveIntensity: 0.35,
        roughness: 0.25,
        metalness: 0.05,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      retractorMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#94a3b8"),
        emissive: new THREE.Color("#0369a1"),
        emissiveIntensity: 0.32,
        roughness: 0.2,
        metalness: 0.88,
        side: THREE.DoubleSide,
      }),
      retractorTrimMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#38bdf8"),
        emissive: new THREE.Color("#0ea5e9"),
        emissiveIntensity: 0.65,
        roughness: 0.22,
        metalness: 0.78,
      }),
      clipMetalMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#e2e8f0"),
        emissive: new THREE.Color("#38bdf8"),
        emissiveIntensity: 0.24,
        roughness: 0.16,
        metalness: 0.95,
      }),
      bypassGraftMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#10b981"),
        emissive: new THREE.Color("#f43f5e"),
        emissiveIntensity: 0.48,
        roughness: 0.2,
        metalness: 0.08,
        clearcoat: 0.82,
        clearcoatRoughness: 0.12,
      }),
      bypassCuffMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color("#34d399"),
        emissive: new THREE.Color("#059669"),
        emissiveIntensity: 0.72,
        roughness: 0.25,
        metalness: 0.35,
      }),
      pneumoMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#fcd34d"),
        emissive: new THREE.Color("#d97706"),
        emissiveIntensity: 0.25,
        roughness: 0.24,
        metalness: 0.0,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    };
  }, []);

  // Update dynamic material colors / opacities per surgical phase & ischemia risk
  useEffect(() => {
    if (isPreOp) {
      materials.ringMat.color.set("#94a3b8");
      materials.ringMat.emissive.set("#475569");
      materials.ringMat.emissiveIntensity = 0.28;
      materials.ringMat.opacity = 0.58;
      materials.boneFlapMat.opacity = 0.32;
      materials.boneFlapMat.emissive.set("#334155");
      materials.boneFlapMat.emissiveIntensity = 0.16;
    } else if (isPostOp) {
      materials.ringMat.color.set("#34d399");
      materials.ringMat.emissive.set("#059669");
      materials.ringMat.emissiveIntensity = 0.52;
      materials.ringMat.opacity = 0.85;
      materials.boneFlapMat.opacity = 0.72;
      materials.boneFlapMat.emissive.set("#1e293b");
      materials.boneFlapMat.emissiveIntensity = 0.08;
    } else {
      materials.ringMat.color.set("#38bdf8");
      materials.ringMat.emissive.set("#0ea5e9");
      materials.ringMat.emissiveIntensity = 0.82;
      materials.ringMat.opacity = 0.94;
      materials.boneFlapMat.opacity = 0.48;
      materials.boneFlapMat.emissive.set("#0c4a6e");
      materials.boneFlapMat.emissiveIntensity = 0.14;
    }

    // Color-code microsurgical corridor by cortical ischemia risk
    const isch = activePhase.corticalIschemiaRiskPct;
    if (isch < 15) {
      materials.corridorMat.color.set("#34d399");
      materials.corridorMat.emissive.set("#059669");
    } else if (isch <= 40) {
      materials.corridorMat.color.set("#fbbf24");
      materials.corridorMat.emissive.set("#b45309");
    } else {
      materials.corridorMat.color.set("#fb7185");
      materials.corridorMat.emissive.set("#be123c");
    }
    materials.corridorMat.opacity = phaseIdx === 2 ? 0.14 : 0.22;
  }, [activePhase.corticalIschemiaRiskPct, isPostOp, isPreOp, materials, phaseIdx]);

  // Synchronize 3-axis stereotactic clipping planes across all surgical materials
  useEffect(() => {
    applyClippingPlanes(Object.values(materials), clippingPlanes);
  }, [clippingPlanes, materials]);

  // Geometries built procedurally (explicitly disposed on change/unmount)
  const osteotomyRingGeo = useMemo(
    () => new THREE.TorusGeometry(flapRadiusMm, 1.1, 16, 64),
    [flapRadiusMm],
  );

  const boneFlapGeo = useMemo(
    () =>
      new THREE.CylinderGeometry(
        flapRadiusMm * 0.94,
        flapRadiusMm * 0.94,
        3.2,
        48,
      ),
    [flapRadiusMm],
  );

  const duralLeafletGeo = useMemo(
    () => buildDuralLeafletGeometry(flapRadiusMm),
    [flapRadiusMm],
  );

  const liftStrutLines = useMemo(() => {
    const r = flapRadiusMm * 0.88;
    const angles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
    return angles.map((angle) => {
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, 0.2, z),
        new THREE.Vector3(x, 14.4, z),
      ]);
      const line = new THREE.Line(geo, materials.strutLineMat);
      line.computeLineDistances();
      return { geo, line };
    });
  }, [flapRadiusMm, materials.strutLineMat]);

  const plateGeo = useMemo(
    () => new THREE.CylinderGeometry(2.6, 2.6, 0.55, 18),
    [],
  );
  const screwGeo = useMemo(
    () => new THREE.CylinderGeometry(0.65, 0.65, 0.8, 12),
    [],
  );

  const corridorGeo = useMemo(
    () =>
      new THREE.CylinderGeometry(
        corridorInnerRadius,
        corridorOuterRadius,
        corridorTransform.length,
        32,
        1,
        true,
      ),
    [corridorInnerRadius, corridorOuterRadius, corridorTransform.length],
  );

  const retractorBladeGeo = useMemo(() => {
    const bladeLen = Math.max(12, corridorTransform.length * 0.78);
    return new THREE.BoxGeometry(0.85, bladeLen, 5.2);
  }, [corridorTransform.length]);

  const retractorTipGeo = useMemo(() => new THREE.BoxGeometry(0.95, 2.2, 5.4), []);
  const retractorArmGeo = useMemo(() => new THREE.BoxGeometry(1.1, 14.0, 2.4), []);

  // AComA Titanium Aneurysm Clip geometries
  const clipBladeGeo = useMemo(() => new THREE.BoxGeometry(0.55, 0.85, 7.6), []);
  const clipSpringGeo = useMemo(
    () => new THREE.TorusGeometry(1.65, 0.42, 12, 24),
    [],
  );
  const clipShankGeo = useMemo(() => new THREE.BoxGeometry(0.55, 0.75, 3.6), []);

  // Moyamoya STA-MCA Bypass Anastomosis Graft Tube sweeping from craniotomy window to right MCA M2/M3 [48, 8, -2]
  const bypassGraftGeo = useMemo(() => {
    const nVec = new THREE.Vector3(
      flapNormal[0],
      flapNormal[1],
      flapNormal[2],
    ).normalize();
    const entryWindow = new THREE.Vector3(
      flapCenter[0],
      flapCenter[1],
      flapCenter[2],
    );
    const scalpDonor = entryWindow.clone().addScaledVector(nVec, 10.0);
    const corticalEntry = entryWindow.clone().addScaledVector(nVec, -2.5);
    const recipient = new THREE.Vector3(48, 8, -2);
    const midArch = corticalEntry
      .clone()
      .lerp(recipient, 0.5)
      .add(new THREE.Vector3(4.5, 4.2, 1.5));

    const curve = new THREE.CatmullRomCurve3([
      scalpDonor,
      corticalEntry,
      midArch,
      recipient,
    ]);
    return new THREE.TubeGeometry(curve, 36, 1.25, 14, false);
  }, [flapCenter, flapNormal]);

  const bypassCuffGeo = useMemo(
    () => new THREE.TorusGeometry(1.75, 0.36, 12, 24),
    [],
  );

  const pneumoSphereGeo = useMemo(
    () => new THREE.SphereGeometry(1, 28, 20),
    [],
  );

  // Dispose geometries cleanly on dependency change / unmount
  useEffect(() => () => osteotomyRingGeo.dispose(), [osteotomyRingGeo]);
  useEffect(() => () => boneFlapGeo.dispose(), [boneFlapGeo]);
  useEffect(() => () => duralLeafletGeo.dispose(), [duralLeafletGeo]);
  useEffect(() => {
    return () => {
      for (const s of liftStrutLines) {
        s.geo.dispose();
      }
    };
  }, [liftStrutLines]);
  useEffect(() => () => corridorGeo.dispose(), [corridorGeo]);
  useEffect(() => () => retractorBladeGeo.dispose(), [retractorBladeGeo]);
  useEffect(() => () => bypassGraftGeo.dispose(), [bypassGraftGeo]);

  useEffect(() => {
    return () => {
      plateGeo.dispose();
      screwGeo.dispose();
      retractorTipGeo.dispose();
      retractorArmGeo.dispose();
      clipBladeGeo.dispose();
      clipSpringGeo.dispose();
      clipShankGeo.dispose();
      bypassCuffGeo.dispose();
      pneumoSphereGeo.dispose();
      for (const mat of Object.values(materials)) {
        mat.dispose();
      }
    };
  }, [
    bypassCuffGeo,
    clipBladeGeo,
    clipShankGeo,
    clipSpringGeo,
    materials,
    plateGeo,
    pneumoSphereGeo,
    retractorArmGeo,
    retractorTipGeo,
    screwGeo,
  ]);

  // 3 titanium fixation plates spaced at 120° around post-op reseated bone flap
  const fixationPlatePositions = useMemo(() => {
    const r = flapRadiusMm * 0.97;
    return [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map((angle) => ({
      x: Math.cos(angle) * r,
      z: Math.sin(angle) * r,
      angle,
    }));
  }, [flapRadiusMm]);

  // Retractor blade geometric positioning inside corridor local space
  const bladeLen = Math.max(12, corridorTransform.length * 0.78);
  const bladeOffsetX = Math.max(2.6, (corridorOuterRadius + corridorInnerRadius) * 0.46);
  const bladeCenterY = -corridorTransform.length * 0.5 + bladeLen * 0.46;
  const bladeTilt = Math.atan2(
    Math.max(0.5, corridorOuterRadius - corridorInnerRadius),
    corridorTransform.length,
  );

  // Post-op pneumocephalus scale smoothly driven by cbrt(pneumocephalusMl)
  const showPneumocephalus = isPostOp && activePhase.pneumocephalusMl > 1.2;
  const pneumoCbrt = Math.cbrt(Math.max(0, activePhase.pneumocephalusMl));
  const pneumoScale: [number, number, number] = [
    pneumoCbrt * 5.2,
    pneumoCbrt * 2.1,
    pneumoCbrt * 4.0,
  ];

  const boneFlapOffsetY = isLifted ? 16.0 : 0.0;

  // Clip orientation pointing back toward right pterional corridor from AComA neck [0.2, -9.8, 14.3]
  const acomaClipQuat = useMemo(() => {
    const q = new THREE.Quaternion();
    q.setFromEuler(new THREE.Euler(0.18, -0.78, 0.24));
    return q;
  }, []);

  return (
    <group name="surgical-approach-3d">
      {/* 1. Craniotomy Aperture, Bone Flap Disc, Fixation Plates & Durotomy Leaflets */}
      <group
        name="craniotomy-flap-group"
        position={flapCenter}
        quaternion={flapQuaternion}
      >
        {/* Craniotomy Osteotomy Aperture Ring */}
        <mesh
          geometry={osteotomyRingGeo}
          material={materials.ringMat}
          rotation={[Math.PI / 2, 0, 0]}
          renderOrder={5}
        />

        {/* Pale Bone Flap Disc (seated in 0/5, lifted +16mm outward along flapNormal in 1..4) */}
        <mesh
          geometry={boneFlapGeo}
          material={materials.boneFlapMat}
          position={[0, boneFlapOffsetY, 0]}
          renderOrder={4}
        />

        {/* Dashed osteotomy lift guide struts during phases 1..4 */}
        {isLifted &&
          liftStrutLines.map((s, idx) => (
            <primitive key={idx} object={s.line} />
          ))}

        {/* 3 Metallic Titanium Cranial Fixation Plates on reseated bone flap in phase 5 */}
        {isPostOp &&
          fixationPlatePositions.map((p, idx) => (
            <group key={idx} position={[p.x, 1.85, p.z]}>
              <mesh
                geometry={plateGeo}
                material={materials.titaniumPlateMat}
                renderOrder={6}
              />
              <mesh
                geometry={screwGeo}
                material={materials.screwDotMat}
                position={[0.85, 0.12, 0]}
                renderOrder={7}
              />
              <mesh
                geometry={screwGeo}
                material={materials.screwDotMat}
                position={[-0.85, 0.12, 0]}
                renderOrder={7}
              />
            </group>
          ))}

        {/* 4 Curved Pearlescent Durotomy Leaflets hinged outward during phases 2..4 */}
        {isDuraOpen &&
          [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5].map((rotY, idx) => (
            <mesh
              key={idx}
              geometry={duralLeafletGeo}
              material={materials.duralPetalMat}
              rotation={[0, rotY, 0]}
              renderOrder={5}
            />
          ))}
      </group>

      {/* 2. Microsurgical Working Corridor & Flanking Retractor Spatula Blades (phases 2..4) */}
      {isDuraOpen && (
        <group
          name="microsurgical-corridor-group"
          position={corridorTransform.midpoint}
          quaternion={corridorTransform.quaternion}
        >
          {/* Tapered translucent ischemia-colored working corridor */}
          <mesh
            geometry={corridorGeo}
            material={materials.corridorMat}
            renderOrder={4}
          />

          {/* Two sleek metallic microsurgical retractor spatula blades in phases 3..4 */}
          {isRetracting &&
            ([-1, 1] as const).map((side) => (
              <group
                key={side}
                position={[side * bladeOffsetX, bladeCenterY, 0]}
                rotation={[0, 0, side * bladeTilt]}
              >
                <mesh
                  geometry={retractorBladeGeo}
                  material={materials.retractorMat}
                  renderOrder={6}
                />
                {/* Glowing cyan-metallic deep spatula tip */}
                <mesh
                  geometry={retractorTipGeo}
                  material={materials.retractorTrimMat}
                  position={[0, bladeLen * 0.5 - 0.6, 0]}
                  renderOrder={7}
                />
                {/* Proximal angled retractor handle arm emerging out of craniotomy */}
                <mesh
                  geometry={retractorArmGeo}
                  material={materials.retractorMat}
                  position={[side * 4.2, -bladeLen * 0.5 - 5.2, 0]}
                  rotation={[0, 0, -side * 0.52]}
                  renderOrder={6}
                />
              </group>
            ))}
        </group>
      )}

      {/* 3A. Pathology-Specific Intervention: Titanium Aneurysm Clip at AComA Neck [0.2, -9.8, 14.3] */}
      {isInterventionActive && pathologyId === "acoma_aneurysm" && (
        <group
          name="acoma-titanium-clip"
          position={[0.2, -9.8, 14.3]}
          quaternion={acomaClipQuat}
        >
          {/* Twin parallel clamping scissor blades across the aneurysm neck */}
          <mesh
            geometry={clipBladeGeo}
            material={materials.clipMetalMat}
            position={[0.62, 0, -1.6]}
            renderOrder={8}
          />
          <mesh
            geometry={clipBladeGeo}
            material={materials.clipMetalMat}
            position={[-0.62, 0, -1.6]}
            renderOrder={8}
          />
          {/* Crossed fulcrum shanks */}
          <mesh
            geometry={clipShankGeo}
            material={materials.clipMetalMat}
            position={[0.35, 0, 2.8]}
            rotation={[0, -0.26, 0]}
            renderOrder={8}
          />
          <mesh
            geometry={clipShankGeo}
            material={materials.clipMetalMat}
            position={[-0.35, 0, 2.8]}
            rotation={[0, 0.26, 0]}
            renderOrder={8}
          />
          {/* Coiled titanium spring head */}
          <mesh
            geometry={clipSpringGeo}
            material={materials.retractorTrimMat}
            position={[0, 0, 5.2]}
            rotation={[Math.PI / 2, 0, 0]}
            renderOrder={8}
          />
        </group>
      )}

      {/* 3B. Pathology-Specific Intervention: STA-MCA Bypass Anastomosis Graft Tube */}
      {isInterventionActive && pathologyId === "moyamoya_vasculopathy" && (
        <group name="moyamoya-sta-mca-bypass">
          <mesh
            geometry={bypassGraftGeo}
            material={materials.bypassGraftMat}
            renderOrder={7}
          />
          {/* Microsuture anastomosis cuff at right cortical MCA M2/M3 [48, 8, -2] */}
          <mesh
            geometry={bypassCuffGeo}
            material={materials.bypassCuffMat}
            position={[48, 8, -2]}
            rotation={[0.4, 0.9, 0]}
            renderOrder={8}
          />
        </group>
      )}

      {/* 4. Post-Op Subdural Pneumocephalus Air Pocket under superior frontal vertex [0, 68, 22] */}
      {showPneumocephalus && (
        <mesh
          name="postop-pneumocephalus-pocket"
          geometry={pneumoSphereGeo}
          material={materials.pneumoMat}
          position={[0, 68, 22]}
          scale={pneumoScale}
          renderOrder={5}
        />
      )}
    </group>
  );
}
