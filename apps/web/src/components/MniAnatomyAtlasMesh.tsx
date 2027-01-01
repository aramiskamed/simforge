"use client";

import { Component, Suspense, useEffect, useMemo, type ReactNode } from "react";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";

export const MNI152_GLB_URL = "/anatomy/mni152_brain_atlas.glb";

export type MniLayerNodeName =
  | "cortex_left"
  | "cortex_right"
  | "cerebellum"
  | "brainstem"
  | "ventricles"
  | "thalamus"
  | "deep_nuclei"
  | "white_matter_tracts"
  | "vessels_arterial"
  | "vessels_venous"
  | "skull_inner_vault"
  | "skull_outer_contour";

export interface MniAnatomyLayerVisibility {
  cortexLeft: boolean;
  cortexRight: boolean;
  cerebellum: boolean;
  brainstem: boolean;
  ventricles: boolean;
  thalamus: boolean;
  deepNuclei: boolean;
  tracts: boolean;
  arteries: boolean;
  veins: boolean;
  skullInner: boolean;
  skullOuter: boolean;
}

export interface MniClippingConfig {
  enabled: boolean;
  /** MNI_X (Right +, Left -) in [-80, 80] mm — maps to Sim3D X */
  sagittalX: number;
  /** MNI_Z (Superior +, Inferior -) in [-70, 90] mm — maps to Sim3D Y */
  axialZ: number;
  /** MNI_Y (Anterior +, Posterior -) in [-110, 80] mm — maps to Sim3D Z */
  coronalY: number;
}

export interface AnatomyConfig {
  showMniAtlas: boolean;
  showParametricOverlay: boolean;
  layers: MniAnatomyLayerVisibility;
  cortexOpacity: number;
  clipping: MniClippingConfig;
}

export const DEFAULT_ANATOMY_LAYERS: MniAnatomyLayerVisibility = {
  cortexLeft: true,
  cortexRight: true,
  cerebellum: true,
  brainstem: true,
  ventricles: true,
  thalamus: true,
  deepNuclei: true,
  tracts: true,
  arteries: true,
  veins: true,
  skullInner: true,
  skullOuter: false,
};

export const DEFAULT_CLIPPING_CONFIG: MniClippingConfig = {
  enabled: false,
  sagittalX: 80,
  axialZ: 90,
  coronalY: 80,
};

export const DEFAULT_ANATOMY_CONFIG: AnatomyConfig = {
  showMniAtlas: true,
  showParametricOverlay: false,
  layers: { ...DEFAULT_ANATOMY_LAYERS },
  cortexOpacity: 0.36,
  clipping: { ...DEFAULT_CLIPPING_CONFIG },
};

export interface MniAnatomyAtlasMeshProps {
  layers: MniAnatomyLayerVisibility;
  cortexOpacity: number;
  clipping: MniClippingConfig;
}

const NODE_TO_VISIBILITY_KEY: Record<
  MniLayerNodeName,
  keyof MniAnatomyLayerVisibility
> = {
  cortex_left: "cortexLeft",
  cortex_right: "cortexRight",
  cerebellum: "cerebellum",
  brainstem: "brainstem",
  ventricles: "ventricles",
  thalamus: "thalamus",
  deep_nuclei: "deepNuclei",
  white_matter_tracts: "tracts",
  vessels_arterial: "arteries",
  vessels_venous: "veins",
  skull_inner_vault: "skullInner",
  skull_outer_contour: "skullOuter",
};

const ORDERED_NODES: MniLayerNodeName[] = [
  "brainstem",
  "cerebellum",
  "thalamus",
  "deep_nuclei",
  "white_matter_tracts",
  "vessels_arterial",
  "vessels_venous",
  "ventricles",
  "cortex_left",
  "cortex_right",
  "skull_inner_vault",
  "skull_outer_contour",
];

function createLayerMaterials(): Record<
  MniLayerNodeName,
  THREE.MeshPhysicalMaterial
