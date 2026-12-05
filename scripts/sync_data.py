#!/usr/bin/env python3
"""Export compact, partitioned static data slices from midl-paper/docs/mtl into public/data/.

Exports:
  - public/data/manifest.json                 (boot metadata + 5-encoder registry + references)
  - public/data/encoders/summary.json         (compact 5-encoder cross-backbone comparison bundle)
  - public/data/two_stage/<enc>/...           (per-encoder lazy slices for omnirad, mricore, curia2, meddinov3, dinov3)
  - public/data/study/models.csv              (earlier single-stage neural + linear/convex probe runs)

Usage:
    python3 scripts/sync_data.py /home/felipe/dev/midl-hub/docs/mtl
"""

from __future__ import annotations

import json
import math
import shutil
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ENCODER_ORDER = ["omnirad", "mricore", "curia2", "meddinov3", "dinov3"]

ENCODER_SPECS = {
    "omnirad": {
        "name": "OmniRad-Base",
        "short": "OmniRad-Base (RadImageNet)",
        "domain": "RadImageNet (1.35M MRI/CT/US)",
        "arch": "ViT-B/14 (86M, 224 px, 3ch)",
        "ref": "Zedda et al., arXiv:2602.04547",
        "audit": "Clean (Mount Sinai clinical archive)",
        "color": "#1b7837",
        "dash": "solid",
        "medical": True,
    },
    "mricore": {
        "name": "MRI-CORE",
        "short": "MRI-CORE (Duke MRI)",
        "domain": "Duke-110K (6.1M MRI incl. breast)",
        "arch": "ViT-B/16 (86M, 224 px, 3ch)",
        "ref": "Dong et al., arXiv:2506.12186",
        "audit": "Clean for I-SPY 1 & NACT-Pilot (Duke-only)",
        "color": "#2166ac",
        "dash": "solid",
        "medical": True,
    },
    "curia2": {
        "name": "Curia-2",
        "short": "Curia-2 (Paris CT+MRI)",
        "domain": "Private Paris PACS (>200M CT+MRI)",
        "arch": "ViT-B/16 (86M, 512 px, 3×1ch avg)",
        "ref": "Raidium, arXiv:2604.01987",
        "audit": "Clean (private French hospital PACS)",
        "color": "#762a83",
        "dash": "solid",
        "medical": True,
    },
    "meddinov3": {
        "name": "MedDINOv3",
        "short": "MedDINOv3 (CT-3M)",
        "domain": "CT-3M (3.87M CT slices)",
        "arch": "ViT-B/16 (86M, 224 px, 3ch)",
        "ref": "Li et al., arXiv:2509.02379",
        "audit": "Clean (CT-only pretraining)",
        "color": "#d95f02",
        "dash": "solid",
        "medical": True,
    },
    "dinov3": {
        "name": "DINOv3",
        "short": "DINOv3 (Natural Images)",
        "domain": "LVD-1689M (1.69B natural images)",
        "arch": "ViT-B/16 (86M, 224 px, 3ch)",
        "ref": "Meta AI, arXiv:2508.10104",
        "audit": "Clean (non-medical natural images)",
        "color": "#6e7178",
        "dash": "dashed",
        "medical": False,
    },
}

BRANCH_META = {
    "S1-H-MR":  {"name": "Separate Time Head + Order Ranking",        "short": "Sep Head + Order",    "geom": "Separate head",  "loss": "Order ranking",    "trained": True},
    "S1-H-RNC": {"name": "Separate Time Head + Time-Distance",        "short": "Sep Head + Dist",     "geom": "Separate head",  "loss": "Time-distance",    "trained": True},
    "S1-L-MR":  {"name": "Radial Log-Norm + Order Ranking",           "short": "Log-Norm + Order",    "geom": "Radial log-norm","loss": "Order ranking",    "trained": True},
    "S1-L-RNC": {"name": "Radial Log-Norm + Time-Distance",           "short": "Log-Norm + Dist",     "geom": "Radial log-norm","loss": "Time-distance",    "trained": True},
    "S1-P-MR":  {"name": "Radial Norm + Order Ranking",               "short": "Norm + Order",        "geom": "Radial norm",    "loss": "Order ranking",    "trained": True},
    "S1-P-RNC": {"name": "Radial Norm + Time-Distance",               "short": "Norm + Dist",         "geom": "Radial norm",    "loss": "Time-distance",    "trained": True},
    "S1-PCA":   {"name": "Untrained PCA-8 (Control)",                 "short": "PCA-8 Control",       "geom": "PCA-8 control",  "loss": "None",             "trained": False},
}

