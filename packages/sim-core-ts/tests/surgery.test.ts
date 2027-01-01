import { describe, expect, it } from "vitest";
import {
  SURGICAL_APPROACH_CATALOG,
  SURGERY_PHASE_COUNT,
  getSurgicalApproachEntry,
  resolveSurgicalApproachCode,
  solveSurgeryTimeline,
  type SurgicalApproachCode,
} from "../src/index";

describe("Stage 5 Craniotomy, Durotomy & Perioperative Cranial Dynamics Solver (TypeScript)", () => {
  it("defines 4 canonical surgical approaches with exact flap geometry & unit normals", () => {
    expect(SURGICAL_APPROACH_CATALOG).toHaveLength(4);
    expect(resolveSurgicalApproachCode("pterional")).toBe(0);
    expect(resolveSurgicalApproachCode("supraorbital_keyhole")).toBe(1);
    expect(resolveSurgicalApproachCode("interhemispheric")).toBe(2);
    expect(resolveSurgicalApproachCode("suboccipital")).toBe(3);
    expect(resolveSurgicalApproachCode(99)).toBe(0);

    expect(getSurgicalApproachEntry(0).flapAreaCm2).toBeCloseTo(Math.PI * 2.6 * 2.6, 10);
    expect(getSurgicalApproachEntry(1).flapAreaCm2).toBeCloseTo(Math.PI * 1.4 * 1.4, 10);
    expect(getSurgicalApproachEntry(2).flapAreaCm2).toBeCloseTo(Math.PI * 2.0 * 2.0, 10);
    expect(getSurgicalApproachEntry(3).flapAreaCm2).toBeCloseTo(Math.PI * 2.0 * 2.0, 10);

    for (const entry of SURGICAL_APPROACH_CATALOG) {
      const [nx, ny, nz] = entry.flapNormal;
      expect(Math.sqrt(nx * nx + ny * ny + nz * nz)).toBeCloseTo(1.0, 12);
    }
  });

  it("models Right Pterional AComA clipping: durotomy ICP drop spikes transmural wall stress and clipping secures dome to 0 kPa", () => {
    const res = solveSurgeryTimeline({
      approachId: "pterional",
      pathologyId: "acoma_aneurysm",
      progression: 0.6,
      chronicityMonths: 18,
      edemaFactor: 0.25,
      meanArterialPressureMmHg: 95,
      intraOpCsfDrainageMl: 22,
      retractionIntensity: 0.3,
      interventionFraction: 1.0,
      headElevationDeg: 20,
      postOpRecoveryDays: 7,
    });

    expect(res.phases).toHaveLength(SURGERY_PHASE_COUNT);
    expect(res.approach.recommendedForActivePathology).toBe(true);
    expect(res.approach.workingDepthMm).toBeGreaterThan(55.0);
    expect(res.approach.workingDepthMm).toBeLessThan(70.0);

    const pre = res.phases[0];
    const duro = res.phases[2];
    const clip = res.phases[4];
    const post = res.phases[5];

    // Durotomy opens vault to atmosphere -> ICP drops -> transmural pressure (MAP - ICP) spikes -> wall stress spikes!
    expect(duro.icpMmHg).toBeLessThan(pre.icpMmHg);
    expect(duro.aneurysmWallStressKpa).toBeGreaterThan(pre.aneurysmWallStressKpa);
    expect(res.durotomyTransmuralDeltaKpa).toBeCloseTo(
      duro.aneurysmWallStressKpa - pre.aneurysmWallStressKpa,
      12,
    );
    expect(res.durotomyTransmuralDeltaKpa).toBeGreaterThan(10.0);

    // Clipping (interventionFraction = 1.0) completely secures the dome to 0.0 kPa
    expect(clip.aneurysmWallStressKpa).toBeCloseTo(0.0, 12);
    expect(post.aneurysmWallStressKpa).toBeCloseTo(0.0, 12);
    expect(res.alerts.some((a) => a.includes("transmural wall stress"))).toBe(true);
  });

  it("models Supraorbital Keyhole Tuberculum Meningioma: minimal pneumocephalus & CSF drainage slashes retractor pressure", () => {
    const withCsf = solveSurgeryTimeline({
      approachId: "supraorbital_keyhole",
      pathologyId: "tuberculum_meningioma",
      progression: 0.65,
      chronicityMonths: 24,
      edemaFactor: 0.45,
      meanArterialPressureMmHg: 90,
      intraOpCsfDrainageMl: 30,
      retractionIntensity: 0.3,
      interventionFraction: 0.95,
      headElevationDeg: 20,
      postOpRecoveryDays: 7,
    });

    const noCsf = solveSurgeryTimeline({
      approachId: "supraorbital_keyhole",
      pathologyId: "tuberculum_meningioma",
      progression: 0.65,
      chronicityMonths: 24,
      edemaFactor: 0.45,
      meanArterialPressureMmHg: 90,
      intraOpCsfDrainageMl: 0,
      retractionIntensity: 0.3,
      interventionFraction: 0.95,
      headElevationDeg: 20,
      postOpRecoveryDays: 7,
    });

    const pterional = solveSurgeryTimeline({
      approachId: "pterional",
      pathologyId: "tuberculum_meningioma",
      progression: 0.65,
      chronicityMonths: 24,
      edemaFactor: 0.45,
      meanArterialPressureMmHg: 90,
      intraOpCsfDrainageMl: 30,
      retractionIntensity: 0.3,
      interventionFraction: 0.95,
      headElevationDeg: 20,
      postOpRecoveryDays: 7,
    });

    // CSF drainage substantially lowers keyhole retractor pressure & ischemia risk
    expect(withCsf.peakRetractorPressureMmHg).toBeLessThan(noCsf.peakRetractorPressureMmHg * 0.72);
    expect(withCsf.phases[3].corticalIschemiaRiskPct).toBeLessThan(
      noCsf.phases[3].corticalIschemiaRiskPct,
    );
    // Keyhole cuts post-op pneumocephalus in less than half vs pterional
    expect(withCsf.phases[5].pneumocephalusMl).toBeLessThan(
      pterional.phases[5].pneumocephalusMl * 0.5,
    );
    // Resection restores optic decompression & improves post-op compliance
    expect(withCsf.phases[5].opticVascularDecompressionPct).toBeGreaterThan(75.0);
    expect(withCsf.phases[5].complianceReservePct).toBeGreaterThan(
      withCsf.phases[0].complianceReservePct,
    );
  });

  it("models Interhemispheric Intraventricular Tumor: high pre-op ICP bulge at durotomy, dramatic post-op ICP reduction & edema curve resolution", () => {
    const day2 = solveSurgeryTimeline({
      approachId: "interhemispheric",
      pathologyId: "intraventricular_tumor",
      progression: 0.8,
      chronicityMonths: 6,
      edemaFactor: 0.55,
      meanArterialPressureMmHg: 90,
      intraOpCsfDrainageMl: 25,
      retractionIntensity: 0.38,
      interventionFraction: 0.95,
      headElevationDeg: 20,
      postOpRecoveryDays: 2,
    });

    const day14 = solveSurgeryTimeline({
      approachId: "interhemispheric",
      pathologyId: "intraventricular_tumor",
      progression: 0.8,
      chronicityMonths: 6,
      edemaFactor: 0.55,
      meanArterialPressureMmHg: 90,
      intraOpCsfDrainageMl: 25,
      retractionIntensity: 0.38,
      interventionFraction: 0.95,
      headElevationDeg: 20,
      postOpRecoveryDays: 14,
    });

    // High pre-op ICP causes outward cortical bulge on durotomy
    expect(day2.phases[0].icpMmHg).toBeGreaterThan(35.0);
    expect(day2.phases[2].corticalBulgeMm).toBeGreaterThan(3.0);
    expect(day2.phases[5].corticalBulgeMm).toBe(0.0);

    // Resection unblocks Foramen of Monro -> huge ICP drop & compliance restoration
    expect(day14.postOpIcpReductionMmHg).toBeGreaterThan(25.0);
    expect(day14.phases[5].icpMmHg).toBeLessThan(15.0);
    expect(day14.phases[5].complianceReservePct).toBeGreaterThan(
      day14.phases[0].complianceReservePct + 50.0,
    );

    // Day 2 acute post-op edema peak vs Day 14 recovery & air resorption
    expect(day14.phases[5].icpMmHg).toBeLessThan(day2.phases[5].icpMmHg);
    expect(day14.phases[5].pneumocephalusMl).toBeLessThan(day2.phases[5].pneumocephalusMl * 0.25);
    expect(day14.postOpReExpansionPct).toBeGreaterThan(day2.postOpReExpansionPct);
  });

  it("models Pterional Moyamoya bypass: restores post-op cerebrovascular reserve (CVR)", () => {
    const res = solveSurgeryTimeline({
      approachId: "pterional",
      pathologyId: "moyamoya_vasculopathy",
      progression: 0.8,
      chronicityMonths: 24,
      edemaFactor: 0.35,
      meanArterialPressureMmHg: 90,
      intraOpCsfDrainageMl: 20,
      retractionIntensity: 0.28,
      interventionFraction: 0.95,
      headElevationDeg: 20,
      postOpRecoveryDays: 10,
    });

    expect(res.phases[0].cerebrovascularReservePct).toBeLessThan(40.0);
    expect(res.phases[5].cerebrovascularReservePct).toBeGreaterThan(
      res.phases[0].cerebrovascularReservePct + 35.0,
    );
    expect(res.phases[5].cerebrovascularReservePct).toBeLessThanOrEqual(96.0);
  });

  it("amplifies gravity brain shift & post-op pneumocephalus in sitting vs flat head elevation", () => {
    const approaches: SurgicalApproachCode[] = [0, 1, 2, 3];
    for (const app of approaches) {
      const flat = solveSurgeryTimeline({
        approachId: app,
        pathologyId: "none",
        progression: 0.0,
        intraOpCsfDrainageMl: 30,
        headElevationDeg: 0,
        postOpRecoveryDays: 1,
      });
      const sitting = solveSurgeryTimeline({
        approachId: app,
        pathologyId: "none",
        progression: 0.0,
        intraOpCsfDrainageMl: 30,
        headElevationDeg: 65,
        postOpRecoveryDays: 1,
      });

      expect(sitting.peakNavDriftMm).toBeGreaterThan(flat.peakNavDriftMm);
      expect(sitting.phases[5].pneumocephalusMl).toBeGreaterThan(
        flat.phases[5].pneumocephalusMl,
      );
      expect(sitting.phases[0].brainShiftNavDriftMm).toBe(0.0);
      expect(sitting.overallSafetyScore).toBeGreaterThanOrEqual(0.0);
      expect(sitting.overallSafetyScore).toBeLessThanOrEqual(100.0);
    }
  });
});