> {
  const makeCortexMaterial = () =>
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#ffffff"),
      vertexColors: true,
      roughness: 0.45,
      metalness: 0.02,
      clearcoat: 0.25,
      clearcoatRoughness: 0.32,
      opacity: 0.36,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });

  return {
    cortex_left: makeCortexMaterial(),
    cortex_right: makeCortexMaterial(),
    cerebellum: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#c89690"),
      vertexColors: false,
      roughness: 0.62,
      metalness: 0.02,
      clearcoat: 0.12,
      clearcoatRoughness: 0.45,
      side: THREE.FrontSide,
    }),
    brainstem: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#d6b49c"),
      vertexColors: false,
      roughness: 0.55,
      metalness: 0.02,
      clearcoat: 0.18,
      clearcoatRoughness: 0.38,
      side: THREE.FrontSide,
    }),
    ventricles: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#38bdf8"),
      emissive: new THREE.Color("#0369a1"),
      emissiveIntensity: 0.2,
      vertexColors: false,
      opacity: 0.68,
      roughness: 0.18,
      metalness: 0.02,
      clearcoat: 0.7,
      clearcoatRoughness: 0.12,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
    thalamus: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#a78bfa"),
      emissive: new THREE.Color("#2e1065"),
      emissiveIntensity: 0.12,
      vertexColors: false,
      roughness: 0.45,
      metalness: 0.03,
      clearcoat: 0.15,
      opacity: 0.85,
      transparent: true,
      depthWrite: true,
      side: THREE.FrontSide,
    }),
    deep_nuclei: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#818cf8"),
      emissive: new THREE.Color("#1e1b4b"),
      emissiveIntensity: 0.12,
      vertexColors: false,
      roughness: 0.48,
      metalness: 0.03,
      clearcoat: 0.15,
      opacity: 0.8,
      transparent: true,
      depthWrite: true,
      side: THREE.FrontSide,
    }),
    white_matter_tracts: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#f59e0b"),
      emissive: new THREE.Color("#451a03"),
      emissiveIntensity: 0.18,
      vertexColors: false,
      roughness: 0.35,
      metalness: 0.04,
      clearcoat: 0.3,
      clearcoatRoughness: 0.25,
      side: THREE.FrontSide,
    }),
    vessels_arterial: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#e11d48"),
      emissive: new THREE.Color("#3b0714"),
      emissiveIntensity: 0.35,
      vertexColors: false,
      roughness: 0.22,
      metalness: 0.06,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      side: THREE.FrontSide,
    }),
    vessels_venous: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#2563eb"),
      emissive: new THREE.Color("#0c1f4a"),
      emissiveIntensity: 0.3,
      vertexColors: false,
      roughness: 0.26,
      metalness: 0.06,
      clearcoat: 0.75,
      clearcoatRoughness: 0.15,
      side: THREE.FrontSide,
    }),
    skull_inner_vault: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#cbd5e1"),
      vertexColors: false,
      opacity: 0.13,
      roughness: 0.25,
      metalness: 0.04,
      clearcoat: 0.35,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    skull_outer_contour: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#94a3b8"),
      vertexColors: false,
      opacity: 0.08,
      roughness: 0.5,
      wireframe: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  };
}

class AtlasErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

