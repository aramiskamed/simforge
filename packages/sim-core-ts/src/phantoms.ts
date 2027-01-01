import { sphericalToEntryPoint } from "./sdf";
import type {
  PerturbationParams,
  PhantomId,
  SphericalEntry,
  SyntheticPhantom,
} from "./types";

export const RESEARCH_ATLAS_LABEL =
  "Synthetic Parametric Anatomical Phantom (MNI-Inspired Research Atlas)";

export const COMPLIANCE_DISCLAIMER =
  "Research & Robotics Geometry Sandbox — Synthetic Phantoms Only. Not for Clinical Use or Medical Advice.";

export const DEFAULT_PERTURBATION_PARAMS: PerturbationParams = {
  cannulaRadiusMm: 1.5,
  safetyMarginMm: 1.0,
  numSamples: 10000,
  sigmaEntryMm: 1.5,
  sigmaAngleDeg: 1.0,
  brainShiftMeanMm: 5.0,
  brainShiftVector: [0, -1, 0],
  seed: 42,
};

function makePhantom(
  config: Omit<SyntheticPhantom, "atlasLabel" | "naiveEntryPoint" | "defaultParams"> & {
    defaultParams?: Partial<PerturbationParams>;
  },
): SyntheticPhantom {
  const defaultParams: PerturbationParams = {
    ...DEFAULT_PERTURBATION_PARAMS,
    ...config.defaultParams,
    brainShiftVector: [
      ...(config.defaultParams?.brainShiftVector ??
        DEFAULT_PERTURBATION_PARAMS.brainShiftVector),
    ] as [number, number, number],
  };

  return {
    ...config,
    atlasLabel: RESEARCH_ATLAS_LABEL,
    naiveEntryPoint: sphericalToEntryPoint(
      config.naiveEntrySpherical.thetaDeg,
      config.naiveEntrySpherical.phiDeg,
      config.skullBoundary.radiusMm,
      config.skullBoundary.center,
    ),
    defaultParams,
  };
}

/**
 * Phantom 1: Sylvian Fissure & Insular Corridor
 * - Right lateral insular/deep nuclear target [16, 4, 6].
 * - Naive shortest lateral trajectory passes cleanly ABOVE a synthetic MCA M2 vascular branch
 *   in deterministic straight-line mode (minClearance > 0), yet gravity brain shift (-Y, 5 mm)
 *   + registration/angular noise drives ~35-45% of stochastic trajectories into the vessel.
 * - Superior-anterior frontal approach clears all structures with < 1% collision probability.
 */
const SYLVIAN_NAIVE: SphericalEntry = { thetaDeg: 68, phiDeg: 18 };
const SYLVIAN_SAFE: SphericalEntry = { thetaDeg: 32, phiDeg: 46 };