ALIGNED_META = {
    "speed": {"name": "Speed only (1D)",                   "short": "Speed (1D)",        "dim": 1},
    "first": {"name": "Speed + baseline score (2D)",       "short": "Speed + ρ₁ (2D)",   "dim": 2},
    "dir":   {"name": "Speed + baseline + direction (10D)","short": "Full 10D",          "dim": 10},
}

FUSION_META = {
    "concat": {"name": "Concatenate",  "short": "Concat"},
    "gated":  {"name": "Gated fusion", "short": "Gated"},
}

MTL_META = {
    "SURV": {"name": "Survival only",           "short": "Surv only",   "has_pcr": False},
    "EQ":   {"name": "Equal (1:1)",             "short": "Equal 1:1",   "has_pcr": True},
    "W73":  {"name": "Survival-heavy (0.7/0.3)","short": "Surv 0.7/0.3","has_pcr": True},
    "W37":  {"name": "pCR-heavy (0.3/0.7)",     "short": "pCR 0.3/0.7", "has_pcr": True},
    "UW":   {"name": "Uncertainty weighting",   "short": "UW",          "has_pcr": True},
    "DWA":  {"name": "Dynamic weighting",       "short": "DWA",         "has_pcr": True},
}

SCALE_META = {
    "tiny":   {"name": "Tiny (≤100)",        "short": "Tiny",   "order": 0},
    "small":  {"name": "Small (101–500)",    "short": "Small",  "order": 1},
    "medium": {"name": "Medium (501–2k)",    "short": "Medium", "order": 2},
    "large":  {"name": "Large (2k–10k)",     "short": "Large",  "order": 3},
    "huge":   {"name": "Huge (10k–100k)",    "short": "Huge",   "order": 4},
}

AUC_COLS = ["AUC_1y", "AUC_2y", "AUC_3y", "AUC_4y", "AUC_5y"]

KEEP_CELL_COLS = [
    "cell", "branch", "feature", "aligned", "use_ftv", "fusion", "mtl",
    "n_params", "scale", "phase1_best_scale", "search_score",
    "nact_Uno", "nact_Uno_sd", "cv_Uno", "cv_Uno_sd",
    "nact_C", "nact_C_sd", "cv_C", "cv_C_sd",
    "nact_iAUC", "cv_iAUC",
    "nact_IBS", "nact_IBS_sd", "cv_IBS", "cv_IBS_sd",
    "cv_pcr_AUC", "cv_pcr_AUC_sd",
    "train_C", "val_C", "overfit_gap_cv", "overfit_gap_nact",
    "gate_mod", "median_best_epoch", "d", "clin_layers", "head_layers",
    "lr", "wd", "ridge_lambda", "loss_norm",
]


def r4(v):
    if v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
        return None
    return round(float(v), 4)


