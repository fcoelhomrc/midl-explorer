# MIDL Results Explorer

Interactive, static GitHub Pages results explorer for longitudinal breast DCE-MRI recurrence-free survival modelling.

Built to curate a coherent, parsimonious paper narrative—making it easy to slice ablations, compare Two-Stage Contrastive pipelines against Single-Stage Neural and Frozen-Branch Linear Probe baselines, verify apples-to-apples specs, and export figures/tables.

## Views

- **Plot Workbench**: Modular plot builder (Flexible XY / Distribution, Paired Controlled Ablations, Internal CV vs. External Selection Honesty, and Parameter Capacity Curves) with axis-lock filters, global 5-backbone encoder switcher, and baseline overlays.
- **Encoders (5×)**: Cross-backbone ablation across `OmniRad-Base`, `MRI-CORE`, `Curia-2`, `MedDINOv3`, and `DINOv3` (5 × 504 = 2,520 configurations) backed by a 22 KB summary bundle plus an on-demand 2,520-cell explorer.
- **Clinical & Mechanism**: Per-encoder Kaplan–Meier risk splits, 3-year Decision Curve Analysis, 25-fold held-out permutation feature importance, per-branch unsupervised Stage-1 embedding maps (t-SNE / PCA), and expandable SVG architecture diagrams.
- **Single-Stage & Probes**: Lazy-loaded comparison of all earlier end-to-end neural families (Gated fusion, Sequence LSTM/GRU/T-LSTM/GRU-D, Contrastive neural) and frozen-branch convex/discrete-time probes across `≤10k` and `≤1k` weight caps.
- **Paper Curation**: Cross-encoder Apples-to-Apples spec diff across pinned models, 1–5y time-dependent AUC overlay, Copy Markdown/LaTeX tables, and an automated Axis Necessity Scorecard.

## Updating data from `midl-paper`

```bash
python3 scripts/sync_data.py /path/to/midl-hub/docs/mtl
```

All exported data under `public/data/` is partitioned per encoder and loaded lazily per view (`manifest.json` 13 KB, `encoders/summary.json` 22 KB, `two_stage/<enc>/cells.csv` 131 KB each).

## Local development

```bash
npm install
npm run dev
npm run build
```
