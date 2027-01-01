#!/usr/bin/env python3
"""Build millimeter-accurate MNI152 anatomical .glb meshes + hybrid 3D SDF grid for SimForge Stage 2.

Sources (all open scientific research atlases — zero patient DICOM data):
  - FreeSurfer fsaverage5 pial surfaces + sulcal depth (cortex L/R with real gyri, sulci & Sylvian fissure)
  - ICBM152 2009c 1mm asymmetric template (ventricles, brainstem, inner cranial vault, outer head contour)
  - AAL3v2 subcortical & cerebellar parcellation (thalamus, caudate, putamen, pallidum, hippocampus, amygdala, cerebellum)
  - MNI152-registered anatomical spline centerlines (Circle of Willis, MCA/ACA/PCA, dural venous sinuses, CST, optic chiasm)

Coordinate Convention:
  - Input atlases: MNI152 RAS+ (mm): X = Right (+), Y = Anterior (+), Z = Superior (+), origin = Anterior Commissure.
  - SimForge 3D (Three.js Y-up, mm): x = X_mni, y = Z_mni, z = Y_mni (triangle winding flipped to preserve outward normals).
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path
from typing import Any

import nibabel as nib
import numpy as np
import trimesh
from nilearn import datasets, surface
from scipy import ndimage
from scipy.interpolate import CubicSpline
from skimage.measure import marching_cubes

CACHE_DIR = Path("/opt/simforge/tools/anatomy-pipeline/atlas_cache")
OUT_DIR = Path("/opt/simforge/apps/web/public/anatomy")
CORE_DATA_DIR = Path("/opt/simforge/packages/sim-core-ts/src/generated")
BLOOD_DATA_DIR = Path("/opt/simforge/packages/sim-blood")


def mni_to_sim3d(pts: np.ndarray) -> np.ndarray:
    """Convert (..., 3) MNI152 [X_R, Y_A, Z_S] -> SimForge 3D [X_R, Y_S, Z_A]."""
    out = np.empty_like(pts, dtype=np.float32)
    out[..., 0] = pts[..., 0]
    out[..., 1] = pts[..., 2]
    out[..., 2] = pts[..., 1]
    return out


def flip_faces(faces: np.ndarray) -> np.ndarray:
    """Flip triangle winding after reflection (det=-1) so outward normals stay outward."""
    return faces[:, [0, 2, 1]].astype(np.int32)


def make_mesh(
    verts_mni: np.ndarray,
    faces_mni: np.ndarray,
    rgba: tuple[int, int, int, int],
    *,
    vertex_colors: np.ndarray | None = None,
    smooth_iters: int = 0,
    decimate_ratio: float | None = None,
) -> trimesh.Trimesh:
    verts = mni_to_sim3d(np.asarray(verts_mni, dtype=np.float32))
    faces = flip_faces(np.asarray(faces_mni, dtype=np.int32))
    mesh = trimesh.Trimesh(vertices=verts, faces=faces, process=True)
    if smooth_iters > 0 and len(mesh.vertices) > 10:
        trimesh.smoothing.filter_taubin(mesh, lamb=0.5, nu=-0.53, iterations=smooth_iters)
    if decimate_ratio is not None and 0.05 < decimate_ratio < 0.98 and len(mesh.faces) > 600:
        try:
            target = max(400, int(len(mesh.faces) * decimate_ratio))
            mesh = mesh.simplify_quadric_decimation(face_count=target)
        except Exception:
            pass
    mesh.fix_normals()
    if vertex_colors is not None and len(vertex_colors) == len(mesh.vertices):
        mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=vertex_colors)
    else:
        vc = np.tile(np.array(rgba, dtype=np.uint8), (len(mesh.vertices), 1))
        mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=vc)
    return mesh


def extract_isosurface_mni(
    vol: np.ndarray,
    affine: np.ndarray,
    level: float = 0.5,
    step_size: int = 1,
    keep_top_k: int | None = None,
    min_voxels: int = 40,
) -> tuple[np.ndarray, np.ndarray]:
    """Run marching cubes on a 3D binary/prob volume and map vertices to MNI152 mm."""
    if keep_top_k is not None:
        labeled, n_comp = ndimage.label(vol >= level)
        if n_comp > 0:
            sizes = ndimage.sum(vol >= level, labeled, range(1, n_comp + 1))
            order = np.argsort(sizes)[::-1]
            keep = set()
            for idx in order[:keep_top_k]:
                if sizes[idx] >= min_voxels:
                    keep.add(int(idx) + 1)
            mask = np.isin(labeled, list(keep))
            vol = np.where(mask, vol, 0.0)
    vol_smooth = ndimage.gaussian_filter(vol.astype(np.float32), sigma=0.75)
    verts_vox, faces, _, _ = marching_cubes(vol_smooth, level=level, step_size=step_size)
    # Apply affine to convert voxel indices -> MNI152 mm
    ones = np.ones((len(verts_vox), 1), dtype=np.float64)
    verts_mni = (np.hstack([verts_vox, ones]) @ affine.T)[:, :3].astype(np.float32)
    # If affine has negative determinant (e.g. AAL X=-2), flip faces so marching cubes stays outward
    if np.linalg.det(affine[:3, :3]) < 0:
        faces = faces[:, [0, 2, 1]]
    return verts_mni, faces.astype(np.int32)


def sweep_tube_mni(
    ctrl_pts_mni: list[list[float]],
    radii_mm: list[float],
    *,
    samples: int = 24,
    radial_segs: int = 10,
) -> tuple[np.ndarray, np.ndarray, list[dict[str, Any]]]:
    """Sweep a smooth anatomical tube along MNI152 control points; also return analytical capsule segments."""
    pts = np.asarray(ctrl_pts_mni, dtype=np.float64)
    rads = np.asarray(radii_mm, dtype=np.float64)
    dists = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    if dists[-1] < 1e-4:
        return np.zeros((0, 3), dtype=np.float32), np.zeros((0, 3), dtype=np.int32), []
    t_ctrl = dists / dists[-1]
    t_eval = np.linspace(0.0, 1.0, max(4, samples))
    if len(pts) >= 3:
        cs_xyz = CubicSpline(t_ctrl, pts, axis=0, bc_type="natural")
        cs_r = CubicSpline(t_ctrl, rads, bc_type="natural")
        center = cs_xyz(t_eval)
        r_eval = np.clip(cs_r(t_eval), 0.35, 12.0)
    else:
        center = np.array([pts[0] * (1 - u) + pts[-1] * u for u in t_eval])
        r_eval = np.interp(t_eval, t_ctrl, rads)

    # Parallel-transport Frenet frame along curve for twist-free smooth tubes
    tangents = np.gradient(center, axis=0)
    tangents /= np.maximum(np.linalg.norm(tangents, axis=1, keepdims=True), 1e-8)

    ref = np.array([0.0, 0.0, 1.0]) if abs(tangents[0, 2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    n_vec = np.cross(tangents[0], ref)
    n_vec /= np.linalg.norm(n_vec)
    b_vec = np.cross(tangents[0], n_vec)

    angles = np.linspace(0.0, 2.0 * math.pi, radial_segs, endpoint=False)
    cos_a = np.cos(angles)
    sin_a = np.sin(angles)

    rings = []
    for i in range(len(center)):
        if i > 0:
            t_prev, t_cur = tangents[i - 1], tangents[i]
            axis = np.cross(t_prev, t_cur)
            sin_t = np.linalg.norm(axis)
            if sin_t > 1e-6:
                axis /= sin_t
                cos_t = float(np.clip(np.dot(t_prev, t_cur), -1.0, 1.0))
                # Rodrigues rotation of n_vec
                n_vec = (
                    n_vec * cos_t
                    + np.cross(axis, n_vec) * sin_t
                    + axis * np.dot(axis, n_vec) * (1.0 - cos_t)
                )
            n_vec -= tangents[i] * np.dot(n_vec, tangents[i])
            n_vec /= max(np.linalg.norm(n_vec), 1e-8)
            b_vec = np.cross(tangents[i], n_vec)
        ring = center[i] + r_eval[i] * (cos_a[:, None] * n_vec[None, :] + sin_a[:, None] * b_vec[None, :])
        rings.append(ring)

    verts = np.vstack(rings).astype(np.float32)
    faces: list[list[int]] = []
    n_rings = len(rings)
    for i in range(n_rings - 1):
        b0 = i * radial_segs
        b1 = (i + 1) * radial_segs
        for j in range(radial_segs):
            jn = (j + 1) % radial_segs
            faces.append([b0 + j, b1 + j, b1 + jn])
            faces.append([b0 + j, b1 + jn, b0 + jn])

    # End caps
    c_start_idx = len(verts)
    c_end_idx = len(verts) + 1
    verts = np.vstack([verts, center[0:1].astype(np.float32), center[-1:].astype(np.float32)])
    for j in range(radial_segs):
        jn = (j + 1) % radial_segs
        faces.append([c_start_idx, jn, j])
        last_base = (n_rings - 1) * radial_segs
        faces.append([c_end_idx, last_base + j, last_base + jn])

    # Compact analytical capsule chain (downsample to ~6-10 segments per vessel for ultra-fast Monte Carlo)
    cap_stride = max(1, (len(center) - 1) // min(8, max(3, len(ctrl_pts_mni) + 1)))
    cap_indices = list(range(0, len(center) - 1, cap_stride))
    if cap_indices[-1] != len(center) - 1:
        cap_indices.append(len(center) - 1)
    capsules: list[dict[str, Any]] = []
    for k in range(len(cap_indices) - 1):
        i0, i1 = cap_indices[k], cap_indices[k + 1]
        a3 = mni_to_sim3d(center[i0])
        b3 = mni_to_sim3d(center[i1])
        r_mid = float(0.5 * (r_eval[i0] + r_eval[i1]))
        capsules.append({
            "a": [round(float(a3[0]), 2), round(float(a3[1]), 2), round(float(a3[2]), 2)],
            "b": [round(float(b3[0]), 2), round(float(b3[1]), 2), round(float(b3[2]), 2)],
            "radiusMm": round(r_mid, 2),
        })
    return verts, np.asarray(faces, dtype=np.int32), capsules


def build_vascular_and_tract_geometry() -> tuple[
    trimesh.Trimesh,
    trimesh.Trimesh,
    trimesh.Trimesh,
    list[dict[str, Any]],
]:
    """Build MNI152-registered arterial tree (Circle of Willis + MCA/ACA/PCA), venous sinuses, and white-matter tracts."""
    arterial_specs: list[tuple[str, str, list[list[float]], list[float]]] = [
        # Right & Left Internal Carotid Artery (ICA: petrous -> cavernous -> supraclinoid -> terminus)
        ("ica_r", "Right Internal Carotid Artery (ICA)", [[10, -2, -34], [11, 2, -24], [10, 8, -17], [11, 4, -12]], [2.2, 2.1, 2.0, 1.9]),
        ("ica_l", "Left Internal Carotid Artery (ICA)", [[-10, -2, -34], [-11, 2, -24], [-10, 8, -17], [-11, 4, -12]], [2.2, 2.1, 2.0, 1.9]),
        # MCA M1 -> M2 insular superior/inferior trunks riding inside the real MNI152 Sylvian fissure
        ("mca_m1_r", "Right MCA M1 Trunk", [[11, 4, -12], [20, 6, -11], [30, 8, -9], [38, 8, -5]], [1.7, 1.55, 1.45, 1.3]),
        ("mca_m2_sup_r", "Right MCA M2 Superior Sylvian Trunk", [[38, 8, -5], [44, 6, 3], [48, -4, 11], [52, -16, 17], [56, -28, 22]], [1.25, 1.15, 1.0, 0.9, 0.75]),
        ("mca_m2_inf_r", "Right MCA M2 Inferior Sylvian Trunk", [[38, 8, -5], [46, 2, -2], [53, -10, 2], [58, -24, 6], [56, -38, 12]], [1.2, 1.1, 0.95, 0.85, 0.7]),
        ("mca_m1_l", "Left MCA M1 Trunk", [[-11, 4, -12], [-20, 6, -11], [-30, 8, -9], [-38, 8, -5]], [1.7, 1.55, 1.45, 1.3]),
        ("mca_m2_sup_l", "Left MCA M2 Superior Sylvian Trunk", [[-38, 8, -5], [-44, 6, 3], [-48, -4, 11], [-52, -16, 17], [-56, -28, 22]], [1.25, 1.15, 1.0, 0.9, 0.75]),
        ("mca_m2_inf_l", "Left MCA M2 Inferior Sylvian Trunk", [[-38, 8, -5], [-46, 2, -2], [-53, -10, 2], [-58, -24, 6], [-56, -38, 12]], [1.2, 1.1, 0.95, 0.85, 0.7]),
        # ACA A1 + AComA + A2 Pericallosal (wrapping corpus callosum genu/body)
        ("aca_a1_r", "Right ACA A1 Segment", [[11, 4, -12], [6, 10, -11], [2, 14, -10]], [1.2, 1.1, 1.05]),
        ("aca_a1_l", "Left ACA A1 Segment", [[-11, 4, -12], [-6, 10, -11], [-2, 14, -10]], [1.2, 1.1, 1.05]),
        ("acoma", "Anterior Communicating Artery (AComA)", [[-2.5, 14, -10], [0, 14.5, -10], [2.5, 14, -10]], [0.95, 0.95, 0.95]),
        ("aca_a2_r", "Right ACA A2 Pericallosal Artery", [[2, 14, -10], [2.5, 28, -2], [3, 35, 10], [3, 24, 24], [3, 2, 31], [3, -24, 30]], [1.05, 1.0, 0.95, 0.9, 0.8, 0.7]),
        ("aca_a2_l", "Left ACA A2 Pericallosal Artery", [[-2, 14, -10], [-2.5, 28, -2], [-3, 35, 10], [-3, 24, 24], [-3, 2, 31], [-3, -24, 30]], [1.05, 1.0, 0.95, 0.9, 0.8, 0.7]),
        # Vertebrobasilar + PCA + PComA
        ("vert_r", "Right Vertebral Artery", [[9, -32, -56], [6, -26, -48], [1, -20, -42]], [1.45, 1.4, 1.35]),
        ("vert_l", "Left Vertebral Artery", [[-9, -32, -56], [-6, -26, -48], [-1, -20, -42]], [1.45, 1.4, 1.35]),
        ("basilar", "Basilar Artery", [[0, -20, -42], [0, -16, -32], [0, -13, -22], [0, -11, -14]], [1.85, 1.8, 1.75, 1.7]),
        ("pca_r", "Right Posterior Cerebral Artery (PCA P1-P2)", [[0, -11, -14], [7, -12, -14], [15, -20, -13], [16, -36, -10], [12, -58, -4]], [1.2, 1.15, 1.05, 0.95, 0.8]),
        ("pca_l", "Left Posterior Cerebral Artery (PCA P1-P2)", [[0, -11, -14], [-7, -12, -14], [-15, -20, -13], [-16, -36, -10], [-12, -58, -4]], [1.2, 1.15, 1.05, 0.95, 0.8]),
        ("pcoma_r", "Right Posterior Communicating Artery (PComA)", [[11, 4, -12], [9, -4, -13], [7, -12, -14]], [0.85, 0.8, 0.85]),
        ("pcoma_l", "Left Posterior Communicating Artery (PComA)", [[-11, 4, -12], [-9, -4, -13], [-7, -12, -14]], [0.85, 0.8, 0.85]),
        ("sca_r", "Right Superior Cerebellar Artery (SCA)", [[0, -12, -16], [10, -16, -17], [18, -28, -19]], [0.9, 0.8, 0.7]),
        ("sca_l", "Left Superior Cerebellar Artery (SCA)", [[0, -12, -16], [-10, -16, -17], [-18, -28, -19]], [0.9, 0.8, 0.7]),
    ]

    venous_specs: list[tuple[str, str, list[list[float]], list[float]]] = [
        # Superior Sagittal Sinus arching along inner vertex midline to Torcula
        ("sss", "Superior Sagittal Sinus", [[0, 62, 14], [0, 56, 44], [0, 26, 70], [0, -18, 79], [0, -64, 68], [0, -96, 36], [0, -102, -8]], [1.8, 2.5, 3.2, 3.8, 4.2, 4.5, 4.8]),
        # Transverse & Sigmoid Sinuses (L/R)
        ("transverse_r", "Right Transverse-Sigmoid Sinus", [[0, -102, -8], [24, -96, -10], [48, -76, -12], [54, -52, -20], [46, -42, -36], [34, -36, -48]], [4.2, 3.6, 3.3, 3.2, 3.0, 2.8]),
        ("transverse_l", "Left Transverse-Sigmoid Sinus", [[0, -102, -8], [-24, -96, -10], [-48, -76, -12], [-54, -52, -20], [-46, -42, -36], [-34, -36, -48]], [4.2, 3.6, 3.3, 3.2, 3.0, 2.8]),
        # Straight Sinus + Vein of Galen + Internal Cerebral Veins
        ("straight_sinus", "Straight Sinus & Vein of Galen", [[0, -100, -8], [0, -72, 2], [0, -44, 10], [0, -28, 12]], [3.0, 2.5, 2.2, 2.0]),
        ("icv_r", "Right Internal Cerebral Vein", [[0, -28, 12], [4, -14, 13], [5, -2, 11]], [1.3, 1.15, 1.0]),
        ("icv_l", "Left Internal Cerebral Vein", [[0, -28, 12], [-4, -14, 13], [-5, -2, 11]], [1.3, 1.15, 1.0]),
        # Superficial Sylvian Vein (L/R)
        ("sylvian_vein_r", "Right Superficial Sylvian Vein", [[24, 12, -14], [46, 10, -4], [58, -6, 6], [62, -22, 14]], [1.5, 1.4, 1.3, 1.1]),
        ("sylvian_vein_l", "Left Superficial Sylvian Vein", [[-24, 12, -14], [-46, 10, -4], [-58, -6, 6], [-62, -22, 14]], [1.5, 1.4, 1.3, 1.1]),
    ]

    tract_specs: list[tuple[str, str, list[list[float]], list[float]]] = [
        # Corticospinal Tracts (tapered crown -> corona radiata -> posterior limb IC -> cerebral peduncle -> pons)
        ("cst_r", "Right Corticospinal Tract (CST)", [[28, -20, 58], [26, -18, 36], [22, -14, 12], [15, -17, -8], [8, -19, -24], [5, -22, -40]], [2.2, 3.4, 3.2, 3.0, 2.7, 2.2]),
        ("cst_l", "Left Corticospinal Tract (CST)", [[-28, -20, 58], [-26, -18, 36], [-22, -14, 12], [-15, -17, -8], [-8, -19, -24], [-5, -22, -40]], [2.2, 3.4, 3.2, 3.0, 2.7, 2.2]),
        # Arcuate Fasciculus (L/R)
        ("arcuate_r", "Right Arcuate Fasciculus", [[44, 16, 14], [42, -6, 28], [44, -34, 24], [48, -42, 4], [48, -26, -12]], [2.4, 2.9, 2.9, 2.5, 2.0]),
        ("arcuate_l", "Left Arcuate Fasciculus", [[-44, 16, 14], [-42, -6, 28], [-44, -34, 24], [-48, -42, 4], [-48, -26, -12]], [2.4, 2.9, 2.9, 2.5, 2.0]),
        # Optic Nerves, Chiasm & Optic Tracts (CN II — critical landmark above tuberculum sellae!)
        ("optic_r", "Right Optic Nerve & Tract (CN II)", [[14, 26, -16], [5, 10, -14], [0, 4, -13], [10, -4, -11], [19, -18, -8]], [1.8, 2.0, 2.3, 1.9, 1.7]),
        ("optic_l", "Left Optic Nerve & Tract (CN II)", [[-14, 26, -16], [-5, 10, -14], [0, 4, -13], [-10, -4, -11], [-19, -18, -8]], [1.8, 2.0, 2.3, 1.9, 1.7]),
    ]

    # Stage 3 Basal Cranial Nerves (CN II optic chiasm, CN III oculomotor at tentorial notch, CN V trigeminal, CN VII/VIII CPA)
    nerve_specs: list[tuple[str, str, list[list[float]], list[float]]] = [
        ("cn2_r", "CN II Right Optic Nerve & Chiasm", [[15, 28, -16], [6, 12, -14], [0, 4, -13], [9, -4, -11], [18, -18, -8]], [1.6, 1.8, 2.1, 1.7, 1.5]),
        ("cn2_l", "CN II Left Optic Nerve & Chiasm", [[-15, 28, -16], [-6, 12, -14], [0, 4, -13], [-9, -4, -11], [-18, -18, -8]], [1.6, 1.8, 2.1, 1.7, 1.5]),
        ("cn3_r", "CN III Right Oculomotor Nerve (Tentorial Notch)", [[3.5, -14, -15.5], [7, -8, -16.5], [10.5, -1, -17.5], [12, 6, -18]], [1.1, 1.05, 1.0, 0.95]),
        ("cn3_l", "CN III Left Oculomotor Nerve (Tentorial Notch)", [[-3.5, -14, -15.5], [-7, -8, -16.5], [-10.5, -1, -17.5], [-12, 6, -18]], [1.1, 1.05, 1.0, 0.95]),
        ("cn5_r", "CN V Right Trigeminal Nerve (Prepoutine -> Meckel Cave)", [[11, -22, -26], [15, -15, -25.5], [18, -7, -25]], [1.7, 1.6, 1.5]),
        ("cn5_l", "CN V Left Trigeminal Nerve (Prepontine -> Meckel Cave)", [[-11, -22, -26], [-15, -15, -25.5], [-18, -7, -25]], [1.7, 1.6, 1.5]),
        ("cn78_r", "CN VII/VIII Right Facial-Vestibulocochlear Complex (CPA)", [[12, -30, -34], [21, -28, -34], [31, -24, -34]], [1.3, 1.25, 1.2]),
        ("cn78_l", "CN VII/VIII Left Facial-Vestibulocochlear Complex (CPA)", [[-12, -30, -34], [-21, -28, -34], [-31, -24, -34]], [1.3, 1.25, 1.2]),
    ]

    analytical_chains: list[dict[str, Any]] = []

    def build_group(
        specs: list[tuple[str, str, list[list[float]], list[float]]],
        category: str,
        rgba: tuple[int, int, int, int],
        *,
        include_in_chains: bool = True,
    ) -> trimesh.Trimesh:
        meshes: list[trimesh.Trimesh] = []
        for sid, sname, pts, rads in specs:
            v, f, caps = sweep_tube_mni(pts, rads, samples=22, radial_segs=10)
            if len(v) > 0:
                meshes.append(make_mesh(v, f, rgba))
                if include_in_chains:
                    analytical_chains.append({
                        "id": sid,
                        "name": sname,
                        "category": category,
                        "segments": caps,
                    })
        return trimesh.util.concatenate(meshes)

    art_mesh = build_group(arterial_specs, "vessel", (228, 52, 68, 255))
    ven_mesh = build_group(venous_specs, "vessel", (64, 118, 224, 255))
    tract_mesh = build_group(tract_specs, "tract", (244, 196, 78, 255))
    nerve_mesh = build_group(nerve_specs, "tract", (250, 232, 118, 255), include_in_chains=False)
    return art_mesh, ven_mesh, tract_mesh, nerve_mesh, analytical_chains


def build_dura_falx_tentorium_and_foramen() -> tuple[trimesh.Trimesh, trimesh.Trimesh]:
    """Build rigid anatomical Falx Cerebri, Tentorium Cerebelli (with tentorial incisura), and Foramen Magnum rim in MNI152 mm."""
    # 1. Falx Cerebri: thin midline sickle partition (X_mni in [-0.75, +0.75]) between superior vault ridge and inferior free margin
    n_u = 28
    # Outer (superior) arch along SSS from crista galli to torcula
    outer_pts = np.array([
        [0.0, 62.0, 12.0],
        [0.0, 56.0, 44.0],
        [0.0, 26.0, 70.0],
        [0.0, -18.0, 78.0],
        [0.0, -64.0, 67.0],
        [0.0, -96.0, 35.0],
        [0.0, -100.0, -8.0],
    ])
    # Inner (inferior free) arch clearing corpus callosum genu/body/splenium -> straight sinus
    inner_pts = np.array([
        [0.0, 54.0, 2.0],
        [0.0, 44.0, 16.0],
        [0.0, 22.0, 32.0],
        [0.0, -12.0, 34.0],
        [0.0, -40.0, 22.0],
        [0.0, -66.0, 6.0],
        [0.0, -98.0, -8.0],
    ])
    t_in = np.linspace(0.0, 1.0, len(outer_pts))
    t_eval = np.linspace(0.0, 1.0, n_u)
    cs_out = CubicSpline(t_in, outer_pts, axis=0)(t_eval)
    cs_inn = CubicSpline(t_in, inner_pts, axis=0)(t_eval)

    falx_verts: list[list[float]] = []
    falx_faces: list[list[int]] = []
    half_t = 0.65
    for i in range(n_u):
        o = cs_out[i]
        inn = cs_inn[i]
        falx_verts.append([half_t, float(o[1]), float(o[2])])
        falx_verts.append([half_t, float(inn[1]), float(inn[2])])
        falx_verts.append([-half_t, float(o[1]), float(o[2])])
        falx_verts.append([-half_t, float(inn[1]), float(inn[2])])
    for i in range(n_u - 1):
        b0 = i * 4
        b1 = (i + 1) * 4
        # Right face (+X)
        falx_faces.append([b0 + 0, b1 + 0, b1 + 1])
        falx_faces.append([b0 + 0, b1 + 1, b0 + 1])
        # Left face (-X)
        falx_faces.append([b0 + 2, b1 + 3, b1 + 2])
        falx_faces.append([b0 + 2, b0 + 3, b1 + 3])
        # Inferior free edge
        falx_faces.append([b0 + 1, b1 + 1, b1 + 3])
        falx_faces.append([b0 + 1, b1 + 3, b0 + 3])

    falx_mesh = make_mesh(np.asarray(falx_verts, dtype=np.float32), np.asarray(falx_faces, dtype=np.int32), (214, 218, 228, 255))

    # 2. Tentorium Cerebelli (L/R pitched membrane with anterior U-shaped tentorial incisura around midbrain)
    tent_meshes: list[trimesh.Trimesh] = [falx_mesh]
    for side in (-1.0, 1.0):
        # Angular sweep around midbrain/posterior fossa from anterior clinoid attachment (-16 deg) to torcula (90 deg)
        n_ang = 20
        n_rad = 6
        tv: list[list[float]] = []
        tf: list[list[int]] = []
        for ia in range(n_ang):
            u = ia / (n_ang - 1)  # 0 = anterior petrous apex/incisura edge, 1 = posterior torcula/straight sinus
            # Inner free margin (incisura -> straight sinus apex)
            if u < 0.45:
                s = u / 0.45
                ix = side * (12.0 + 4.5 * math.sin(s * math.pi))
                iy = -10.0 - 34.0 * s
                iz = -14.0 + 22.0 * s
            else:
                s = (u - 0.45) / 0.55
                ix = side * (12.0 * (1.0 - s) + 0.8 * s)
                iy = -44.0 - 54.0 * s
                iz = 8.0 - 16.0 * s
            # Outer attached rim (petrous ridge -> transverse sinus -> torcula)
            ox = side * (26.0 * (1.0 - u) ** 1.3 + 56.0 * math.sin(u * math.pi * 0.85) + 1.0 * (u ** 2))
            oy = -20.0 - 80.0 * u
            oz = -22.0 + 12.0 * u - 4.0 * math.sin(u * math.pi)
            for ir in range(n_rad):
                v = ir / (n_rad - 1)
                px = ix * (1.0 - v) + ox * v
                py = iy * (1.0 - v) + oy * v
                # Slight upward tent-like dome curvature
                pz = iz * (1.0 - v) + oz * v + 3.0 * math.sin(v * math.pi)
                tv.append([px, py, pz])
        for ia in range(n_ang - 1):
            for ir in range(n_rad - 1):
                p00 = ia * n_rad + ir
                p10 = (ia + 1) * n_rad + ir
                p01 = ia * n_rad + (ir + 1)
                p11 = (ia + 1) * n_rad + (ir + 1)
                if side > 0:
                    tf.append([p00, p10, p11])
                    tf.append([p00, p11, p01])
                else:
                    tf.append([p00, p11, p10])
                    tf.append([p00, p01, p11])
        tent_meshes.append(make_mesh(np.asarray(tv, dtype=np.float32), np.asarray(tf, dtype=np.int32), (206, 212, 226, 255)))

    dura_mesh = trimesh.util.concatenate(tent_meshes)

    # 3. Foramen Magnum Rim (bony posterior fossa exit gate for tonsillar herniation tracking, centered at [0, -34, -60] MNI)
    n_ring = 36
    angles = np.linspace(0.0, 2.0 * math.pi, n_ring, endpoint=False)
    fm_pts = [
        [float(16.5 * math.cos(a)), float(-34.0 + 19.5 * math.sin(a)), float(-61.0 + 2.0 * math.cos(a))]
        for a in angles
    ]
    fm_pts.append(fm_pts[0])
    fm_rads = [2.4] * len(fm_pts)
    fv, ff, _ = sweep_tube_mni(fm_pts, fm_rads, samples=36, radial_segs=8)
    foramen_mesh = make_mesh(fv, ff, (218, 214, 200, 255))
    return dura_mesh, foramen_mesh


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DATA_DIR.mkdir(parents=True, exist_ok=True)

    print("1. Loading FreeSurfer fsaverage5 pial cortex + sulcal depth...")
    fs = datasets.fetch_surf_fsaverage(mesh="fsaverage5", data_dir=str(CACHE_DIR))
    cortex_meshes: dict[str, trimesh.Trimesh] = {}
    for side in ("left", "right"):
        coords, faces = surface.load_surf_mesh(fs[f"pial_{side}"])
        sulc = surface.load_surf_data(fs[f"sulc_{side}"])
        # Map sulcal depth [-1.5 gyral crown .. +1.5 deep sulcus] -> warm anatomical cortical shading
        # Gyral crowns: warm pale coral-ivory (226, 186, 174); deep sulcal valleys: muted dusty rose-slate (138, 92, 92)
        t = np.clip((sulc + 1.1) / 2.2, 0.0, 1.0)
        r = (228 * (1 - t) + 132 * t).astype(np.uint8)
        g = (188 * (1 - t) + 88 * t).astype(np.uint8)
        b = (176 * (1 - t) + 92 * t).astype(np.uint8)
        a = np.full_like(r, 255, dtype=np.uint8)
        vc = np.stack([r, g, b, a], axis=1)
        cortex_meshes[f"cortex_{side}"] = make_mesh(
            coords,
            faces,
            (215, 170, 160, 255),
            vertex_colors=vc,
        )
        print(f"   cortex_{side}: {len(cortex_meshes[f'cortex_{side}'].vertices)} verts, {len(cortex_meshes[f'cortex_{side}'].faces)} faces")

    print("2. Loading ICBM152 2009c 1mm + AAL3v2 volumetric atlases...")
    icbm = datasets.fetch_icbm152_2009(data_dir=str(CACHE_DIR))
    t1_img = nib.load(icbm["t1"])
    csf_img = nib.load(icbm["csf"])
    gm_img = nib.load(icbm["gm"])
    wm_img = nib.load(icbm["wm"])
    mask_img = nib.load(icbm["mask"])
    aff = t1_img.affine

    t1 = t1_img.get_fdata(dtype=np.float32)
    csf = csf_img.get_fdata(dtype=np.float32)
    gm = gm_img.get_fdata(dtype=np.float32)
    wm = wm_img.get_fdata(dtype=np.float32)
    bmask = mask_img.get_fdata(dtype=np.float32) > 0.5

    aal = datasets.fetch_atlas_aal(data_dir=str(CACHE_DIR))
    aal_img = nib.load(aal.maps)
    aal_data = np.round(aal_img.get_fdata()).astype(np.int32)
    aal_aff = aal_img.affine

    # Coordinate grids in MNI152 mm for ICBM152 1mm volume
    nx, ny, nz = t1.shape
    xm = np.arange(nx, dtype=np.float32) + aff[0, 3]
    ym = np.arange(ny, dtype=np.float32) + aff[1, 3]
    zm = np.arange(nz, dtype=np.float32) + aff[2, 3]
    X3, Y3, Z3 = np.meshgrid(xm, ym, zm, indexing="ij")

    # 2a. Ventricles (Lateral + 3rd + Aqueduct + 4th): strictly sub-callosal deep CSF (zero interhemispheric falx leak!)
    print("3. Extracting Ventricles (Lateral, 3rd, Aqueduct, 4th) from ICBM152 1mm CSF...")
    deep_mask = ndimage.binary_erosion(bmask, iterations=12)
    # Anatomical envelope of lateral ventricles (frontal/body/occipital/temporal horns) + 3rd ventricle
    lat_third_env = (
        (np.abs(X3) <= 35.0)
        & (Y3 >= -68.0)
        & (Y3 <= 38.0)
        & (Z3 >= -14.0)
        & (Z3 <= 31.0)
        # Exclude superficial midline interhemispheric fissure anterior to corpus callosum genu / above splenium
        & ~((np.abs(X3) <= 5.0) & (Y3 > 26.0))
        & ~((np.abs(X3) <= 5.0) & (Z3 > 24.0))
        & ~((np.abs(X3) <= 5.0) & (Y3 < -38.0))
        # Exclude Sylvian fissure CSF laterally
        & ~((np.abs(X3) > 26.0) & (Y3 > -22.0) & (Z3 < 8.0))
    )
    fourth_env = (
        (np.abs(X3) <= 11.0)
        & (Y3 >= -50.0)
        & (Y3 <= -34.0)
        & (Z3 >= -42.0)
        & (Z3 <= -20.0)
    )
    vent_seed_vol = np.where((deep_mask & lat_third_env & (csf > 0.48)) | (fourth_env & (csf > 0.40)), csf, 0.0)
    v_vent, f_vent = extract_isosurface_mni(vent_seed_vol, aff, level=0.48, step_size=2, keep_top_k=3, min_voxels=20)
    ventricles_mesh = make_mesh(v_vent, f_vent, (76, 178, 245, 255), smooth_iters=5)
    vent_vol = vent_seed_vol
    print(f"   ventricles: {len(ventricles_mesh.vertices)} verts, {len(ventricles_mesh.faces)} faces")

    # 2b. Cerebellum (AAL3v2 95..120)
    print("4. Extracting Cerebellum, Thalamus & Basal Ganglia from AAL3v2...")
    cereb_mask = ((aal_data >= 95) & (aal_data <= 120)).astype(np.float32)
    v_cer, f_cer = extract_isosurface_mni(cereb_mask, aal_aff, level=0.45, step_size=1, keep_top_k=1)
    cerebellum_mesh = make_mesh(v_cer, f_cer, (186, 146, 142, 255), smooth_iters=4, decimate_ratio=0.55)
    print(f"   cerebellum: {len(cerebellum_mesh.vertices)} verts, {len(cerebellum_mesh.faces)} faces")

    # 2c. Thalamus (AAL3v2 121..150)
    thal_mask = ((aal_data >= 121) & (aal_data <= 150)).astype(np.float32)
    v_th, f_th = extract_isosurface_mni(thal_mask, aal_aff, level=0.45, step_size=1, keep_top_k=2)
    thalamus_mesh = make_mesh(v_th, f_th, (168, 128, 214, 255), smooth_iters=4, decimate_ratio=0.6)
    print(f"   thalamus: {len(thalamus_mesh.vertices)} verts, {len(thalamus_mesh.faces)} faces")

    # 2d. Basal Ganglia & Limbic (Caudate 75-76, Putamen 77-78, Pallidum 79-80, Hippocampus 41-42, Amygdala 45-46)
    bg_ids = [41, 42, 45, 46, 75, 76, 77, 78, 79, 80]
    bg_mask = np.isin(aal_data, bg_ids).astype(np.float32)
    v_bg, f_bg = extract_isosurface_mni(bg_mask, aal_aff, level=0.45, step_size=1, keep_top_k=4)
    deep_nuclei_mesh = make_mesh(v_bg, f_bg, (124, 152, 216, 255), smooth_iters=4, decimate_ratio=0.55)
    print(f"   deep_nuclei: {len(deep_nuclei_mesh.vertices)} verts, {len(deep_nuclei_mesh.faces)} faces")

    # 2e. Brainstem (Midbrain + Pons + Medulla) from ICBM152 1mm parenchymal mask excluding cerebellum
    print("5. Extracting Brainstem & Inner/Outer Cranial Vault from ICBM152 1mm...")
    # Map AAL cerebellum mask onto ICBM152 1mm grid to cleanly carve posterior border
    from scipy.ndimage import affine_transform

    aal_inv = np.linalg.inv(aal_aff)
    m_icbm_to_aal = aal_inv @ aff
    cereb_on_icbm = affine_transform(
        cereb_mask,
        m_icbm_to_aal[:3, :3],
        offset=m_icbm_to_aal[:3, 3],
        output_shape=t1.shape,
        order=1,
    ) > 0.25
    parenchyma = (wm + gm) > 0.55
    # Organic midbrain-pons-medulla envelope (no flat box cuts!)
    midbrain_pons_ellipsoid = (
        ((X3 / 21.0) ** 2 + ((Y3 + 23.0) / 19.0) ** 2 + ((Z3 + 24.0) / 26.0) ** 2) <= 1.0
    )
    medulla_col = (
        ((X3 / 13.0) ** 2 + ((Y3 + 31.0) / 13.0) ** 2) <= 1.0
    ) & (Z3 >= -68.0) & (Z3 <= -34.0)
    bs_box = (
        (midbrain_pons_ellipsoid | medulla_col)
        & (~ndimage.binary_dilation(cereb_on_icbm, iterations=2))
        & (csf < 0.35)
    )
    bs_vol = np.where(parenchyma & bs_box, 1.0, 0.0)
    bs_vol = ndimage.binary_closing(bs_vol > 0.5, iterations=2).astype(np.float32)
    v_bs, f_bs = extract_isosurface_mni(bs_vol, aff, level=0.45, step_size=2, keep_top_k=1)
    brainstem_mesh = make_mesh(v_bs, f_bs, (206, 174, 152, 255), smooth_iters=6)
    print(f"   brainstem: {len(brainstem_mesh.vertices)} verts, {len(brainstem_mesh.faces)} faces")

    # 2f. Inner Cranial Vault (inner table of skull = brain mask dilated 3mm)
    vault_mask = ndimage.binary_dilation(bmask, iterations=3).astype(np.float32)
    v_vault, f_vault = extract_isosurface_mni(vault_mask, aff, level=0.5, step_size=4, keep_top_k=1)
    skull_inner_mesh = make_mesh(v_vault, f_vault, (226, 224, 214, 255), smooth_iters=6)
    print(f"   skull_inner_vault: {len(skull_inner_mesh.vertices)} verts, {len(skull_inner_mesh.faces)} faces")

    # 2g. Outer Cranial Contour (T1 head upper calvarium z >= -36)
    head_mask = ((t1 > 22.0) & (Z3 >= -36.0)).astype(np.float32)
    head_mask = ndimage.binary_fill_holes(head_mask > 0.5).astype(np.float32)
    v_head, f_head = extract_isosurface_mni(head_mask, aff, level=0.5, step_size=5, keep_top_k=1)
    skull_outer_mesh = make_mesh(v_head, f_head, (204, 214, 228, 255), smooth_iters=6)
    print(f"   skull_outer_contour: {len(skull_outer_mesh.vertices)} verts, {len(skull_outer_mesh.faces)} faces")

    # 3. Arterial tree, venous sinuses, white matter tracts, cranial nerves, dura & basal CSF cisterns
    print("6. Sweeping Circle of Willis, Venous Sinuses, Tracts, Cranial Nerves (CN II/III/V/VII-VIII), Dura & Basal Cisterns...")
    art_mesh, ven_mesh, tract_mesh, nerve_mesh, analytical_chains = build_vascular_and_tract_geometry()
    dura_mesh, foramen_mesh = build_dura_falx_tentorium_and_foramen()

    # Basal CSF cisterns (suprasellar, interpeduncular, prepontine, ambient, cisterna magna) from ICBM152 1mm CSF
    basal_cistern_env = (
        (
            # Suprasellar + interpeduncular + prepontine + ambient cisterns
            (np.abs(X3) <= 26.0) & (Y3 >= -44.0) & (Y3 <= 22.0) & (Z3 >= -48.0) & (Z3 <= -8.0)
        )
        | (
            # Cisterna magna behind medulla / below cerebellum
            (np.abs(X3) <= 22.0) & (Y3 >= -68.0) & (Y3 <= -40.0) & (Z3 >= -62.0) & (Z3 <= -38.0)
        )
    )
    cistern_vol = np.where(bmask & basal_cistern_env & (csf > 0.42) & (vent_vol < 0.45), csf, 0.0)
    v_cis, f_cis = extract_isosurface_mni(cistern_vol, aff, level=0.45, step_size=2, keep_top_k=4, min_voxels=30)
    csf_cisterns_mesh = make_mesh(v_cis, f_cis, (34, 211, 238, 255), smooth_iters=4)
    print(
        f"   vessels_arterial: {len(art_mesh.faces)} | vessels_venous: {len(ven_mesh.faces)} | "
        f"cranial_nerves: {len(nerve_mesh.faces)} | dura_falx_tentorium: {len(dura_mesh.faces)} | "
        f"csf_cisterns: {len(csf_cisterns_mesh.faces)} | foramen_magnum: {len(foramen_mesh.faces)}"
    )

    # 4. Assemble named multi-node GLB (16 anatomical & adjacent mechanical layers)
    print("7. Exporting multi-node anatomical GLB (16 layers)...")
    scene = trimesh.Scene()
    nodes = [
        ("cortex_left", cortex_meshes["cortex_left"]),
        ("cortex_right", cortex_meshes["cortex_right"]),
        ("cerebellum", cerebellum_mesh),
        ("brainstem", brainstem_mesh),
        ("ventricles", ventricles_mesh),
        ("thalamus", thalamus_mesh),
        ("deep_nuclei", deep_nuclei_mesh),
        ("white_matter_tracts", tract_mesh),
        ("vessels_arterial", art_mesh),
        ("vessels_venous", ven_mesh),
        ("cranial_nerves", nerve_mesh),
        ("dura_falx_tentorium", dura_mesh),
        ("csf_cisterns", csf_cisterns_mesh),
        ("foramen_magnum_rim", foramen_mesh),
        ("skull_inner_vault", skull_inner_mesh),
        ("skull_outer_contour", skull_outer_mesh),
    ]
    total_faces = 0
    for name, m in nodes:
        scene.add_geometry(m, node_name=name, geom_name=name)
        total_faces += len(m.faces)

    glb_path = OUT_DIR / "mni152_brain_atlas.glb"
    glb_bytes = scene.export(file_type="glb")
    glb_path.write_bytes(glb_bytes)
    print(f"   [OK] Exported {glb_path} ({len(glb_bytes) / 1024:.1f} KB, {total_faces:,} total triangles)")

    # 5. Bake Hybrid Volumetric 3D Signed Distance Grid (in SimForge 3D coordinates: x=X_mni, y=Z_mni, z=Y_mni!)
    print("8. Baking Hybrid 3D Euclidean Signed Distance Grid (Int16, 0.01mm precision)...")
    # Target grid in SimForge 3D (x=MNI_X, y=MNI_Z, z=MNI_Y) at 2.5mm isotropic spacing:
    # MNI X in [-82.5, +82.5] -> 67 voxels
    # MNI Z (Sim3D Y) in [-70.0, +90.0] -> 65 voxels
    # MNI Y (Sim3D Z) in [-112.5, +77.5] -> 77 voxels
    spacing = 2.5
    origin_3d = (-82.5, -70.0, -112.5)  # (x0, y0, z0) in Sim3D mm
    dims_3d = (67, 65, 77)  # (nx, ny, nz) in Sim3D = 335,335 voxels -> ~670 KB per channel!

    # Compute exact 1mm EDT on ICBM152 masks, then sample onto our regular 2.5mm Sim3D grid!
    vent_bin = vent_vol >= 0.45
    bs_bin = bs_vol >= 0.45
    # Map thalamus + deep_nuclei onto ICBM152 1mm grid for critical avoidance volume
    thal_on_icbm = affine_transform(
        (thal_mask + bg_mask) > 0.25,
        m_icbm_to_aal[:3, :3],
        offset=m_icbm_to_aal[:3, 3],
        output_shape=t1.shape,
        order=0,
    ) > 0.5
    deep_critical_bin = bs_bin | thal_on_icbm
    vault_bin = vault_mask >= 0.5

    def signed_edt_1mm(binary_mask: np.ndarray) -> np.ndarray:
        outside = ndimage.distance_transform_edt(~binary_mask)
        inside = ndimage.distance_transform_edt(binary_mask)
        return (outside - inside).astype(np.float32)

    sdf_vent_1mm = signed_edt_1mm(vent_bin)
    sdf_deep_1mm = signed_edt_1mm(deep_critical_bin)
    # For skull inner vault, positive distance = safely INSIDE vault, negative = outside/colliding with bone!
    sdf_vault_inside_1mm = (
        ndimage.distance_transform_edt(vault_bin) - ndimage.distance_transform_edt(~vault_bin)
    ).astype(np.float32)

    # Sample coordinates in ICBM152 voxel indices for every (ix, iy, iz) of our Sim3D grid
    gx = origin_3d[0] + np.arange(dims_3d[0], dtype=np.float32) * spacing  # MNI X
    gy = origin_3d[1] + np.arange(dims_3d[1], dtype=np.float32) * spacing  # MNI Z
    gz = origin_3d[2] + np.arange(dims_3d[2], dtype=np.float32) * spacing  # MNI Y
    GX, GY, GZ = np.meshgrid(gx, gy, gz, indexing="ij")
    # Convert MNI -> ICBM152 voxel indices (affine is identity + translation [-98, -134, -72])
    vx = GX - aff[0, 3]
    vy = GZ - aff[1, 3]  # MNI Y
    vz = GY - aff[2, 3]  # MNI Z
    coords_flat = np.vstack([vx.ravel(), vy.ravel(), vz.ravel()])

    def sample_and_quantize(vol_1mm: np.ndarray, cval: float = 100.0) -> np.ndarray:
        sampled = ndimage.map_coordinates(vol_1mm, coords_flat, order=1, mode="constant", cval=cval)
        # Quantize to Int16 in units of 0.01 mm (range [-327.67, +327.67] mm)
        return np.clip(np.round(sampled * 100.0), -32767, 32767).astype(np.int16)

    q_vent = sample_and_quantize(sdf_vent_1mm, cval=100.0)
    q_deep = sample_and_quantize(sdf_deep_1mm, cval=100.0)
    q_vault = sample_and_quantize(sdf_vault_inside_1mm, cval=-100.0)

    # Pack binary header + 3 Int16 channels (little-endian):
    # Magic "SFG2" (4B), version u32 (4B), nx,ny,nz u32 (12B), origin f32x3 (12B), spacing f32 (4B), scale f32 (4B) = 40 bytes
    sdf_bin_path = OUT_DIR / "mni152_sdf_grid.bin"
    header = struct.pack(
        "<4sIIIIfffff",
        b"SFG2",
        1,
        dims_3d[0],
        dims_3d[1],
        dims_3d[2],
        origin_3d[0],
        origin_3d[1],
        origin_3d[2],
        spacing,
        0.01,
    )
    with sdf_bin_path.open("wb") as f:
        f.write(header)
        f.write(q_vent.tobytes())
        f.write(q_deep.tobytes())
        f.write(q_vault.tobytes())
    print(f"   [OK] Exported {sdf_bin_path} ({sdf_bin_path.stat().st_size / 1024:.1f} KB, 3 channels × {dims_3d})")

    # 6. Export manifest & analytical vascular/tract chains JSON
    manifest = {
        "atlas": "MNI152-ICBM2009c-1mm + FreeSurfer-fsaverage5 + AAL3v2",
        "license": "Open Scientific Research Atlases (Synthetic Pre-Clinical Reference — Not Patient Data)",
        "coordinateTransform": {
            "description": "SimForge 3D [x, y, z] (mm, Y-up) = [MNI_X (Right), MNI_Z (Superior), MNI_Y (Anterior)]",
            "cranialCenterSim3D": [0.0, 12.0, -18.0],
            "cranialRadiusMm": 82.0,
        },
        "glbFile": "/anatomy/mni152_brain_atlas.glb",
        "sdfGridFile": "/anatomy/mni152_sdf_grid.bin",
        "sdfGrid": {
            "dims": list(dims_3d),
            "originSim3D": list(origin_3d),
            "spacingMm": spacing,
            "scaleMmPerUnit": 0.01,
            "channels": ["ventricles", "brainstem_and_deep_nuclei", "skull_inner_vault_margin"],
        },
        "layers": [
            {"id": name, "vertices": int(len(m.vertices)), "faces": int(len(m.faces))}
            for name, m in nodes
        ],
        "analyticalChains": analytical_chains,
    }
    manifest_path = OUT_DIR / "mni152_atlas_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"   [OK] Exported {manifest_path} ({manifest_path.stat().st_size / 1024:.1f} KB)")

    # Also write a compact TypeScript module with the exact MNI152 analytical chains so sim-core-ts shares 100% parity!
    ts_chains_path = CORE_DATA_DIR / "mni152-chains.ts"
    ts_lines = [
        "// AUTO-GENERATED by tools/anatomy-pipeline/build_mni_atlas.py — DO NOT EDIT MANUALLY.",
        "// MNI152-registered arterial, venous & white-matter centerline capsule chains in SimForge 3D mm.",
        "",
        "export interface MniCapsuleSegment {",
        "  readonly a: readonly [number, number, number];",
        "  readonly b: readonly [number, number, number];",
        "  readonly radiusMm: number;",
        "}",
        "",
        "export interface MniAnalyticalChain {",
        "  readonly id: string;",
        "  readonly name: string;",
        '  readonly category: "vessel" | "tract";',
        "  readonly segments: readonly MniCapsuleSegment[];",
        "}",
        "",
        f"export const MNI152_ANALYTICAL_CHAINS: readonly MniAnalyticalChain[] = {json.dumps(analytical_chains, indent=2)} as const;",
        "",
    ]
    ts_chains_path.write_text("\n".join(ts_lines), encoding="utf-8")
    print(f"   [OK] Exported {ts_chains_path}")


if __name__ == "__main__":
    main()
