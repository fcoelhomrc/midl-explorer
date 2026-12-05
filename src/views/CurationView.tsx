import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type {
  AxisKey,
  Cohort,
  EncoderId,
  Manifest,
  StudyModel,
  TimeAucRow,
  TwoStageCell,
} from '../types';
import {
  loadCells,
  loadStudyModels,
  loadTimeAuc,
  makeCellPin,
  parseCellPin,
  statsOf,
} from '../data/loader';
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
  encoder: EncoderId;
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
  encoder,
  cells,
  cohort,
  pinned,
  setPinned,
  togglePin,
  showRawIds,
  dark,
}: CurationViewProps) {
  const pal = getPalette(dark);
  const encSpec = manifest.encoders.specs[encoder];

  const [cellsByEnc, setCellsByEnc] = useState<Partial<Record<EncoderId, TwoStageCell[]>>>(() => ({
    [encoder]: cells,
  }));
  const [timeAucByEnc, setTimeAucByEnc] = useState<Partial<Record<EncoderId, TimeAucRow[]>>>({});
  const [studyModels, setStudyModels] = useState<StudyModel[] | null>(null);

  // Keep active encoder's cells synced into the local map without re-fetching
  useEffect(() => {
    setCellsByEnc((prev) => (prev[encoder] === cells ? prev : { ...prev, [encoder]: cells }));
  }, [encoder, cells]);

  // Determine all encoders needed to resolve every pinned model + active encoder
  const neededEncoders: EncoderId[] = useMemo(() => {
    const set = new Set<EncoderId>([encoder]);
    for (const id of pinned) {
      const parsed = parseCellPin(id, manifest.default_encoder);
      if (parsed) set.add(parsed.encoder);
    }
    return Array.from(set);
  }, [pinned, encoder, manifest.default_encoder]);

  // Lazy-load cells & time_auc for every referenced encoder (cached in loader.ts)
  useEffect(() => {
    let active = true;

    Promise.all(
      neededEncoders.map(async (enc) => {
        const [encCells, encAuc] = await Promise.all([loadCells(enc), loadTimeAuc(enc)]);
        return { enc, encCells, encAuc };
      })
    ).then((results) => {
      if (!active) return;
      setCellsByEnc((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.enc] = r.encCells;
        return next;
      });
      setTimeAucByEnc((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.enc] = r.encAuc;
        return next;
      });
    });

    if (pinned.some((p) => p.startsWith('study:'))) {
      loadStudyModels().then((sm) => {
        if (active) setStudyModels(sm);
      });
    }

    return () => {
      active = false;
    };
  }, [neededEncoders, pinned]);

  // Resolve pinned IDs (cross-encoder two-stage cells, references, or study models) into unified rows
  const pinnedRows: UnifiedModelRow[] = useMemo(() => {
    const refMap = new Map(manifest.references.map((r) => [r.id, r]));
    const studyMap = new Map((studyModels ?? []).map((s) => [`study:${s.cap}:${s.model}`, s]));
    const cellMaps = new Map<EncoderId, Map<string, TwoStageCell>>();
    for (const [enc, list] of Object.entries(cellsByEnc) as [EncoderId, TwoStageCell[] | undefined][]) {
      if (list) cellMaps.set(enc, new Map(list.map((c) => [c.cell, c])));
    }

    const out: UnifiedModelRow[] = [];
    for (const id of pinned) {
      if (refMap.has(id)) {
        out.push(refToUnified(refMap.get(id)!));
      } else if (studyMap.has(id)) {
        out.push(studyToUnified(studyMap.get(id)!));
      } else {
        const parsed = parseCellPin(id, manifest.default_encoder);
        if (parsed) {
          const found = cellMaps.get(parsed.encoder)?.get(parsed.cell);
          if (found) out.push(cellToUnified(found, manifest, parsed.encoder));
        }
      }
    }
    return out;
  }, [pinned, cellsByEnc, manifest, studyModels]);

  // Preset story shortlists (both cross-encoder 5x and active-encoder narratives)
  const applyStoryPreset = (
    kind: 'xenc_cv' | 'xenc_peak' | 'paper_core' | 'honest_cv' | 'simplest_ablation'
  ) => {
    if (kind === 'xenc_cv') {
      setPinned([
        ...manifest.encoders.order.map((e) =>
          makeCellPin(e, manifest.encoders.specs[e].spotlight.top_cv.cell)
        ),
        'ref:e2e',
      ]);
    } else if (kind === 'xenc_peak') {
      setPinned([
        ...manifest.encoders.order.map((e) =>
          makeCellPin(e, manifest.encoders.specs[e].spotlight.peak.cell)
        ),
        'ref:pca_lin',
      ]);
    } else if (kind === 'paper_core') {
      const sp = encSpec.spotlight;
      setPinned(
        Array.from(
          new Set([
            makeCellPin(encoder, sp.lead.cell),
            makeCellPin(encoder, sp.top_cv.cell),
            'ref:pca_lin',
            'ref:e2e',
            makeCellPin(encoder, sp.no_ftv.cell),
          ])
        )
      );
    } else if (kind === 'honest_cv') {
      const sp = encSpec.spotlight;
      setPinned(
        Array.from(
          new Set([
            makeCellPin(encoder, sp.top_cv.cell),
            makeCellPin(encoder, sp.lead.cell),
            makeCellPin(encoder, sp.peak.cell),
            'ref:e2e',
          ])
        )
      );
    } else {
      setPinned([
        makeCellPin(encoder, 'S1-H-MR__speed_ftv__concat__SURV'),
        makeCellPin(encoder, 'S1-H-MR__first_ftv__concat__SURV'),
        makeCellPin(encoder, 'S1-H-MR__first_ftv__concat__W37'),
        makeCellPin(encoder, 'S1-PCA__first_ftv__concat__SURV'),
        'ref:e2e',
      ]);
    }
  };

  // Time-dependent AUC (1-5y) chart for pinned models across any combination of encoders
  const aucOption: EChartsCoreOption | null = useMemo(() => {
    if (pinnedRows.length === 0) return null;
    const cohKey = cohort === 'nact' ? 'nact' : 'ispy1_cv';

    const aucMaps = new Map<EncoderId, Map<string, TimeAucRow>>();
    for (const [enc, rows] of Object.entries(timeAucByEnc) as [EncoderId, TimeAucRow[] | undefined][]) {
      if (rows) {
        aucMaps.set(
          enc,
          new Map(rows.filter((r) => r.cohort === cohKey).map((r) => [r.cell, r]))
        );
      }
    }
    const refAucMap = aucMaps.get(encoder) ?? aucMaps.values().next().value;

    // Use each encoder's signature color when comparing distinct backbones (<=1 cell per encoder)
    const twoStageEncoders = pinnedRows
      .filter((m) => m.kind === 'two_stage')
      .map((m) => parseCellPin(m.id, manifest.default_encoder)?.encoder)
      .filter((e): e is EncoderId => e != null);
    const useEncoderColors =
      twoStageEncoders.length > 1 && new Set(twoStageEncoders).size === twoStageEncoders.length;

    const series = pinnedRows
      .map((m, idx) => {
        let r: TimeAucRow | undefined;
        let encColor: string | null = null;
        let lineType: 'solid' | 'dashed' = m.kind === 'reference' ? 'dashed' : 'solid';

        if (m.kind === 'reference') {
          r = refAucMap?.get(m.id);
        } else if (m.kind === 'two_stage') {
          const parsed = parseCellPin(m.id, manifest.default_encoder);
          if (parsed) {
            r = aucMaps.get(parsed.encoder)?.get(parsed.cell);
            if (useEncoderColors) {
              const spec = manifest.encoders.specs[parsed.encoder];
              encColor = spec.color;
              if (spec.dash === 'dashed') lineType = 'dashed';
            }
          }
        }
        if (!r) return null;
        const ys = [r.AUC_1y, r.AUC_2y, r.AUC_3y, r.AUC_4y, r.AUC_5y];
        const valid = ys.filter((v): v is number => v != null);
        const iauc = valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : NaN;
        const col = encColor ?? pal.series[idx % pal.series.length];
        return {
          name: `${m.title} (iAUC ${Number.isFinite(iauc) ? iauc.toFixed(3) : '—'})`,
          type: 'line',
          symbolSize: 8,
          lineStyle: { width: 2.3, color: col, type: lineType },
          itemStyle: { color: col },
          data: ys,
        };
      })
      .filter(Boolean);

    if (series.length === 0) return null;
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 10.5 } },
      grid: { left: 54, right: 24, top: 64, bottom: 44 },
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
  }, [timeAucByEnc, pinnedRows, cohort, encoder, manifest, pal]);

  // Automated Axis Necessity Scorecard for the active encoder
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
        note: "Dominant driver (+0.04 to +0.06 Uno's C in both cohorts). Essential in main model & ablation.",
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
        note: 'Trained Stage-1 discovers tumour shrinkage unsupervised and improves over PCA-8 without FTV.',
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
        note: 'Adding the 8D direction vector hurts I-SPY 1 CV without helping externally. Keep compact 1D/2D MRI summary.',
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
        note: 'Gated fusion adds complexity without consistent external gains over simple Concatenate.',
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
        note: 'Modest survival gain while adding pCR prediction (AUC ~0.70). Frame as a clean secondary objective.',
      },
    ];
  }, [cells]);

  return (
    <div>
      {/* Story Preset Shortcuts */}
      <div className="card">
        <div className="card-head" style={{ marginBottom: '0.45rem' }}>
          <div>
            <h3 className="card-title">Paper Narrative Presets &amp; Cross-Encoder Model Shortlist</h3>
            <p className="card-sub">
              Compare models across all 5 frozen backbones and baselines side-by-side in one table &amp; AUC overlay—load a preset below or pin from any tab.
            </p>
          </div>
        </div>
        <div className="preset-bar" style={{ marginBottom: 0 }}>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('xenc_cv')}>
            Cross-Encoder CV-Selected (all 5)
          </button>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('xenc_peak')}>
            Cross-Encoder Peak (all 5)
          </button>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('paper_core')}>
            {encSpec.name} · Core Paper Comparison
          </button>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('honest_cv')}>
            {encSpec.name} · Selection Honesty Check
          </button>
          <button type="button" className="preset-btn" onClick={() => applyStoryPreset('simplest_ablation')}>
            {encSpec.name} · Parsimonious Step Ladder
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
                Loaded lazily per referenced encoder from <code>two_stage/&lt;enc&gt;/time_auc.csv</code>. Dashed lines denote baseline references or natural-image DINOv3.
              </p>
            </div>
          </div>
          <EChart option={aucOption} height={350} dark={dark} exportName={`midl-pinned-auc-${cohort}`} />
        </div>
      )}

      {/* Axis Necessity Scorecard */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">
              Axis Necessity Scorecard ({encSpec.name}) — &quot;What Should Stay vs. Simplify/Drop?&quot;
            </h3>
            <p className="card-sub">
              Paired matched comparisons on Uno's C holding every other axis fixed (computed on {encSpec.name}'s 504-cell grid).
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
