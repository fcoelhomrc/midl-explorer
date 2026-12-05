#!/usr/bin/env python3
"""Export compact, partitioned static data slices from midl-paper/docs/mtl into public/data/.

Usage:
    python3 scripts/sync_data.py /home/felipe/dev/midl-hub/docs/mtl
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import pandas as pd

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


def classify_study_model(family: str, model: str) -> dict:
    """Map raw results/table.csv (family, model) into clean branch family, readout type, and label."""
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


def export_all(src_root: Path, out_root: Path) -> None:
    ts_src = src_root / "two_stage"
    out_ts = out_root / "two_stage"
    out_emb = out_ts / "embeddings"
    out_study = out_root / "study"
    for d in (out_ts, out_emb, out_study):
        d.mkdir(parents=True, exist_ok=True)

    # 1. Two-stage cells + iAUC merged from table.csv
    cs = pd.read_csv(ts_src / "cell_summary.csv")
    ts_tbl = pd.read_csv(ts_src / "table.csv")

    # Compute iAUC (mean of AUC_1y..5y) per cell & cohort
    auc_rows = ts_tbl[ts_tbl["metric"].str.startswith("AUC_")].copy()
    auc_rows["cell"] = auc_rows["model"].str.removeprefix("ts2:")
    iauc = auc_rows.groupby(["cell", "cohort"])["mean"].mean().unstack("cohort")
    cs["nact_iAUC"] = cs["cell"].map(iauc["nact"])
    cs["cv_iAUC"] = cs["cell"].map(iauc["ispy1_cv"])

    keep_cols = [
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
    cs_out = cs[keep_cols].copy()
    for col in cs_out.select_dtypes(include="float").columns:
        cs_out[col] = cs_out[col].round(4)
    cs_out.to_csv(out_ts / "cells.csv", index=False)

    # 2. Time-dependent AUC (1-5y) wide table per cell + key references
    auc_piv = auc_rows.pivot_table(index=["cell", "cohort"], columns="metric", values="mean").reset_index()
    auc_cols = ["AUC_1y", "AUC_2y", "AUC_3y", "AUC_4y", "AUC_5y"]
    for c in auc_cols:
        auc_piv[c] = auc_piv[c].round(4)

    # Add reference anchors from results/table.csv
    res_tbl = pd.read_csv(src_root / "results" / "table.csv")
    ref_models = {
        "ref:pca_lin": ("cf:CF-CTRL", "PCA + Linear Survival Control"),
        "ref:e2e":     ("d10k:D-SURV-AUG", "Single-Stage Neural Baseline"),
        "ref:km":      ("reference:KM", "Kaplan-Meier (no covariates)"),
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
            aucs = {ac: r4(cs_sub.loc[ac, "mean"]) for ac in auc_cols if ac in cs_sub.index}
            if aucs:
                entry[f"{coh_dst}_iAUC"] = r4(sum(v for v in aucs.values() if v is not None) / len(aucs))
                ref_auc_rows.append({"cell": ref_id, "cohort": coh_dst, **aucs})
        fit_sub = sub[sub["cohort"] == "fit"].set_index("metric")
        if "n_params" in fit_sub.index:
            entry["n_params"] = int(round(float(fit_sub.loc["n_params", "mean"])))
        ref_summaries.append(entry)

    if ref_auc_rows:
        auc_piv = pd.concat([auc_piv, pd.DataFrame(ref_auc_rows)], ignore_index=True)
    auc_piv[["cell", "cohort", *auc_cols]].to_csv(out_ts / "time_auc.csv", index=False)

    # 3. Scale trace (2520 rows -> compact)
    st = pd.read_csv(ts_src / "scale_trace.csv")
    for col in st.select_dtypes(include="float").columns:
        st[col] = st[col].round(4)
    st.to_csv(out_ts / "scale_trace.csv", index=False)

    # 4. Stage-1 summary & feature importance
    s1 = pd.read_csv(ts_src / "stage1_summary.csv")
    for col in s1.select_dtypes(include="float").columns:
        s1[col] = s1[col].round(5)
    s1.to_csv(out_ts / "stage1_summary.csv", index=False)

    fi = pd.read_csv(ts_src / "feature_importance.csv")
    for col in fi.select_dtypes(include="float").columns:
        fi[col] = fi[col].round(4)
    fi.to_csv(out_ts / "feature_importance.csv", index=False)

    # 5. KM + DCA (cleaned floats)
    km_dca = json.loads((ts_src / "km_dca.json").read_text())
    (out_ts / "km_dca.json").write_text(json.dumps(clean_json(km_dca), separators=(",", ":")))

    # 6. Embeddings split per branch + lightweight summary index
    emb = json.loads((ts_src / "embedding_analysis.json").read_text())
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
    (out_ts / "embeddings_summary.json").write_text(json.dumps(clean_json(emb_summary), separators=(",", ":")))

    # 7. Broader study benchmarks (10k + 1k combined wide table)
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

    # 8. Manifest (lightweight initial boot metadata)
    repro = json.loads((ts_src / "repro.json").read_text()) if (ts_src / "repro.json").exists() else {}
    km_ref = json.loads((ts_src / "km_ref.json").read_text()) if (ts_src / "km_ref.json").exists() else {}

    top_cv_row = cs.loc[cs["cv_Uno"].idxmax()]
    top_nact_row = cs.loc[cs["nact_Uno"].idxmax()]
    lead_row = cs.loc[cs["cell"] == "S1-H-MR__first_ftv__concat__W37"].iloc[0]

    manifest = {
        "schema_version": 1,
        "two_stage_cells": int(len(cs)),
        "study_models_10k": int((study_all["cap"] == "10k").sum()),
        "study_models_1k": int((study_all["cap"] == "1k").sum()),
        "repro": repro,
        "km_ref": clean_json(km_ref),
        "references": ref_summaries,
        "spotlight": {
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
                "label": "Two-Stage Contrastive + pCR (Lead)",
                "km_key": "top_sep",
                "cv_Uno": r4(lead_row["cv_Uno"]),
                "nact_Uno": r4(lead_row["nact_Uno"]),
                "n_params": int(lead_row["n_params"]),
            },
            "peak": {
                "cell": str(top_nact_row["cell"]),
                "label": "Two-Stage Dynamic MTL (Peak External)",
                "km_key": "top_mtl",
                "cv_Uno": r4(top_nact_row["cv_Uno"]),
                "nact_Uno": r4(top_nact_row["nact_Uno"]),
                "n_params": int(top_nact_row["n_params"]),
            },
            "no_ftv": {
                "cell": "S1-H-MR__dir__concat__EQ",
                "label": "Two-Stage Without Tumour Volume",
                "km_key": "best_no_ftv",
            },
        },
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
            print(f"  {p.relative_to(out_root)!s:38s} {sz/1024:7.1f} KB")
    print(f"  TOTAL: {total/1024:.1f} KB")


if __name__ == "__main__":
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/home/felipe/dev/midl-hub/docs/mtl")
    out = Path(__file__).resolve().parents[1] / "public" / "data"
    export_all(src, out)
