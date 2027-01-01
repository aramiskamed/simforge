import { describe, expect, it } from "vitest";
import {
  PATHOLOGY_CATALOG,
  PATHOLOGY_LANGFITT_POINTS,
  getPathologyCatalogEntry,
  resolvePathologyCode,
  solvePathologyHomeostasis,
  type PathologyCode,
} from "../src/index";

describe("Stage 4 Neuropathology & Intracranial Homeostasis Solver (TypeScript)", () => {
  it("defines 5 canonical catalog entries with exact Sim3D anatomical anchors", () => {
    expect(PATHOLOGY_CATALOG).toHaveLength(5);
    expect(resolvePathologyCode("none")).toBe(0);
    expect(resolvePathologyCode("tuberculum_meningioma")).toBe(1);
    expect(resolvePathologyCode("intraventricular_tumor")).toBe(2);
    expect(resolvePathologyCode("acoma_aneurysm")).toBe(3);
    expect(resolvePathologyCode("moyamoya_vasculopathy")).toBe(4);
    expect(resolvePathologyCode(99)).toBe(0);

    expect(getPathologyCatalogEntry(1).anchorSim3dMm).toEqual([0.0, -16.5, 11.5]);
    expect(getPathologyCatalogEntry(2).anchorSim3dMm).toEqual([2.5, 9.5, -1.5]);
    expect(getPathologyCatalogEntry(3).anchorSim3dMm).toEqual([0.5, -9.8, 14.2]);
    expect(getPathologyCatalogEntry(4).anchorSim3dMm).toEqual([14.0, -10.5, 5.0]);
  });

  it("maintains normotensive baseline homeostasis for healthy phantom (code 0)", () => {
    const res = solvePathologyHomeostasis({
      pathologyId: "none",
      progression: 0.5,
      chronicityMonths: 12,
      edemaFactor: 0.5,
      meanArterialPressureMmHg: 90,
    });

    expect(res.pathologyCode).toBe(0);
    expect(res.totalVolumeLoadMl).toBe(0);
    expect(res.equilibriumIcpMmHg).toBeCloseTo(10.0, 12);
    expect(res.cppMmHg).toBeCloseTo(80.0, 12);
    expect(res.complianceReservePct).toBeCloseTo(100.0, 12);
    expect(res.cerebrovascularReservePct).toBeCloseTo(100.0, 12);
    expect(res.homeostasisCode).toBe(0);
    expect(res.homeostasisState).toBe("COMPENSATED");
    expect(res.ventricularScaleFactor).toBeCloseTo(1.0, 12);
    expect(res.langfittCurve).toHaveLength(PATHOLOGY_LANGFITT_POINTS);
    expect(res.langfittCurve[0]!.addedVolumeMl).toBe(0);
    expect(res.langfittCurve[0]!.icpMmHg).toBeCloseTo(10.0, 12);
    expect(res.langfittCurve[24]!.addedVolumeMl).toBe(60);
    expect(res.langfittCurve[24]!.icpMmHg).toBeGreaterThan(25.0);
  });

  it("models Tuberculum Sellae Meningioma chiasm elevation, ACA draping, and chronicity compensation", () => {
    const early = solvePathologyHomeostasis({
      pathologyId: "tuberculum_meningioma",
      progression: 0.25,
      chronicityMonths: 24,
      edemaFactor: 0.4,
      meanArterialPressureMmHg: 90,
    });
    const advancedAcute = solvePathologyHomeostasis({
      pathologyId: "tuberculum_meningioma",
      progression: 0.95,
      chronicityMonths: 2,
      edemaFactor: 0.85,
      meanArterialPressureMmHg: 90,
    });
    const advancedChronic = solvePathologyHomeostasis({
      pathologyId: "tuberculum_meningioma",
      progression: 0.95,
      chronicityMonths: 48,
      edemaFactor: 0.85,
      meanArterialPressureMmHg: 90,
    });

    expect(early.homeostasisState).toBe("COMPENSATED");
    expect(early.opticChiasmElevationMm).toBeGreaterThan(2.0);
    expect(early.vascularDisplacementMm).toBeGreaterThan(3.0);
    expect(early.midlineShiftAddedMm).toBe(0.0);

    expect(advancedAcute.lesionVolumeMl).toBeGreaterThan(18.0);
    expect(advancedAcute.hydrocephalusVolumeMl).toBeGreaterThan(0.5);
    expect(advancedAcute.opticChiasmElevationMm).toBeGreaterThan(8.0);
    expect(advancedAcute.equilibriumIcpMmHg).toBeGreaterThan(advancedChronic.equilibriumIcpMmHg);
    expect(advancedChronic.complianceReservePct).toBeGreaterThan(advancedAcute.complianceReservePct);
  });

  it("models Intraventricular Foramen of Monro tumor obstructive hydrocephalus & Langfitt decompensation", () => {
    const mild = solvePathologyHomeostasis({
      pathologyId: "intraventricular_tumor",
      progression: 0.2,
      chronicityMonths: 12,
      edemaFactor: 0.4,
      meanArterialPressureMmHg: 90,
    });
    const severe = solvePathologyHomeostasis({
      pathologyId: "intraventricular_tumor",
      progression: 0.85,
      chronicityMonths: 3,
      edemaFactor: 0.65,
      meanArterialPressureMmHg: 90,
    });

    expect(severe.monroObstructionPct).toBeGreaterThan(80.0);
    expect(severe.hydrocephalusVolumeMl).toBeGreaterThan(30.0);
    expect(severe.ventricularScaleFactor).toBeGreaterThan(1.55);
    expect(severe.midlineShiftAddedMm).toBeGreaterThan(5.0);
    expect(severe.equilibriumIcpMmHg).toBeGreaterThan(40.0);
    expect(severe.homeostasisCode).toBe(2);
    expect(severe.homeostasisState).toBe("DECOMPENSATING");
    expect(severe.cppMmHg).toBeCloseTo(Math.max(0, 90 - severe.equilibriumIcpMmHg), 12);

    expect(mild.equilibriumIcpMmHg).toBeLessThan(18.0);
    expect(severe.capCsfMl).toBeLessThan(mild.capCsfMl);
  });

  it("models AComA Saccular Aneurysm Laplace wall stress escalation from small to giant dome", () => {
    const small = solvePathologyHomeostasis({
      pathologyId: "acoma_aneurysm",
      progression: 0.05,
      chronicityMonths: 18,
      edemaFactor: 0.2,
      meanArterialPressureMmHg: 90,
    });
    const giant = solvePathologyHomeostasis({
      pathologyId: "acoma_aneurysm",
      progression: 0.95,
      chronicityMonths: 18,
      edemaFactor: 0.5,
      meanArterialPressureMmHg: 105,
    });

    expect(small.aneurysmDomeDiameterMm).toBeCloseTo(3.95, 2);
    expect(small.aneurysmWallStressKpa).toBeGreaterThan(25.0);
    expect(small.aneurysmWallStressKpa).toBeLessThan(60.0);
    expect(small.opticChiasmElevationMm).toBe(0.0);

    expect(giant.aneurysmDomeDiameterMm).toBeGreaterThan(20.0);
    expect(giant.aneurysmAspectRatio).toBeGreaterThan(3.5);
    expect(giant.aneurysmWallStressKpa).toBeGreaterThan(400.0);
    expect(giant.opticChiasmElevationMm).toBeGreaterThan(5.0);
    expect(giant.vascularDisplacementMm).toBeGreaterThan(7.5);
  });

  it("models Moyamoya Poiseuille conductance collapse, chronic collateral recruitment, and hemodynamic CVR exhaustion", () => {
    const acuteSevere = solvePathologyHomeostasis({
      pathologyId: "moyamoya_vasculopathy",
      progression: 0.85,
      chronicityMonths: 3,
      edemaFactor: 0.4,
      meanArterialPressureMmHg: 90,
    });
    const chronicSevere = solvePathologyHomeostasis({
      pathologyId: "moyamoya_vasculopathy",
      progression: 0.85,
      chronicityMonths: 48,
      edemaFactor: 0.4,
      meanArterialPressureMmHg: 90,
    });

    expect(acuteSevere.stenosisPct).toBeCloseTo(83.0, 6);
    expect(acuteSevere.poiseuilleConductance).toBeLessThan(0.002);
    expect(acuteSevere.equilibriumIcpMmHg).toBeLessThan(12.0);
    // Hemodynamic decompensation via CVR exhaustion despite near-normal ICP!
    expect(acuteSevere.cerebrovascularReservePct).toBeLessThan(25.0);
    expect(chronicSevere.collateralRecruitmentPct).toBeGreaterThan(
      acuteSevere.collateralRecruitmentPct,
    );
    expect(chronicSevere.cerebrovascularReservePct).toBeGreaterThan(
      acuteSevere.cerebrovascularReservePct,
    );
  });

  it("enforces strict monotonicity of ICP with progression, exact CPP = max(0, MAP - ICP), and monotonic Langfitt curves across all pathologies", () => {
    const codes: PathologyCode[] = [0, 1, 2, 3, 4];
    const progs = [0.0, 0.2, 0.4, 0.6, 0.8, 1.0];

    for (const code of codes) {
      let prevIcp = 0.0;
      for (const p of progs) {
        const map = 88.0;
        const r = solvePathologyHomeostasis({
          pathologyId: code,
          progression: p,
          chronicityMonths: 12,
          edemaFactor: 0.5,
          meanArterialPressureMmHg: map,
        });

        expect(r.equilibriumIcpMmHg).toBeGreaterThanOrEqual(prevIcp - 1e-12);
        expect(r.equilibriumIcpMmHg).toBeGreaterThanOrEqual(10.0);
        expect(r.equilibriumIcpMmHg).toBeLessThanOrEqual(85.0);
        expect(r.cppMmHg).toBeCloseTo(Math.max(0.0, map - r.equilibriumIcpMmHg), 12);
        expect(r.complianceReservePct).toBeGreaterThanOrEqual(0.0);
        expect(r.complianceReservePct).toBeLessThanOrEqual(100.0);
        expect(r.cerebrovascularReservePct).toBeGreaterThanOrEqual(0.0);
        expect(r.cerebrovascularReservePct).toBeLessThanOrEqual(100.0);

        for (let i = 1; i < PATHOLOGY_LANGFITT_POINTS; i++) {
          expect(r.langfittIcpMmHg[i]!).toBeGreaterThanOrEqual(r.langfittIcpMmHg[i - 1]! - 1e-12);
        }
        prevIcp = r.equilibriumIcpMmHg;
      }
    }
  });
});