export const PHANTOM_SYLVIAN: SyntheticPhantom = makePhantom({
  id: "phantom-sylvian",
  name: "Sylvian Fissure Corridor",
  subtitle: "Lateral Insular Approach vs. Synthetic MCA Vascular Tree",
  description:
    "Synthetic right-hemisphere phantom modeling a deep insular target adjacent to Sylvian arterial branches, corticospinal fibers, and the lateral ventricle. Demonstrates how the shortest lateral straight-line corridor hides >35% stochastic vascular risk under gravity shift.",
  skullBoundary: {
    center: [0, 0, 0],
    radiusMm: 80,
    minY: -10,
    color: "#94a3b8",
    opacity: 0.14,
    label: "Synthetic Cranial Hemisphere (R = 80 mm)",
  },
  target: {
    id: "target-insular",
    name: "Synthetic Deep Insular Target",
    center: [16, 6, 6],
    radiusMm: 5.0,
    color: "#f59e0b",
  },
  naiveEntrySpherical: SYLVIAN_NAIVE,
  recommendedSafeSpherical: SYLVIAN_SAFE,
  structures: [
    {
      id: "vessel-mca-m2",
      name: "Synthetic MCA M2 Sylvian Branch",
      category: "vessel",
      shape: "capsule",
      a: [38, 7.2, -4],
      b: [44, 7.8, 26],
      radiusMm: 3.2,
      color: "#ff5c5c",
      opacity: 0.88,
      penaltyWeight: 10.0,
    },
    {
      id: "vessel-mca-m1",
      name: "Synthetic MCA M1 Proximal Trunk",
      category: "vessel",
      shape: "capsule",
      a: [8, -8.5, 16],
      b: [36, -6.5, 22],
      radiusMm: 2.8,
      color: "#f43f5e",
      opacity: 0.85,
      penaltyWeight: 10.0,
    },
    {
      id: "vessel-sylvian-vein",
      name: "Synthetic Superficial Sylvian Vein",
      category: "vessel",
      shape: "capsule",
      a: [54, 9, 34],
      b: [64, 15, 6],
      radiusMm: 2.4,
      color: "#fb7185",
      opacity: 0.82,
      penaltyWeight: 8.0,
    },
    {
      id: "tract-cst",
      name: "Synthetic Corticospinal Tract",
      category: "tract",
      shape: "capsule",
      a: [8, -10, -10],
      b: [16, 54, -15],
      radiusMm: 4.8,
      color: "#22d3ee",
      opacity: 0.62,
      penaltyWeight: 7.0,
    },
    {
      id: "tract-arcuate",
      name: "Synthetic Arcuate Fasciculus",
      category: "tract",
      shape: "capsule",
      a: [38, 34, -16],
      b: [48, 12, -28],
      radiusMm: 4.0,
      color: "#06b6d4",
      opacity: 0.58,
      penaltyWeight: 6.0,
    },
    {
      id: "ventricle-lat-r",
      name: "Synthetic Right Lateral Ventricle",
      category: "ventricle",
      shape: "capsule",
      a: [1, 20, -18],
      b: [2, 22, 18],
      radiusMm: 7.2,
      color: "#3b82f6",
      opacity: 0.34,
      penaltyWeight: 5.0,
    },
    {
      id: "skull-base-ridge",
      name: "Synthetic Sphenoid Ridge Boundary",
      category: "skull_boundary",
      shape: "capsule",
      a: [18, -10, 30],
      b: [56, -9, 24],
      radiusMm: 3.8,
      color: "#64748b",
      opacity: 0.32,
      penaltyWeight: 9.0,
    },
  ],
});

/**
 * Phantom 2: Anterior Skull Base & Optico-Carotid Corridor
 * - Deep anterior basal target [14, 2, 18].
 * - Naive shortest pterional/fronto-temporal path clears the synthetic ICA supraclinoid
 *   segment deterministically, yet gravity brain shift pulls ~38-44% of trajectories down
 *   into the arterial complex.
 * - High superior-frontal approach descends cleanly in front of the frontal horn with < 1% risk.
 */
const SKULLBASE_NAIVE: SphericalEntry = { thetaDeg: 74, phiDeg: 44 };
const SKULLBASE_SAFE: SphericalEntry = { thetaDeg: 28, phiDeg: 66 };