function MniAnatomyAtlasContent({
  layers,
  cortexOpacity,
  clipping,
}: MniAnatomyAtlasMeshProps) {
  const gltf = useGLTF(MNI152_GLB_URL);

  // Extract geometries for all 12 named anatomical layers and ensure smooth vertex normals
  const geometries = useMemo(() => {
    const map: Partial<Record<MniLayerNodeName, THREE.BufferGeometry>> = {};
    const collect = (obj: THREE.Object3D) => {
      if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.BufferGeometry) {
        const key = obj.name as MniLayerNodeName;
        if (key in NODE_TO_VISIBILITY_KEY) {
          if (!obj.geometry.attributes.normal) {
            obj.geometry.computeVertexNormals();
          }
          map[key] = obj.geometry;
        }
      }
      for (const child of obj.children) {
        collect(child);
      }
    };

    if (gltf.scene) {
      collect(gltf.scene);
    }
    if (gltf.nodes) {
      for (const name of ORDERED_NODES) {
        if (!map[name]) {
          const candidate = gltf.nodes[name];
          if (
            candidate instanceof THREE.Mesh &&
            candidate.geometry instanceof THREE.BufferGeometry
          ) {
            if (!candidate.geometry.attributes.normal) {
              candidate.geometry.computeVertexNormals();
            }
            map[name] = candidate.geometry;
          }
        }
      }
    }
    return map;
  }, [gltf]);

  // Create isolated studio PBR materials owned by this component instance
  const materials = useMemo(() => createLayerMaterials(), []);

  // Persistent 3-axis clipping planes updated smoothly without reallocating
  const clippingPlanes = useMemo(
    () => ({
      sagittal: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 80),
      axial: new THREE.Plane(new THREE.Vector3(0, -1, 0), 90),
      coronal: new THREE.Plane(new THREE.Vector3(0, 0, -1), 80),
    }),
    [],
  );

  // Dispose owned PBR materials cleanly on unmount
  useEffect(() => {
    return () => {
      for (const mat of Object.values(materials)) {
        mat.dispose();
      }
    };
  }, [materials]);

  // Update cortex opacity & solid/translucent PBR state cleanly
  useEffect(() => {
    const clampedOpacity = Math.max(0, Math.min(1, cortexOpacity));
    const isSolidCortex = clampedOpacity >= 0.92;

    for (const key of ["cortex_left", "cortex_right"] as const) {
      const mat = materials[key];
      const nextTransparent = !isSolidCortex;
      const nextSide =
        isSolidCortex && clipping.enabled ? THREE.DoubleSide : THREE.FrontSide;
      const needsRecompile =
        mat.transparent !== nextTransparent || mat.side !== nextSide;

      mat.opacity = isSolidCortex ? 1.0 : clampedOpacity;
      mat.transparent = nextTransparent;
      mat.depthWrite = isSolidCortex;
      mat.clearcoat = isSolidCortex ? 0.2 : 0.25;
      mat.roughness = isSolidCortex ? 0.48 : 0.45;
      mat.side = nextSide;

      if (needsRecompile) {
        mat.needsUpdate = true;
      }
    }
  }, [clipping.enabled, cortexOpacity, materials]);

  // Synchronize 3-axis stereotactic clipping planes across all 12 layer materials
  useEffect(() => {
    clippingPlanes.sagittal.constant = clipping.sagittalX;
    clippingPlanes.axial.constant = clipping.axialZ;
    clippingPlanes.coronal.constant = clipping.coronalY;

    const activePlanes = clipping.enabled
      ? [clippingPlanes.sagittal, clippingPlanes.axial, clippingPlanes.coronal]
      : [];

    for (const name of ORDERED_NODES) {
      const mat = materials[name];
      const hadPlanes = (mat.clippingPlanes?.length ?? 0) > 0;
      const hasPlanes = activePlanes.length > 0;
      mat.clippingPlanes = activePlanes;
      mat.clipShadows = hasPlanes;

      // Render inner faces cleanly on solid subcortical/cerebellar layers when sliced
      if (
        name === "cerebellum" ||
        name === "brainstem" ||
        name === "thalamus" ||
        name === "deep_nuclei" ||
        name === "white_matter_tracts"
      ) {
        const desiredSide = hasPlanes ? THREE.DoubleSide : THREE.FrontSide;
        if (mat.side !== desiredSide) {
          mat.side = desiredSide;
          mat.needsUpdate = true;
        }
      }

      if (hadPlanes !== hasPlanes) {
        mat.needsUpdate = true;
      }
    }
  }, [
    clipping.axialZ,
    clipping.coronalY,
    clipping.enabled,
    clipping.sagittalX,
    clippingPlanes,
    materials,
  ]);

  const isCortexOpaque = cortexOpacity >= 0.92;
  const isCortexZero = cortexOpacity <= 0.005;

  return (
    <group name="mni152-brain-atlas-root">
      {ORDERED_NODES.map((name) => {
        const geometry = geometries[name];
        if (!geometry) return null;

        const visKey = NODE_TO_VISIBILITY_KEY[name];
        const isCortex = name === "cortex_left" || name === "cortex_right";
        const visible = layers[visKey] && !(isCortex && isCortexZero);

        let renderOrder = 0;
        if (name === "ventricles") {
          renderOrder = 1;
        } else if (isCortex) {
          renderOrder = isCortexOpaque ? 0 : 3;
        } else if (name === "skull_inner_vault") {
          renderOrder = 4;
        } else if (name === "skull_outer_contour") {
          renderOrder = 5;
        }

        return (
          <mesh
            key={name}
            name={name}
            geometry={geometry}
            material={materials[name]}
            visible={visible}
            renderOrder={renderOrder}
          />
        );
      })}
    </group>
  );
}

export function MniAnatomyAtlasMesh(props: MniAnatomyAtlasMeshProps) {
  return (
    <AtlasErrorBoundary>
      <Suspense fallback={null}>
        <MniAnatomyAtlasContent {...props} />
      </Suspense>
    </AtlasErrorBoundary>
  );
}

useGLTF.preload(MNI152_GLB_URL);