def clean_json(obj):
    if isinstance(obj, float):
        if math.isnan(obj) or math.isinf(obj):
            return None
        return round(obj, 5)
    if isinstance(obj, dict):
        return {k: clean_json(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [clean_json(v) for v in obj]
    return obj


def dist_stats(series: pd.Series) -> dict:
    s = series.dropna().to_numpy(dtype=float)
    if len(s) == 0:
        return {"n": 0, "mean": None, "median": None, "q25": None, "q75": None, "max": None, "min": None}
    return {
        "n": int(len(s)),
        "mean": r4(float(np.mean(s))),
        "median": r4(float(np.median(s))),
        "q25": r4(float(np.percentile(s, 25))),
        "q75": r4(float(np.percentile(s, 75))),
        "max": r4(float(np.max(s))),
        "min": r4(float(np.min(s))),
    }


def classify_study_model(family: str, model: str) -> dict:
    if family == "reference":
        return {"branch_family": "Reference", "readout": "Baseline", "head": "KM", "label": "Kaplan-Meier (no covariates)"}
    if family in ("grid", "g10k", "d10k"):
        code = model.split(":", 1)[1]
        head = code.split("-")[1]
        if head == "EQ":
            head = "W55"
        variant = {"grid": "Both scans (uncapped)", "g10k": "Both scans", "d10k": "First scan + change"}[family]
        return {"branch_family": "Gated fusion", "readout": "Neural head", "head": head, "label": f"Gated · {variant} · {head}"}
    if family in ("lstm", "gru", "pool"):
        code = model.split(":", 1)[1].replace("-AUG", "")
        return {"branch_family": "Sequence", "readout": "Neural head", "head": "SURV", "label": f"Sequence · {code} · SURV"}
    if family == "seq208":
        code = model.split(":", 1)[1].replace("-AUG", "")
        parts = code.rsplit("-", 1)
        head = parts[1] if len(parts) == 2 else "MTL"
        return {"branch_family": "Sequence", "readout": "Neural head", "head": head, "label": f"Sequence · {parts[0]} · {head}"}
    if family == "cf":
        code = model.split(":", 1)[1]
        return {"branch_family": "Contrastive", "readout": "Linear probe", "head": "LIN", "label": f"Contrastive · {code} · Ridge Cox"}
    if family == "cf208":
        code = model.split(":", 1)[1]
        parts = code.rsplit("-", 1)
        head = parts[1] if len(parts) == 2 else "MTL"
        return {"branch_family": "Contrastive", "readout": "Neural head", "head": head, "label": f"Contrastive · {parts[0]} · {head}"}
    if family == "probe":
        code = model.split(":", 1)[1]
        branch, loss = code.split("__", 1) if "__" in code else (code, "S-RIDGE")
        if branch.startswith(("grid-", "g10k-", "d10k-", "GATED-")):
            bf = "Gated fusion"
        elif branch.startswith("CF-"):
            bf = "Contrastive"
        else:
            bf = "Sequence"
        return {"branch_family": bf, "readout": f"Frozen + {loss}", "head": loss, "label": f"{bf} · {branch} · {loss}"}
    return {"branch_family": family, "readout": "Other", "head": "Other", "label": model}


def export_encoder_bundle(
    enc: str,
    enc_src: Path,
    enc_out: Path,
    ref_auc_rows: list[dict],
) -> tuple[dict, dict]:
    """Export one encoder's partitioned slices and return (spotlight_meta, cross_encoder_summary)."""
    out_emb = enc_out / "embeddings"
    out_emb.mkdir(parents=True, exist_ok=True)

    cs = pd.read_csv(enc_src / "cell_summary.csv")
    ts_tbl = pd.read_csv(enc_src / "table.csv")

    auc_rows = ts_tbl[ts_tbl["metric"].str.startswith("AUC_")].copy()
    auc_rows["cell"] = auc_rows["model"].str.removeprefix("ts2:")
    iauc = auc_rows.groupby(["cell", "cohort"])["mean"].mean().unstack("cohort")
    cs["nact_iAUC"] = cs["cell"].map(iauc["nact"])
    cs["cv_iAUC"] = cs["cell"].map(iauc["ispy1_cv"])

    cs_out = cs[KEEP_CELL_COLS].copy()
    for col in cs_out.select_dtypes(include="float").columns:
        cs_out[col] = cs_out[col].round(4)
    cs_out.to_csv(enc_out / "cells.csv", index=False)

    auc_piv = auc_rows.pivot_table(index=["cell", "cohort"], columns="metric", values="mean").reset_index()
    for c in AUC_COLS:
        auc_piv[c] = auc_piv[c].round(4)
    if ref_auc_rows:
        auc_piv = pd.concat([auc_piv, pd.DataFrame(ref_auc_rows)], ignore_index=True)
    auc_piv[["cell", "cohort", *AUC_COLS]].to_csv(enc_out / "time_auc.csv", index=False)

    st = pd.read_csv(enc_src / "scale_trace.csv")
    for col in st.select_dtypes(include="float").columns:
        st[col] = st[col].round(4)
    st.to_csv(enc_out / "scale_trace.csv", index=False)

    s1 = pd.read_csv(enc_src / "stage1_summary.csv")
    for col in s1.select_dtypes(include="float").columns:
        s1[col] = s1[col].round(5)
    s1.to_csv(enc_out / "stage1_summary.csv", index=False)

    fi = pd.read_csv(enc_src / "feature_importance.csv")
    for col in fi.select_dtypes(include="float").columns:
        fi[col] = fi[col].round(4)
    fi.to_csv(enc_out / "feature_importance.csv", index=False)

    km_dca = json.loads((enc_src / "km_dca.json").read_text())
    (enc_out / "km_dca.json").write_text(json.dumps(clean_json(km_dca), separators=(",", ":")))

    emb = json.loads((enc_src / "embedding_analysis.json").read_text())
    emb_summary = {"branches": {}}
    for b_key, b_val in emb["branches"].items():
        (out_emb / f"{b_key}.json").write_text(json.dumps(clean_json(b_val), separators=(",", ":")))
        emb_summary["branches"][b_key] = {
            "label": b_val["label"],
            "cohorts": {
                ck: {
                    "n": cv["n"],
                    "subtype_clustering": cv["subtype_clustering"],
                    "trait_probes": cv["trait_probes"],
                    "continuous_corrs": cv["continuous_corrs"],
                    "pca_var_exp": cv["pca_var_exp"],
                }
                for ck, cv in b_val["cohorts"].items()
            },
        }
    (enc_out / "embeddings_summary.json").write_text(json.dumps(clean_json(emb_summary), separators=(",", ":")))

    # Build spotlight & cross-encoder summary for both cohorts
    ftv_mask = cs["use_ftv"].astype(bool)
    trained_mask = cs["branch"] != "S1-PCA"
    pca_mask = cs["branch"] == "S1-PCA"

    top_cv_row = cs.sort_values(["cv_Uno", "cv_C"], ascending=False).iloc[0]
    top_nact_row = cs.sort_values(["nact_Uno", "nact_C"], ascending=False).iloc[0]
    no_ftv_row = cs[~ftv_mask].sort_values(["nact_Uno", "nact_C"], ascending=False).iloc[0]

    # Lead model: for meddinov3 use the canonical lead; for others use top balanced or top external
    if enc == "meddinov3" and (cs["cell"] == "S1-H-MR__first_ftv__concat__W37").any():
        lead_row = cs[cs["cell"] == "S1-H-MR__first_ftv__concat__W37"].iloc[0]
    else:
        lead_row = top_nact_row

    spotlight = {
        "top_cv": {
            "cell": str(top_cv_row["cell"]),
            "label": "CV-Selected Winner (leak-free)",
            "km_key": "top_cv",
            "cv_Uno": r4(top_cv_row["cv_Uno"]),
            "nact_Uno": r4(top_cv_row["nact_Uno"]),
            "n_params": int(top_cv_row["n_params"]),
        },
        "lead": {
            "cell": str(lead_row["cell"]),
            "label": f"{ENCODER_SPECS[enc]['name']} Lead",
            "km_key": "top_sep",
            "cv_Uno": r4(lead_row["cv_Uno"]),
            "nact_Uno": r4(lead_row["nact_Uno"]),
            "n_params": int(lead_row["n_params"]),
        },
        "peak": {
            "cell": str(top_nact_row["cell"]),
            "label": f"{ENCODER_SPECS[enc]['name']} Peak External",
            "km_key": "top_mtl",
            "cv_Uno": r4(top_nact_row["cv_Uno"]),
            "nact_Uno": r4(top_nact_row["nact_Uno"]),
            "n_params": int(top_nact_row["n_params"]),
        },
        "no_ftv": {
            "cell": str(no_ftv_row["cell"]),
            "label": f"{ENCODER_SPECS[enc]['name']} Best No-FTV",
            "km_key": "best_no_ftv",
            "cv_Uno": r4(no_ftv_row["cv_Uno"]),
            "nact_Uno": r4(no_ftv_row["nact_Uno"]),
            "n_params": int(no_ftv_row["n_params"]),
        },
    }

    def auc_curve_for(cell_id: str, coh_tbl: str) -> list[float | None]:
        sub = auc_piv[(auc_piv["cell"] == cell_id) & (auc_piv["cohort"] == coh_tbl)]
        if sub.empty:
            return [None] * 5
        r = sub.iloc[0]
        return [r4(r[c]) for c in AUC_COLS]

    cohorts_summary = {}
    for coh_key, cs_prefix, tbl_coh, emb_coh in (
        ("nact", "nact", "nact", "nact"),
        ("cv", "cv", "ispy1_cv", "ispy1_oof"),
    ):
        uno_col = f"{cs_prefix}_Uno"
        c_col = f"{cs_prefix}_C"
        ibs_col = f"{cs_prefix}_IBS"
        iauc_col = f"{cs_prefix}_iAUC"

        top_coh_row = cs.sort_values([uno_col, c_col], ascending=False).iloc[0]
        top_noftv_coh = cs[(~ftv_mask) & trained_mask].sort_values([uno_col, c_col], ascending=False).iloc[0]

        # Best 3-year Net Benefit at 25% threshold across top_sep / top_mtl
        nbs = []
        for k in ("top_sep", "top_mtl"):
            if k in km_dca:
                d3 = km_dca[k]["cohorts"][tbl_coh]["dca_3y"]
                idx = d3["thresholds"].index(0.25) if 0.25 in d3["thresholds"] else min(20, len(d3["net_benefit"]) - 1)
                nbs.append(float(d3["net_benefit"][idx]))
        best_nb25 = r4(max(nbs)) if nbs else None

        cv_km = km_dca["top_cv"]["cohorts"][tbl_coh]
        lead_km = km_dca["top_sep"]["cohorts"][tbl_coh]

        # Modality-block FI (prefer full dir_ftv model for fair cross-encoder MRI contribution)
        sub_fi = fi[(fi["cohort"] == tbl_coh) & (fi["domain"] == "Block")]
        dir_cells = [c for c in sub_fi["cell"].unique() if "__dir_ftv__" in c]
        fi_cell = dir_cells[0] if dir_cells else (str(sub_fi["cell"].iloc[0]) if len(sub_fi) else "")
        grp_fi = sub_fi[sub_fi["cell"] == fi_cell].set_index("feature") if fi_cell else pd.DataFrame()

        def fi_val(feat_name: str) -> float:
            return r4(float(grp_fi.loc[feat_name, "drop_uno_mean"])) if feat_name in grp_fi.index else 0.0

        eb = emb["branches"]
        r_trained = abs(float(eb["S1-H-MR"]["cohorts"][emb_coh]["continuous_corrs"]["Δlog FTV"]["speed_r"]))
        r_pca = abs(float(eb["S1-PCA"]["cohorts"][emb_coh]["continuous_corrs"]["Δlog FTV"]["speed_r"]))
        sub_delta = float(eb["S1-H-MR"]["cohorts"][emb_coh]["subtype_clustering"]["delta_cos"])

        cohorts_summary[coh_key] = {
            "ftv_all": {
                "Uno": dist_stats(cs[ftv_mask][uno_col]),
                "C": dist_stats(cs[ftv_mask][c_col]),
                "iAUC": dist_stats(cs[ftv_mask][iauc_col]),
                "IBS": dist_stats(cs[ftv_mask][ibs_col]),
            },
            "noftv_trained": {
                "Uno": dist_stats(cs[(~ftv_mask) & trained_mask][uno_col]),
                "C": dist_stats(cs[(~ftv_mask) & trained_mask][c_col]),
                "iAUC": dist_stats(cs[(~ftv_mask) & trained_mask][iauc_col]),
                "IBS": dist_stats(cs[(~ftv_mask) & trained_mask][ibs_col]),
            },
            "noftv_pca": {
                "Uno": dist_stats(cs[(~ftv_mask) & pca_mask][uno_col]),
                "C": dist_stats(cs[(~ftv_mask) & pca_mask][c_col]),
                "iAUC": dist_stats(cs[(~ftv_mask) & pca_mask][iauc_col]),
                "IBS": dist_stats(cs[(~ftv_mask) & pca_mask][ibs_col]),
            },
            "ftv_pca": {
                "Uno": dist_stats(cs[ftv_mask & pca_mask][uno_col]),
            },
            "peak_cell": str(top_coh_row["cell"]),
            "peak_Uno": r4(top_coh_row[uno_col]),
            "peak_iAUC": r4(top_coh_row[iauc_col]),
            "peak_IBS": r4(top_coh_row[ibs_col]),
            "peak_auc_curve": auc_curve_for(str(top_coh_row["cell"]), tbl_coh),
            "noftv_peak_cell": str(top_noftv_coh["cell"]),
            "noftv_peak_Uno": r4(top_noftv_coh[uno_col]),
            "noftv_peak_iAUC": r4(top_noftv_coh[iauc_col]),
            "noftv_auc_curve": auc_curve_for(str(top_noftv_coh["cell"]), tbl_coh),
            "cv_selected_cell": str(top_cv_row["cell"]),
            "cv_selected_Uno": r4(top_cv_row[uno_col]),
            "cv_selected_iAUC": r4(top_cv_row[iauc_col]),
            "cv_selected_IBS": r4(top_cv_row[ibs_col]),
            "cv_selected_auc_curve": auc_curve_for(str(top_cv_row["cell"]), tbl_coh),
            "cv_selected_hr": r4(cv_km["hr_high_vs_low"]["hr"]),
            "cv_selected_logrank_p": r4(cv_km["logrank"]["p"]),
            "lead_hr": r4(lead_km["hr_high_vs_low"]["hr"]),
            "lead_logrank_p": r4(lead_km["logrank"]["p"]),
            "best_nb25": best_nb25,
            "fi_cell": fi_cell,
            "fi_blocks": {
                "contrastive_mri": fi_val("ALL Contrastive MRI features"),
                "ftv": fi_val("ALL MRI tumor volumes (FTV)"),
                "clinical": fi_val("ALL Clinical (ER, PR, HER2, Age)"),
            },
            "stage1_shrinkage_r_trained": r4(r_trained),
            "stage1_shrinkage_r_pca": r4(r_pca),
            "stage1_subtype_delta_cos": r4(sub_delta),
        }

    enc_summary = {
        "id": enc,
        **ENCODER_SPECS[enc],
        "n_cells": int(len(cs)),
        "cohorts": cohorts_summary,
    }
    return spotlight, enc_summary


def export_all(src_root: Path, out_root: Path) -> None:
    out_ts_root = out_root / "two_stage"
    out_enc_summary = out_root / "encoders"
    out_study = out_root / "study"

    # Clean stale flat two_stage directory before regenerating per-encoder folders
    if out_ts_root.exists():
        shutil.rmtree(out_ts_root)
    for d in (out_ts_root, out_enc_summary, out_study):
        d.mkdir(parents=True, exist_ok=True)

    # 1. Reference anchors from results/table.csv
    res_tbl = pd.read_csv(src_root / "results" / "table.csv")
    ref_models = {
        "ref:pca_lin":  ("cf:CF-CTRL", "PCA-8 + Linear Cox (convex S2)"),
        "ref:cf_ridge": ("cf:CF-A-MR", "Contrastive + Ridge Cox (convex S2)"),
        "ref:cf_mtlr":  ("probe:CF-A-MR__S-MTLR", "Contrastive + MTLR (convex S2)"),
        "ref:e2e":      ("d10k:D-SURV-AUG", "Single-Stage Neural Baseline"),
        "ref:km":       ("reference:KM", "Kaplan-Meier (no covariates)"),
    }
    ref_summaries = []
    ref_auc_rows = []
    for ref_id, (raw_key, label) in ref_models.items():
        sub = res_tbl[res_tbl["model"] == raw_key]
        entry = {"id": ref_id, "raw_key": raw_key, "label": label}
        for coh_src, coh_dst in (("NACT-Pilot", "nact"), ("I-SPY 1 CV", "ispy1_cv")):
            cs_sub = sub[sub["cohort"] == coh_src].set_index("metric")
            for m_src, m_dst in (("C_U", "Uno"), ("C_H", "C"), ("IBS", "IBS")):
                if m_src in cs_sub.index:
                    entry[f"{coh_dst}_{m_dst}"] = r4(cs_sub.loc[m_src, "mean"])
                    entry[f"{coh_dst}_{m_dst}_sd"] = r4(cs_sub.loc[m_src, "sd"])
            aucs = {ac: r4(cs_sub.loc[ac, "mean"]) for ac in AUC_COLS if ac in cs_sub.index}
            if aucs:
                entry[f"{coh_dst}_iAUC"] = r4(sum(v for v in aucs.values() if v is not None) / len(aucs))
                ref_auc_rows.append({"cell": ref_id, "cohort": coh_dst, **aucs})
        fit_sub = sub[sub["cohort"] == "fit"].set_index("metric")
        if "n_params" in fit_sub.index:
            entry["n_params"] = int(round(float(fit_sub.loc["n_params", "mean"])))
        ref_summaries.append(entry)

    # 2. Export all 5 encoders
    encoder_spotlights = {}
    encoder_summaries = []
    for enc in ENCODER_ORDER:
        enc_src = (src_root / "two_stage") if enc == "meddinov3" else (src_root / "two_stage_encoders" / enc / "results")
        if not enc_src.exists():
            raise FileNotFoundError(f"Missing encoder source directory: {enc_src}")
        sp, summary = export_encoder_bundle(enc, enc_src, out_ts_root / enc, ref_auc_rows)
        encoder_spotlights[enc] = sp
        encoder_summaries.append(summary)

    (out_enc_summary / "summary.json").write_text(
        json.dumps(clean_json({"order": ENCODER_ORDER, "encoders": encoder_summaries}), separators=(",", ":"))
    )

    # 3. Broader study benchmarks (10k + 1k combined wide table)
    study_frames = []
    for cap_label, rel in (("10k", "results/table.csv"), ("1k", "results-1k/table.csv")):
        p = src_root / rel
        if not p.exists():
            continue
        df = pd.read_csv(p)
        piv_m = df.pivot_table(index=["family", "model"], columns=["cohort", "metric"], values="mean")
        piv_s = df.pivot_table(index=["family", "model"], columns=["cohort", "metric"], values="sd")

        def get_col(piv, coh, met):
            return piv[(coh, met)] if (coh, met) in piv.columns else pd.Series(index=piv.index, dtype=float)

        out_df = pd.DataFrame(index=piv_m.index)
        out_df["cap"] = cap_label
        out_df["nact_C"] = get_col(piv_m, "NACT-Pilot", "C_H")
        out_df["nact_C_sd"] = get_col(piv_s, "NACT-Pilot", "C_H")
        out_df["nact_Uno"] = get_col(piv_m, "NACT-Pilot", "C_U")
        out_df["nact_IBS"] = get_col(piv_m, "NACT-Pilot", "IBS")
        out_df["cv_C"] = get_col(piv_m, "I-SPY 1 CV", "C_H")
        out_df["cv_C_sd"] = get_col(piv_s, "I-SPY 1 CV", "C_H")
        out_df["cv_Uno"] = get_col(piv_m, "I-SPY 1 CV", "C_U")
        out_df["cv_IBS"] = get_col(piv_m, "I-SPY 1 CV", "IBS")
        out_df["cv_pcr_AUC"] = get_col(piv_m, "I-SPY 1 CV", "pcr_AUC")
        out_df["n_params"] = get_col(piv_m, "fit", "n_params")
        out_df["train_C"] = get_col(piv_m, "fit", "C_train")
        out_df["test_C"] = get_col(piv_m, "fit", "C_test")
        out_df = out_df.reset_index()

        meta = out_df.apply(lambda r: classify_study_model(r["family"], r["model"]), axis=1, result_type="expand")
        out_df = pd.concat([out_df, meta], axis=1)
        study_frames.append(out_df)

    study_all = pd.concat(study_frames, ignore_index=True)
    for col in study_all.select_dtypes(include="float").columns:
        study_all[col] = study_all[col].round(4)
    study_all.to_csv(out_study / "models.csv", index=False)

    # 4. Manifest
    ts_src = src_root / "two_stage"
    repro = json.loads((ts_src / "repro.json").read_text()) if (ts_src / "repro.json").exists() else {}
    km_ref = json.loads((ts_src / "km_ref.json").read_text()) if (ts_src / "km_ref.json").exists() else {}

    manifest = {
        "schema_version": 2,
        "default_encoder": "meddinov3",
        "two_stage_cells": 504,
        "total_encoder_cells": 504 * len(ENCODER_ORDER),
        "study_models_10k": int((study_all["cap"] == "10k").sum()),
        "study_models_1k": int((study_all["cap"] == "1k").sum()),
        "repro": repro,
        "km_ref": clean_json(km_ref),
        "references": ref_summaries,
        "encoders": {
            "order": ENCODER_ORDER,
            "specs": {
                enc: {**ENCODER_SPECS[enc], "spotlight": encoder_spotlights[enc]}
                for enc in ENCODER_ORDER
            },
        },
        "spotlight": encoder_spotlights["meddinov3"],
        "axes": {
            "branch": BRANCH_META,
            "aligned": ALIGNED_META,
            "fusion": FUSION_META,
            "mtl": MTL_META,
            "scale": SCALE_META,
        },
    }
    (out_root / "manifest.json").write_text(json.dumps(clean_json(manifest), indent=2) + "\n")

    print("Exported slices to", out_root)
    total = 0
    for p in sorted(out_root.rglob("*")):
        if p.is_file():
            sz = p.stat().st_size
            total += sz
            print(f"  {p.relative_to(out_root)!s:48s} {sz/1024:7.1f} KB")
    print(f"  TOTAL: {total/1024:.1f} KB")


if __name__ == "__main__":
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/home/felipe/dev/midl-hub/docs/mtl")
    out = Path(__file__).resolve().parents[1] / "public" / "data"
    export_all(src, out)