export const PHANTOM_SKULLBASE: SyntheticPhantom = makePhantom({
  id: "phantom-skullbase",
  name: "Anterior Skull Base Corridor",
  subtitle: "Pterional Shortest Path vs. Optico-Carotid Complex",
  description:
    "Synthetic anterior skull-base phantom featuring a deep parasellar target bordered by synthetic carotid/anterior cerebral vessels, optic pathways, and the frontal horn. Highlights the vulnerability of low lateral corridors to downward shift.",
  skullBoundary: {
    center: [0, 0, 0],
    radiusMm: 80,
    minY: -10,
    color: "#94a3b8",
    opacity: 0.14,
    label: "Synthetic Cranial Hemisphere (R = 80 mm)",
  },
  target: {
    id: "target-parasellar",
    name: "Synthetic Deep Anterior Basal Target",
    center: [14, 2, 18],
    radiusMm: 4.5,
    color: "#f59e0b",
  },
  naiveEntrySpherical: SKULLBASE_NAIVE,
  recommendedSafeSpherical: SKULLBASE_SAFE,
  structures: [
    {
      id: "vessel-ica-supraclinoid",
      name: "Synthetic ICA Supraclinoid Segment",
      category: "vessel",
      shape: "capsule",
      a: [26, -1.5, 22],
      b: [38, 0.2, 46],
      radiusMm: 3.1,
      color: "#ff5c5c",
      opacity: 0.88,
      penaltyWeight: 10.0,
    },
    {
      id: "vessel-aca-a1",
      name: "Synthetic ACA A1-A2 Segment",
      category: "vessel",
      shape: "capsule",
      a: [-2, 1, 28],
      b: [8, -8, 34],
      radiusMm: 2.5,
      color: "#f43f5e",
      opacity: 0.85,
      penaltyWeight: 9.5,
    },
    {
      id: "vessel-pca-basilar",
      name: "Synthetic Basilar-PCA Junction",
      category: "vessel",
      shape: "capsule",
      a: [0, -10, -2],
      b: [12, -9, 2],
      radiusMm: 2.8,
      color: "#fb7185",
      opacity: 0.82,
      penaltyWeight: 10.0,
    },
    {
      id: "tract-optic-chiasm",
      name: "Synthetic Optic Tract Pathway",
      category: "tract",
      shape: "capsule",
      a: [0, -9, 14],
      b: [24, -8, -4],
      radiusMm: 3.2,
      color: "#22d3ee",
      opacity: 0.65,
      penaltyWeight: 8.5,
    },
    {
      id: "tract-uncinate",
      name: "Synthetic Uncinate Fasciculus",
      category: "tract",
      shape: "capsule",
      a: [40, 14, 14],
      b: [46, 26, 30],
      radiusMm: 3.8,
      color: "#06b6d4",
      opacity: 0.56,
      penaltyWeight: 6.0,
    },
    {
      id: "ventricle-frontal-horn",
      name: "Synthetic Frontal Ventricular Horn",
      category: "ventricle",
      shape: "sphere",
      center: [1, 24, 6],
      radiusMm: 8.5,
      color: "#3b82f6",
      opacity: 0.34,
      penaltyWeight: 5.0,
    },
    {
      id: "skull-orbital-roof",
      name: "Synthetic Orbital Roof Boundary",
      category: "skull_boundary",
      shape: "capsule",
      a: [10, -10, 48],
      b: [44, -9, 46],
      radiusMm: 4.0,
      color: "#64748b",
      opacity: 0.32,
      penaltyWeight: 9.0,
    },
  ],
});

/**
 * Phantom 3: Periventricular & Thalamic Corridor
 * - Left-hemisphere deep thalamic target [-16, 6, -6].
 * - Naive shortest left parietal trajectory passes cleanly above a synthetic thalamostriate
 *   vascular bundle & ventricular atrium in deterministic mode, but collapses under 5 mm
 *   gravity shift + angular dispersion (>35% collision).
 * - Superior-anterior left frontal entry avoids both ventricular and vascular envelopes (< 1%).
 */
const VENTRICULAR_NAIVE: SphericalEntry = { thetaDeg: 70, phiDeg: -158 };
const VENTRICULAR_SAFE: SphericalEntry = { thetaDeg: 28, phiDeg: 148 };

