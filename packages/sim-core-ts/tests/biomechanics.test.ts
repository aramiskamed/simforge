import { describe, expect, it } from "vitest";
import {
  BIOMECH_LATTICE_NODES,
  BIOMECH_NODE_COUNT,
  BIOMECH_PHYS_ALL,
  BIOMECH_PHYS_CSF,
  BIOMECH_PHYS_DURA,
  BIOMECH_PHYS_NERVES,
  BIOMECH_PHYS_SKULL,
  BIOMECH_PHYS_VESSELS,
  BIOMECH_SKULL_CENTER,
  BIOMECH_SKULL_RADII,
  SURGICAL_HEAD_POSITIONS,
  computeGravityVector,
  solveCranialBiomechanics,
  sweepSurgicalPositions,
  tentoriumSurfaceY,
} from "../src/index";

describe("Stage 3 XPBD Monro-Kellie Cranial Biomechanics (TypeScript)", () => {
  it("defines 36 canonical anatomical nodes all residing inside the cranial vault ellipsoid", () => {
    expect(BIOMECH_LATTICE_NODES).toHaveLength(BIOMECH_NODE_COUNT);
    for (let i = 0; i < BIOMECH_NODE_COUNT; i++) {
      const n = BIOMECH_LATTICE_NODES[i]!;
      expect(n.index).toBe(i);
      const nx = (n.rest[0] - BIOMECH_SKULL_CENTER[0]) / BIOMECH_SKULL_RADII[0];
      const ny = (n.rest[1] - BIOMECH_SKULL_CENTER[1]) / BIOMECH_SKULL_RADII[1];
      const nz = (n.rest[2] - BIOMECH_SKULL_CENTER[2]) / BIOMECH_SKULL_RADII[2];
      const rNorm = Math.sqrt(nx * nx + ny * ny + nz * nz);
      expect(rNorm).toBeLessThan(0.985);
    }
  });

  it("computes anatomically exact unit gravity vectors for all surgical orientations", () => {
    const check = (pitch: number, roll: number, expected: [number, number, number]) => {
      const g = computeGravityVector(pitch, roll);
      const norm = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
      expect(norm).toBeCloseTo(1.0, 12);
      expect(g[0]).toBeCloseTo(expected[0], 10);
      expect(g[1]).toBeCloseTo(expected[1], 10);
      expect(g[2]).toBeCloseTo(expected[2], 10);
    };

    check(0, 0, [0, 0, -1]); // Supine -> posterior
    check(90, 0, [0, -1, 0]); // Sitting -> inferior
    check(0, 180, [0, 0, 1]); // Prone -> anterior
    check(0, 90, [1, 0, 0]); // Right-down lateral -> +X
    check(0, -90, [-1, 0, 0]); // Left-down lateral -> -X
  });

  it("evaluates Tentorium Cerebelli oblique surface cleanly", () => {
    // At x=0, z=-44 -> y = -8.0
    expect(tentoriumSurfaceY(0, -44)).toBeCloseTo(-8.0, 12);
    // Symmetric in X
    expect(tentoriumSurfaceY(25, -30)).toBeCloseTo(tentoriumSurfaceY(-25, -30), 12);
    // Slopes downward laterally and posteriorly
    expect(tentoriumSurfaceY(40, -44)).toBeLessThan(tentoriumSurfaceY(15, -44));
    expect(tentoriumSurfaceY(20, -60)).toBeLessThan(tentoriumSurfaceY(20, -20));
  });

  it("produces physiological minimal shift at 0% CSF drainage and realistic 4-8mm surgical shift at 35% drainage", () => {
    const r0 = solveCranialBiomechanics({
      headPitchDeg: 0,
      headRollDeg: 0,
      csfDrainageFraction: 0.0,
      parenchymaStiffnessKpa: 1.8,
      physicsMask: BIOMECH_PHYS_ALL,
    });
    const r35 = solveCranialBiomechanics({
      headPitchDeg: 0,
      headRollDeg: 0,
      csfDrainageFraction: 0.35,
      parenchymaStiffnessKpa: 1.8,
      physicsMask: BIOMECH_PHYS_ALL,
    });

    expect(r0.meanDisplacementMm).toBeGreaterThan(0.4);
    expect(r0.meanDisplacementMm).toBeLessThan(1.3);
    expect(r0.monroKellieComplianceIndex).toBeGreaterThan(90);

    expect(r35.meanDisplacementMm).toBeGreaterThan(3.5);
    expect(r35.maxDisplacementMm).toBeGreaterThan(4.5);
    expect(r35.maxDisplacementMm).toBeLessThan(8.5);
    expect(r35.bulkShiftVectorMm[2]).toBeLessThan(-3.5); // posterior shift in Supine
    expect(r35.monroKellieComplianceIndex).toBeLessThan(r0.monroKellieComplianceIndex);
  });

  it("sweeps all 6 surgical positions with clinically consistent directional biomechanics", () => {
    expect(SURGICAL_HEAD_POSITIONS).toHaveLength(6);
    const sweep = sweepSurgicalPositions({
      csfDrainageFraction: 0.35,
      parenchymaStiffnessKpa: 1.8,
      physicsMask: BIOMECH_PHYS_ALL,
    });
    expect(sweep).toHaveLength(6);

    const byId = Object.fromEntries(sweep.map((e) => [e.preset.id, e.result]));

    // Supine shifts posteriorly (-Z), Prone shifts anteriorly (+Z)
    expect(byId["supine"]!.bulkShiftVectorMm[2]).toBeLessThan(-3.5);
    expect(byId["prone"]!.bulkShiftVectorMm[2]).toBeGreaterThan(3.5);

    // Sitting drives highest tonsillar descent toward foramen magnum
    expect(byId["sitting"]!.bulkShiftVectorMm[1]).toBeLessThan(-3.0);
    expect(byId["sitting"]!.tonsillarDescentMm).toBeGreaterThan(3.5);
    expect(byId["sitting"]!.tonsillarDescentMm).toBeGreaterThan(byId["supine"]!.tonsillarDescentMm);
    expect(byId["sitting"]!.tonsillarDescentMm).toBeGreaterThan(byId["prone"]!.tonsillarDescentMm);

    // Lateral positions drive significant subfalcine midline shift (> 3.5 mm)
    expect(byId["lateral-right-down"]!.bulkShiftVectorMm[0]).toBeGreaterThan(2.5);
    expect(byId["lateral-right-down"]!.midlineShiftMm).toBeGreaterThan(3.5);
    expect(byId["lateral-left-down"]!.bulkShiftVectorMm[0]).toBeLessThan(-2.5);
    expect(byId["lateral-left-down"]!.midlineShiftMm).toBeGreaterThan(3.5);

    // Park-Bench produces combined lateral + inferior + posterior uncal notch narrowing
    expect(byId["park-bench-3quarter"]!.uncalNotchClearanceMm).toBeLessThan(4.5);
    expect(byId["park-bench-3quarter"]!.uncalRiskPct).toBeGreaterThan(45.0);

    // Every result exports 36*3 = 108 rest and displacement coordinates
    for (const { result } of sweep) {
      expect(result.nodeRestPositions).toHaveLength(BIOMECH_NODE_COUNT * 3);
      expect(result.nodeDisplacements).toHaveLength(BIOMECH_NODE_COUNT * 3);
      expect(result.subfalcineRiskPct).toBeGreaterThanOrEqual(0);
      expect(result.subfalcineRiskPct).toBeLessThanOrEqual(100);
      expect(result.uncalRiskPct).toBeGreaterThanOrEqual(0);
      expect(result.uncalRiskPct).toBeLessThanOrEqual(100);
      expect(result.tonsillarRiskPct).toBeGreaterThanOrEqual(0);
      expect(result.tonsillarRiskPct).toBeLessThanOrEqual(100);
      expect(result.csfCisternEffacementPct).toBeGreaterThanOrEqual(0);
      expect(result.csfCisternEffacementPct).toBeLessThanOrEqual(100);
      expect(result.monroKellieComplianceIndex).toBeGreaterThanOrEqual(0);
      expect(result.monroKellieComplianceIndex).toBeLessThanOrEqual(100);
    }
  });

  it("enforces Ghost Physics ablations: Skull OFF, Dura OFF, CSF OFF, Vessels/Nerves OFF", () => {
    const base = {
      headPitchDeg: 0,
      headRollDeg: 90,
      csfDrainageFraction: 0.35,
      parenchymaStiffnessKpa: 1.8,
    };

    const skullOn = solveCranialBiomechanics({ ...base, physicsMask: BIOMECH_PHYS_ALL });
    const skullOff = solveCranialBiomechanics({
      ...base,
      physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_SKULL,
    });

    // Removing rigid cranial vault unleashes 2.2x-3.0x unconstrained gravity sag
    const meanRatio = skullOff.meanDisplacementMm / skullOn.meanDisplacementMm;
    expect(meanRatio).toBeGreaterThan(2.1);
    expect(meanRatio).toBeLessThan(3.2);
    expect(skullOff.maxDisplacementMm).toBeGreaterThan(skullOn.maxDisplacementMm * 2.1);

    // Removing Falx/Tentorium dura lets upper medial cortex cross further toward midline
    const duraOff = solveCranialBiomechanics({
      ...base,
      physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_DURA,
    });
    const node2xOn = skullOn.nodeRestPositions[6]! + skullOn.nodeDisplacements[6]!;
    const node2xOff = duraOff.nodeRestPositions[6]! + duraOff.nodeDisplacements[6]!;
    expect(node2xOn).toBeLessThanOrEqual(-0.9); // Falx arrests left medial parietal at x <= -1.0 (+4% compliance)
    expect(node2xOff).toBeGreaterThan(node2xOn);

    // Removing Tentorium in Sitting lets occipital-tentorial cortex sag further inferiorly
    const sitDuraOn = solveCranialBiomechanics({
      headPitchDeg: 90,
      headRollDeg: 0,
      csfDrainageFraction: 0.35,
      parenchymaStiffnessKpa: 1.8,
      physicsMask: BIOMECH_PHYS_ALL,
    });
    const sitDuraOff = solveCranialBiomechanics({
      headPitchDeg: 90,
      headRollDeg: 0,
      csfDrainageFraction: 0.35,
      parenchymaStiffnessKpa: 1.8,
      physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_DURA,
    });
    const occYOn = sitDuraOn.nodeRestPositions[10]! + sitDuraOn.nodeDisplacements[10]!;
    const occYOff = sitDuraOff.nodeRestPositions[10]! + sitDuraOff.nodeDisplacements[10]!;
    expect(occYOff).toBeLessThan(occYOn - 1.0);

    // Removing CSF buoyancy at 0% drainage produces massive unbuoyed gravity sag
    const csfOn0 = solveCranialBiomechanics({
      ...base,
      csfDrainageFraction: 0.0,
      physicsMask: BIOMECH_PHYS_ALL,
    });
    const csfOff0 = solveCranialBiomechanics({
      ...base,
      csfDrainageFraction: 0.0,
      physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_CSF,
    });
    expect(csfOff0.meanDisplacementMm).toBeGreaterThan(csfOn0.meanDisplacementMm * 5.0);

    // Disabling vascular & nerve tethers changes vessel/nerve node displacements deterministically
    const noVessels = solveCranialBiomechanics({
      ...base,
      physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_VESSELS,
    });
    const noNerves = solveCranialBiomechanics({
      ...base,
      physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_NERVES,
    });
    expect(noVessels.maxVascularKinkDeg).not.toBeCloseTo(skullOn.maxVascularKinkDeg, 2);
    expect(noNerves.maxNerveStrainPct).not.toBeCloseTo(skullOn.maxNerveStrainPct, 2);
  });

  it("is strictly deterministic and monotonic with parenchyma stiffness and CSF drainage", () => {
    const a = solveCranialBiomechanics({
      headPitchDeg: 20,
      headRollDeg: -60,
      csfDrainageFraction: 0.25,
      parenchymaStiffnessKpa: 1.8,
    });
    const b = solveCranialBiomechanics({
      headPitchDeg: 20,
      headRollDeg: -60,
      csfDrainageFraction: 0.25,
      parenchymaStiffnessKpa: 1.8,
    });
    expect(a).toEqual(b);

    const softer = solveCranialBiomechanics({
      headPitchDeg: 20,
      headRollDeg: -60,
      csfDrainageFraction: 0.25,
      parenchymaStiffnessKpa: 1.0,
    });
    const stiffer = solveCranialBiomechanics({
      headPitchDeg: 20,
      headRollDeg: -60,
      csfDrainageFraction: 0.25,
      parenchymaStiffnessKpa: 3.2,
    });
    expect(softer.meanDisplacementMm).toBeGreaterThan(a.meanDisplacementMm);
    expect(stiffer.meanDisplacementMm).toBeLessThan(a.meanDisplacementMm);

    const moreDrain = solveCranialBiomechanics({
      headPitchDeg: 20,
      headRollDeg: -60,
      csfDrainageFraction: 0.45,
      parenchymaStiffnessKpa: 1.8,
    });
    expect(moreDrain.meanDisplacementMm).toBeGreaterThan(a.meanDisplacementMm);
    expect(moreDrain.csfCisternEffacementPct).toBeGreaterThan(a.csfCisternEffacementPct);
  });
});
