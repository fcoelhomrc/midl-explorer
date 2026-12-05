import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type { AxisKey, Cohort, Manifest, StudyModel, TimeAucRow, TwoStageCell } from '../types';
import { loadStudyModels, loadTimeAuc, statsOf } from '../data/loader';
import { getPalette } from '../theme';
import { EChart } from '../components/EChart';
import {
  cellToUnified,
  refToUnified,
  SpecDiffCard,
  studyToUnified,
  type UnifiedModelRow,
} from '../components/SpecDiffCard';

interface CurationViewProps {
  manifest: Manifest;
  cells: TwoStageCell[];
  cohort: Cohort;
  pinned: string[];
  setPinned: (ids: string[]) => void;
  togglePin: (id: string) => void;
  showRawIds: boolean;
  dark: boolean;
}

interface AxisScoreRow {
  axis: AxisKey;
  title: string;
  simplest: string;
  best: string;
  nactMedianDelta: number;
  cvMedianDelta: number;
  nactWinPct: number;
  cvWinPct: number;
  verdict: 'keep' | 'ablate' | 'simplify';
  note: string;
}

export function CurationView({
  manifest,
  cells,
  cohort,
  pinned,
  setPinned,
  togglePin,
  showRawIds,
  dark,
}: CurationViewProps) {
  const pal = getPalette(dark);
  const [timeAuc, setTimeAuc] = useState<TimeAucRow[] | null>(null);
  const [studyModels, setStudyModels] = useState<StudyModel[] | null>(null);

  useEffect(() => {
    loadTimeAuc().then(setTimeAuc);
    if (pinned.some((p) => p.startsWith('study:'))) {
      loadStudyModels().then(setStudyModels);
    }
  }, [pinned]);

  // Resolve pinned IDs (two-stage cells, references, or study models) into unified rows
  const pinnedRows: UnifiedModelRow[] = useMemo(() => {
    const cellMap = new Map(cells.map((c) => [c.cell, c]));
    const refMap = new Map(manifest.references.map((r) => [r.id, r]));
    const studyMap = new Map((studyModels ?? []).map((s) => [`study:${s.cap}:${s.model}`, s]));

    const out: UnifiedModelRow[] = [];
    for (const id of pinned) {
      if (cellMap.has(id)) out.push(cellToUnified(cellMap.get(id)!, manifest));
      else if (refMap.has(id)) out.push(refToUnified(refMap.get(id)!));
      else if (studyMap.has(id)) out.push(studyToUnified(studyMap.get(id)!));
    }
    return out;
  }, [pinned, cells, manifest, studyModels]);

  // Preset story shortlists for Felipe & coauthor to test narratives quickly!
  const applyStoryPreset = (kind: 'paper_core' | 'honest_cv' | 'simplest_ablation') => {
    if (kind === 'paper_core') {
      setPinned([
        manifest.spotlight.lead.cell,
        manifest.spotlight.top_cv.cell,
        'ref:pca_lin',
        'ref:e2e',
        manifest.spotlight.no_ftv.cell,
      ]);
    } else if (kind === 'honest_cv') {
      setPinned([
        manifest.spotlight.top_cv.cell,
        manifest.spotlight.lead.cell,
        manifest.spotlight.peak.cell,
        'ref:e2e',
      ]);
    } else {
      setPinned([
        'S1-H-MR__speed_ftv__concat__SURV',
        'S1-H-MR__first_ftv__concat__SURV',
        'S1-H-MR__first_ftv__concat__W37',
        'S1-PCA__first_ftv__concat__SURV',
        'ref:e2e',
      ]);
    }
  };

  // Time-dependent AUC (1-5y) chart for pinned models that have AUC rows
  const aucOption: EChartsCoreOption | null = useMemo(() => {
    if (!timeAuc || pinnedRows.length === 0) return null;
    const cohKey = cohort === 'nact' ? 'nact' : 'ispy1_cv';
    const aucMap = new Map(timeAuc.filter((r) => r.cohort === cohKey).map((r) => [r.cell, r]));
    const series = pinnedRows
      .map((m, idx) => {
        const r = aucMap.get(m.id);
        if (!r) return null;
        const ys = [r.AUC_1y, r.AUC_2y, r.AUC_3y, r.AUC_4y, r.AUC_5y];
        const valid = ys.filter((v): v is number => v != null);
        const iauc = valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : NaN;
        const col = pal.series[idx % pal.series.length];
        return {
          name: `${m.title} (iAUC ${Number.isFinite(iauc) ? iauc.toFixed(3) : '—'})`,
          type: 'line',
          symbolSize: 8,
          lineStyle: { width: 2.3, color: col, type: m.kind === 'reference' ? 'dashed' : 'solid' },
          itemStyle: { color: col },
          data: ys,
        };
      })
      .filter(Boolean);

    if (series.length === 0) return null;
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 54, right: 24, top: 54, bottom: 44 },
      xAxis: {
        type: 'category',
        name: 'Evaluation horizon (years)',
        nameLocation: 'middle',
        nameGap: 28,
        data: ['1y', '2y', '3y', '4y', '5y'],
        axisLabel: { color: pal.ink },
        axisLine: { lineStyle: { color: pal.axis } },
      },
      yAxis: {
        type: 'value',
        name: `Cumulative / dynamic AUC (${cohort === 'nact' ? 'NACT-Pilot' : 'I-SPY 1 CV'})`,
        min: 0.45,
        max: 0.85,
        axisLabel: { color: pal.ink2 },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series,
    };
  }, [timeAuc, pinnedRows, cohort, pal]);

  // Automated Axis Necessity Scorecard ("Can we drop or simplify this axis?")
  const scorecard: AxisScoreRow[] = useMemo(() => {
    const ftvOnly = cells.filter((c) => c.use_ftv);

    function pairedDelta(
      subset: TwoStageCell[],
      axis: AxisKey,
      refVal: string,
      candVal: string
    ): { nactMed: number; cvMed: number; nactWin: number; cvWin: number } {
      const others = (['branch', 'aligned', 'use_ftv', 'fusion', 'mtl'] as AxisKey[]).filter((a) => a !== axis);
      const getA = (c: TwoStageCell, a: AxisKey) => (a === 'use_ftv' ? String(c.use_ftv) : String(c[a]));
      const groups = new Map<string, Map<string, TwoStageCell>>();
      for (const c of subset) {
        const k = others.map((a) => getA(c, a)).join('|');
        if (!groups.has(k)) groups.set(k, new Map());
        groups.get(k)!.set(getA(c, axis), c);
      }
      const dNact: number[] = [];
      const dCv: number[] = [];
      for (const m of groups.values()) {
        const r = m.get(refVal);
        const t = m.get(candVal);
        if (r && t) {
          dNact.push(t.nact_Uno - r.nact_Uno);
          dCv.push(t.cv_Uno - r.cv_Uno);
        }
      }
      return {
        nactMed: statsOf(dNact).median,
        cvMed: statsOf(dCv).median,
        nactWin: dNact.length ? (100 * dNact.filter((x) => x > 0).length) / dNact.length : 0,
        cvWin: dCv.length ? (100 * dCv.filter((x) => x > 0).length) / dCv.length : 0,
      };
    }

    const dFtv = pairedDelta(cells, 'use_ftv', 'false', 'true');
    const dBranch = pairedDelta(ftvOnly, 'branch', 'S1-PCA', 'S1-H-MR');
    const dAlign = pairedDelta(ftvOnly, 'aligned', 'speed', 'dir');
    const dFusion = pairedDelta(ftvOnly, 'fusion', 'concat', 'gated');
    const dMtl = pairedDelta(ftvOnly, 'mtl', 'SURV', 'EQ');

    return [
      {
        axis: 'use_ftv',
        title: 'MRI Tumour Volumes (FTV)',
        simplest: 'No FTV (MRI + Clin)',
        best: 'With FTV (log FTV₀, last)',
        nactMedianDelta: dFtv.nactMed,
        cvMedianDelta: dFtv.cvMed,
        nactWinPct: dFtv.nactWin,
        cvWinPct: dFtv.cvWin,
        verdict: 'keep',
        note: 'Dominant driver (+0.04 to +0.06 Uno\'s C in both cohorts). Essential in main model & ablation.',
      },
      {
        axis: 'branch',
        title: 'Stage-1 Contrastive Encoder',
        simplest: 'Untrained PCA-8 control',
        best: 'Separate Head + Order (S1-H-MR)',
        nactMedianDelta: dBranch.nactMed,
        cvMedianDelta: dBranch.cvMed,
        nactWinPct: dBranch.nactWin,
        cvWinPct: dBranch.cvWin,
        verdict: 'keep',
        note: 'Trained Stage-1 consistently beats PCA-8 externally (all 6 branches win on average; S1-H-MR leads both cohorts).',
      },
      {
        axis: 'aligned',
        title: 'MRI Feature Dimensionality',
        simplest: 'Speed only (1D) / Speed+ρ₁ (2D)',
        best: 'Full 10D (+8D direction)',
        nactMedianDelta: dAlign.nactMed,
        cvMedianDelta: dAlign.cvMed,
        nactWinPct: dAlign.nactWin,
        cvWinPct: dAlign.cvWin,
        verdict: 'simplify',
        note: 'Adding the 8D direction vector hurts I-SPY 1 CV without helping externally. Strong case to keep compact 1D/2D MRI summary!',
      },
      {
        axis: 'fusion',
        title: 'Multimodal Fusion',
        simplest: 'Simple Concatenate',
        best: 'Gated Fusion',
        nactMedianDelta: dFusion.nactMed,
        cvMedianDelta: dFusion.cvMed,
        nactWinPct: dFusion.nactWin,
        cvWinPct: dFusion.cvWin,
        verdict: 'simplify',
        note: 'Gated fusion adds complexity and slightly loses to simple Concatenate externally. Easy win: default to Concatenate (brief ablation mention).',
      },
      {
        axis: 'mtl',
        title: 'Auxiliary pCR Multi-Task Loss',
        simplest: 'Survival only (Cox)',
        best: 'Equal (1:1) / W37 / DWA',
        nactMedianDelta: dMtl.nactMed,
        cvMedianDelta: dMtl.cvMed,
        nactWinPct: dMtl.nactWin,
        cvWinPct: dMtl.cvWin,
        verdict: 'ablate',
        note: 'Small survival gain (+0.005–0.01) while adding pCR prediction (AUC ~0.70). Frame as a clean secondary objective, not 6 arbitrary weighting schemes.',
      },
    ];
  }, [cells]);

  return (
    <div>
      {/* Story Preset Shortcuts */}
      <div className="card">
        <div className="card-head" style={{ marginBottom: '0.45rem' }}>
          <div>
            <h3 className="card-title">Paper Narrative Presets & Model Shortlist</h3>
            <p className="card-sub">
              Test candidate Table 1 shortlists with your coauthor—load a curated set below or pin any combination from the other tabs.
            </p>
          </div>
        </div>
        <div className="preset-bar" style={{ marginBottom: 0 }}>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('paper_core')}>
            Preset A · Core Paper Comparison (Lead + CV#1 + PCA-Linear + Single-Stage + No-FTV)
          </button>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('honest_cv')}>
            Preset B · Selection Honesty Check (CV#1 vs Lead vs Peak vs Single-Stage)
          </button>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('simplest_ablation')}>
            Preset C · Parsimonious Step-by-Step Ladder (S1-H-MR Concat only)
          </button>
        </div>
      </div>

      {/* Apples-to-apples Spec Diff + Copy MD/LaTeX */}
      <SpecDiffCard
        models={pinnedRows}
        cohort={cohort}
        showRawIds={showRawIds}
        onRemove={togglePin}
        onClear={() => setPinned([])}
      />

      {/* Time-Dependent AUC Overlay for pinned models */}
      {aucOption && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Time-Dependent Recurrence AUC (1–5 Years) · Pinned Models</h3>
              <p className="card-sub">
                Loaded dynamically from <code>time_auc.csv</code> (69 KB). Dashed lines denote baseline references.
              </p>
            </div>
          </div>
          <EChart option={aucOption} height={340} dark={dark} exportName={`midl-pinned-auc-${cohort}`} />
        </div>
      )}

      {/* Axis Necessity Scorecard */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Axis Necessity Scorecard — "What Should Stay vs. Simplify/Drop?"</h3>
            <p className="card-sub">
              Paired matched comparisons on Uno's C holding every other axis fixed (computed on all FTV cells except the FTV row itself). Use this to prune unnecessary axes before writing the paper.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Experimental Axis</th>
                <th>Simplest Choice → Complex Choice</th>
                <th>NACT Paired ΔUno (Win%)</th>
                <th>I-SPY 1 CV Paired ΔUno (Win%)</th>
                <th>Curation Tag</th>
                <th>Narrative Takeaway</th>
              </tr>
            </thead>
            <tbody>
              {scorecard.map((r) => (
                <tr key={r.axis}>
                  <td style={{ fontWeight: 600 }}>{r.title}</td>
                  <td>
                    <span style={{ color: 'var(--ink2)' }}>{r.simplest}</span> → <strong>{r.best}</strong>
                  </td>
                  <td className="tabular">
                    <strong>{r.nactMedianDelta >= 0 ? '+' : ''}{r.nactMedianDelta.toFixed(3)}</strong> ({r.nactWinPct.toFixed(0)}%)
                  </td>
                  <td className="tabular">
                    <strong>{r.cvMedianDelta >= 0 ? '+' : ''}{r.cvMedianDelta.toFixed(3)}</strong> ({r.cvWinPct.toFixed(0)}%)
                  </td>
                  <td>
                    <span className={`tag ${r.verdict}`}>
                      {r.verdict === 'keep' ? 'Keep in Main' : r.verdict === 'ablate' ? 'Focused Ablation' : 'Simplify / Drop'}
                    </span>
                  </td>
                  <td style={{ color: 'var(--ink2)', maxWidth: 340 }}>{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