export const PHANTOM_VENTRICULAR: SyntheticPhantom = makePhantom({
  id: "phantom-ventricular",
  name: "Periventricular Thalamic Corridor",
  subtitle: "Left Parietal Shortest Path vs. Deep Venous & Ventricular Atrium",
  description:
    "Synthetic left-hemisphere thalamic phantom surrounded by deep periventricular veins, the ventricular atrium, and optic radiation tracts. Shows how shifting to a superior anterior-lateral angle achieves <1% stochastic collision risk.",
  skullBoundary: {
    center: [0, 0, 0],
    radiusMm: 80,
    minY: -10,
    color: "#94a3b8",
    opacity: 0.14,
    label: "Synthetic Cranial Hemisphere (R = 80 mm)",
  },
  target: {
    id: "target-thalamic",
    name: "Synthetic Deep Thalamic Target",
    center: [-16, 6, -6],
    radiusMm: 5.0,
    color: "#f59e0b",
  },
  naiveEntrySpherical: VENTRICULAR_NAIVE,
  recommendedSafeSpherical: VENTRICULAR_SAFE,
  structures: [
    {
      id: "vessel-thalamostriate",
      name: "Synthetic Thalamostriate Vein",
      category: "vessel",
      shape: "capsule",
      a: [-36, 5.2, -28],
      b: [-42, 6.8, -6],
      radiusMm: 3.1,
      color: "#ff5c5c",
      opacity: 0.88,
      penaltyWeight: 10.0,
    },
    {
      id: "vessel-pca-p2",
      name: "Synthetic Perimesencephalic Artery",
      category: "vessel",
      shape: "capsule",
      a: [-8, -10.5, -16],
      b: [-26, -9.5, -2],
      radiusMm: 2.6,
      color: "#f43f5e",
      opacity: 0.84,
      penaltyWeight: 9.5,
    },
    {
      id: "vessel-parietal-bridging",
      name: "Synthetic Parietal Bridging Vein",
      category: "vessel",
      shape: "capsule",
      a: [-14, 56, -44],
      b: [-4, 68, -28],
      radiusMm: 2.5,
      color: "#fb7185",
      opacity: 0.82,
      penaltyWeight: 8.0,
    },
    {
      id: "tract-optic-radiation-l",
      name: "Synthetic Left Optic Radiation",
      category: "tract",
      shape: "capsule",
      a: [-26, -7, -18],
      b: [-46, -4, -50],
      radiusMm: 4.0,
      color: "#22d3ee",
      opacity: 0.62,
      penaltyWeight: 7.5,
    },
    {
      id: "tract-internal-capsule-l",
      name: "Synthetic Left Internal Capsule",
      category: "tract",
      shape: "capsule",
      a: [-10, -8, 16],
      b: [-14, 34, 20],
      radiusMm: 4.2,
      color: "#06b6d4",
      opacity: 0.58,
      penaltyWeight: 7.0,
    },
    {
      id: "ventricle-atrium-l",
      name: "Synthetic Left Ventricular Atrium",
      category: "ventricle",
      shape: "capsule",
      a: [-10, 18, -26],
      b: [-22, 12, -42],
      radiusMm: 7.5,
      color: "#3b82f6",
      opacity: 0.34,
      penaltyWeight: 5.5,
    },
    {
      id: "ventricle-third",
      name: "Synthetic Third Ventricle",
      category: "ventricle",
      shape: "sphere",
      center: [2, 2, -4],
      radiusMm: 5.2,
      color: "#60a5fa",
      opacity: 0.36,
      penaltyWeight: 6.0,
    },
    {
      id: "skull-petrous-ridge-l",
      name: "Synthetic Left Petrous Ridge Boundary",
      category: "skull_boundary",
      shape: "capsule",
      a: [-24, -10, -16],
      b: [-58, -9, -20],
      radiusMm: 3.8,
      color: "#64748b",
      opacity: 0.32,
      penaltyWeight: 9.0,
    },
  ],
});

export const PHANTOMS: readonly SyntheticPhantom[] = [
  PHANTOM_SYLVIAN,
  PHANTOM_SKULLBASE,
  PHANTOM_VENTRICULAR,
];

export const PHANTOM_MAP: Record<PhantomId, SyntheticPhantom> = {
  "phantom-sylvian": PHANTOM_SYLVIAN,
  "phantom-skullbase": PHANTOM_SKULLBASE,
  "phantom-ventricular": PHANTOM_VENTRICULAR,
};

export function getPhantomById(id: PhantomId): SyntheticPhantom {
  const phantom = PHANTOM_MAP[id];
  if (!phantom) {
    throw new Error(`Unknown synthetic phantom id: ${String(id)}`);
  }
  return phantom;
}
