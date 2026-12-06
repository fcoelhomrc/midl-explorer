import { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import { Check, Copy, SlidersHorizontal, X } from 'lucide-react';
import type { Cohort, EncoderId, Manifest, MetricKey, StudyModel, TwoStageCell } from '../types';
import { statsOf } from '../data/loader';
import {
  buildUnifiedPoints,
  FUSION_LABELS,
  FUSION_SHORT,
  getPointMetric,
  INPUTS_LABELS,
  INPUTS_SHORT,
  LONGITUDINAL_LABELS,
  LONGITUDINAL_SHORT,
  MTL_LABELS,
  REGIME_LABELS,
  type ClinicalFusionGroup,
  type InputsGroup,
  type LongitudinalGroup,
  type ModelPoint,
  type MtlGroup,
  type ProbeFamily,
  type Regime,
} from '../data/unified';
import { fmtParams, getPalette, hexToRgba, METRIC_INFO, type Palette } from '../theme';
import { EChart } from '../components/EChart';
import { PipelineDiagram, type PipelineBlockId } from '../components/PipelineDiagram';

type CompareAxis = 'longitudinal' | 'inputs' | 'fusion' | 'head' | 'stage2_loss' | 'cv_vs_nact';
type VolumeFilter = 'volume' | 'novolume' | 'both';
type RegimeFilter = 'all' | Regime;
type LossBranchFilter = ProbeFamily | 'all';

const LOSS_BRANCH_ORDER: LossBranchFilter[] = ['contrastive', 'gated', 'sequence', 'all'];
const LOSS_BRANCH_META: Record<
  LossBranchFilter,
  { chip: string; ctrlLegend: string; trainedLegend: string }
> = {
  contrastive: {
    chip: 'Contrastive (153)',
    ctrlLegend: 'PCA-8 (CF-CTRL)',
    trainedLegend: 'Contrastive',
  },
  gated: {
    chip: 'First+Last (36)',
    ctrlLegend: 'PCA-16 (GATED-CTRL)',
    trainedLegend: 'First+Last',
  },
  sequence: {
    chip: 'Recurrent (126)',
    ctrlLegend: 'PCA-8 (SEQ-CTRL)',
    trainedLegend: 'Recurrent',
  },
  all: {
    chip: 'All Branches (315)',
    ctrlLegend: 'PCA Controls Median (3)',
    trainedLegend: 'Trained Branches',
  },
};

interface CompareViewProps {
  manifest: Manifest;
  encoder: EncoderId;
  dataEncoder: EncoderId;
  loadingBackbone?: boolean;
  setEncoder: (e: EncoderId) => void;
  cells: TwoStageCell[];
  studyModels: StudyModel[];
  cohort: Cohort;
  dark: boolean;
}

const LOSS_META: { code: string; label: string }[] = [
  { code: 'S-PMF', label: 'Bin Softmax (PMF)' },
  { code: 'S-DH', label: 'DeepHit' },
  { code: 'S-MTLR', label: 'MTLR' },
  { code: 'S-WEIB', label: 'Weibull' },
  { code: 'S-DT', label: 'Discrete-Time Hazard' },
  { code: 'S-RIDGE', label: 'Ridge Cox' },
  { code: 'S-ENET', label: 'Elastic-Net Cox' },
  { code: 'S-RANK', label: 'Pairwise Ranking' },
  { code: 'S-GBM', label: 'Boosted Cox Trees' },
];

const LOSS_LABEL_BY_CODE: Record<string, string> = Object.fromEntries(LOSS_META.map((m) => [m.code, m.label]));

const LONG_ORDER: LongitudinalGroup[] = ['gated', 'sequence', 'pca', 'contrastive'];
const INPUTS_ORDER: InputsGroup[] = ['with_volume', 'without_volume'];
const FUSION_ORDER: ClinicalFusionGroup[] = ['e2e_neural', 'gated_mlp', 'concat_mlp', 'convex'];
const MTL_ORDER: MtlGroup[] = ['surv', 'pcr_mtl'];
const REGIME_ORDER: Regime[] = ['single_stage', 'two_stage_mlp', 'two_stage_convex'];

function hashUnit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000 - 0.5;
}

function formatHierarchicalTooltip(
  p: ModelPoint,
  pal: Palette,
  metricLines: string[]
): string {
  const row = (label: string, value: string) =>
    `<div><span style="color:${pal.muted}">${label}:</span> ${value}</div>`;
  return [
    `<div style="line-height:1.45">`,
    `<div style="margin-bottom:3px;font-weight:600">${REGIME_LABELS[p.regime]}</div>`,
    row('Backbone', `<b>${p.backboneName}</b>`),
    row('Longitudinal MRI', `<b>${LONGITUDINAL_SHORT[p.longitudinal]}</b> · ${p.longitudinalDetail}`),
    row('Inputs', p.inputsDetail),
    row('Multimodal Fusion', `<b>${FUSION_SHORT[p.clinicalFusion]}</b> · ${p.fusionDetail}`),
    row('Prediction Head', `<b>${MTL_LABELS[p.mtl]}</b> · ${p.headDetail}`),
    `<div style="margin-top:5px;padding-top:4px;border-top:1px solid ${pal.grid}">${metricLines.join('<br/>')}</div>`,
    `</div>`,
  ].join('');
}

export function CompareView({
  manifest,
  encoder,
  dataEncoder,
  loadingBackbone = false,
  setEncoder,
  cells,
  studyModels,
  cohort,
  dark,
}: CompareViewProps) {
  const pal = getPalette(dark);
  const [axis, setAxis] = useState<CompareAxis>('longitudinal');
  const [regimeFilter, setRegimeFilter] = useState<RegimeFilter>('all');
  const [volumeFilter, setVolumeFilter] = useState<VolumeFilter>('volume');
  const [lossBranchFilter, setLossBranchFilter] = useState<LossBranchFilter>('contrastive');
  const [metric, setMetric] = useState<MetricKey>('Uno');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showRunsTable, setShowRunsTable] = useState(false);
  const [search, setSearch] = useState('');
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [copied, setCopied] = useState<'summary' | 'diff' | null>(null);

  const selectAxis = (next: CompareAxis) => {
    setAxis(next);
    if (next === 'inputs') {
      setVolumeFilter('both');
    }
  };

  const handleSelectBlock = (block: PipelineBlockId) => {
    if (block === 'backbone') {
      setFiltersOpen((prev) => !prev);
      return;
    }
    selectAxis(block);
  };

  const activeBlock: PipelineBlockId | null =
    axis === 'longitudinal'
      ? 'longitudinal'
      : axis === 'inputs'
      ? 'inputs'
      : axis === 'fusion'
      ? 'fusion'
      : axis === 'head' || axis === 'stage2_loss'
      ? 'head'
      : null;

  const allPoints = useMemo(
    () => buildUnifiedPoints(cells, studyModels, manifest, dataEncoder, true),
    [cells, studyModels, manifest, dataEncoder]
  );

  const mInfo = METRIC_INFO[metric];
  const cohLabel = cohort === 'nact' ? 'External NACT-Pilot' : 'Internal I-SPY 1 CV';

  const points = useMemo(() => {
    return allPoints.filter((p) => {
      if (regimeFilter !== 'all' && p.regime !== regimeFilter) return false;
      if (volumeFilter === 'volume' && !p.useVolume) return false;
      if (volumeFilter === 'novolume' && p.useVolume) return false;
      return getPointMetric(p, cohort, metric) != null;
    });
  }, [allPoints, regimeFilter, volumeFilter, cohort, metric]);

  const regimeColor = (r: Regime): string =>
    r === 'two_stage_convex' ? pal.teal : r === 'two_stage_mlp' ? pal.orange : pal.blue;

  const togglePin = (id: string) => {
    setPinnedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.slice(-4), id]));
  };

  const splitByVolume = volumeFilter === 'both' && axis !== 'inputs';
  const dataBackboneName = manifest.encoders.specs[dataEncoder]?.name ?? dataEncoder;

  const stage2LossPoints = useMemo(() => {
    const probes = points.filter((p) => p.lossCode != null && p.probeFamily != null);
    if (lossBranchFilter === 'all') return probes;
    return probes.filter((p) => p.probeFamily === lossBranchFilter);
  }, [points, lossBranchFilter]);

  const stage2LossRows = useMemo(() => {
    return LOSS_META.map((lm) => {
      const sub = stage2LossPoints.filter((p) => p.lossCode === lm.code);
      const ctrls = sub.filter((p) => p.longitudinal === 'pca');
      const trained = sub.filter((p) => p.longitudinal !== 'pca');
      const ctrlVals = ctrls.map((p) => getPointMetric(p, cohort, metric)).filter((v): v is number => v != null);
      const vals = trained.map((p) => getPointMetric(p, cohort, metric)).filter((v): v is number => v != null);
      const ctrlSt = statsOf(ctrlVals);
      const st = statsOf(vals);
      const bestVal = vals.length ? (mInfo.higherIsBetter ? st.max : st.min) : null;
      return {
        ...lm,
        ctrlVal: ctrlVals.length ? ctrlSt.median : null,
        nCtrl: ctrlVals.length,
        medVal: vals.length ? st.median : null,
        bestVal,
        n: vals.length,
      };
    }).filter((r) => r.ctrlVal != null && r.medVal != null);
  }, [stage2LossPoints, cohort, metric, mInfo.higherIsBetter]);

  const stage2LossEmptyReason = useMemo(() => {
    if (axis !== 'stage2_loss' || stage2LossRows.length > 0) return null;
    const reasons: string[] = [];
    if (dataEncoder !== 'meddinov3') reasons.push(`Backbone: ${dataBackboneName}`);
    if (regimeFilter !== 'all' && regimeFilter !== 'two_stage_convex') {
      reasons.push(`Pipeline: ${REGIME_LABELS[regimeFilter]}`);
    }
    if (volumeFilter === 'novolume') reasons.push('Volume: Without Volume');
    if (metric === 'pcr_AUC') reasons.push('Metric: CV pCR AUC (survival metrics only)');
    const suffix = reasons.length > 0 ? ` Active filter(s) excluding it: ${reasons.join(' · ')}.` : '';
    return `9-loss survival breakdown (Linear Probe, survival only) was run only on MedDINOv3 · Two-Stage · Linear Probe · With Volume.${suffix}`;
  }, [axis, stage2LossRows.length, dataEncoder, dataBackboneName, regimeFilter, volumeFilter, metric]);

  const genericEmptyReason = useMemo(() => {
    if (axis === 'stage2_loss' || points.length > 0) return null;
    const active: string[] = [`Backbone: ${dataBackboneName}`];
    if (regimeFilter !== 'all') active.push(`Pipeline: ${REGIME_LABELS[regimeFilter]}`);
    active.push(`Volume: ${volumeFilter === 'volume' ? 'With Volume' : volumeFilter === 'novolume' ? 'Without Volume' : 'Both'}`);
    if (metric === 'pcr_AUC') active.push('Metric: CV pCR AUC');
    return `No runs match the active filters (${active.join(' · ')}).`;
  }, [axis, points.length, dataBackboneName, regimeFilter, volumeFilter, metric]);

  const showAvailableStage2Losses = () => {
    setEncoder('meddinov3');
    setRegimeFilter('all');
    setVolumeFilter('volume');
    if (metric === 'pcr_AUC') setMetric('Uno');
  };

  const displayedPoints = axis === 'stage2_loss' ? stage2LossPoints : points;

  // ------------------------- Main Chart Option -------------------------
  const chartOption: EChartsCoreOption = useMemo(() => {
    // Survival Losses comparison (Trained Stage-1 branches vs matched PCA control, Direct Readout)
    if (axis === 'stage2_loss') {
      const rev = [...stage2LossRows].reverse();
      const bMeta = LOSS_BRANCH_META[lossBranchFilter];
      const nTrained = rev[0]?.n ?? 0;
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: pal.surface,
          borderColor: pal.axis,
          textStyle: { color: pal.ink, fontSize: 12 },
          formatter: (items: { dataIndex: number }[]) => {
            const r = rev[items[0]?.dataIndex ?? 0];
            if (!r) return '';
            const dm = r.medVal! - r.ctrlVal!;
            const db = r.bestVal! - r.ctrlVal!;
            return [
              `<b>${r.label}</b>`,
              `${bMeta.ctrlLegend}: <b>${mInfo.fmt(r.ctrlVal)}</b>`,
              `${bMeta.trainedLegend} Median (${r.n} branches): <b>${mInfo.fmt(r.medVal)}</b> (${dm >= 0 ? '+' : ''}${dm.toFixed(3)})`,
              `${bMeta.trainedLegend} Best: <b>${mInfo.fmt(r.bestVal)}</b> (${db >= 0 ? '+' : ''}${db.toFixed(3)})`,
            ].join('<br/>');
          },
        },
        legend: { top: 0, left: 0, right: 64, textStyle: { color: pal.ink2, fontSize: 11.5 } },
        grid: { left: 165, right: 32, top: 44, bottom: 48 },
        xAxis: {
          type: 'value',
          name: `${cohLabel} ${mInfo.short}`,
          nameLocation: 'middle',
          nameGap: 30,
          scale: true,
          axisLabel: { color: pal.ink2 },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        yAxis: {
          type: 'category',
          data: rev.map((r) => r.label),
          axisLabel: { color: pal.ink, fontSize: 11.5 },
          axisLine: { lineStyle: { color: pal.axis } },
        },
        series: [
          { name: bMeta.ctrlLegend, type: 'bar', barMaxWidth: 12, itemStyle: { color: pal.muted, borderRadius: 2 }, data: rev.map((r) => Number(r.ctrlVal!.toFixed(4))) },
          { name: `${bMeta.trainedLegend} Median (${nTrained})`, type: 'bar', barMaxWidth: 12, itemStyle: { color: pal.teal, borderRadius: 2 }, data: rev.map((r) => Number(r.medVal!.toFixed(4))) },
          { name: `${bMeta.trainedLegend} Best`, type: 'bar', barMaxWidth: 12, itemStyle: { color: pal.orange, borderRadius: 2 }, data: rev.map((r) => Number(r.bestVal!.toFixed(4))) },
        ],
      };
    }

    // CV vs External scatter
    if (axis === 'cv_vs_nact') {
      const series = REGIME_ORDER.map((r) => {
        const col = regimeColor(r);
        const pts = points
          .filter((p) => p.regime === r)
          .map((p) => {
            const x = getPointMetric(p, 'cv', metric);
            const y = getPointMetric(p, 'nact', metric);
            if (x == null || y == null) return null;
            const isPinned = pinnedIds.includes(p.id);
            return {
              value: [x, y],
              point: p,
              symbolSize: isPinned ? 12 : 6.5,
              itemStyle: isPinned ? { color: col, borderColor: pal.ink, borderWidth: 2 } : { color: hexToRgba(col, 0.7) },
            };
          })
          .filter(Boolean);
        return {
          name: REGIME_LABELS[r],
          type: 'scatter',
          itemStyle: { color: col },
          data: pts,
        };
      }).filter((s) => s.data.length > 0);

      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'item',
          backgroundColor: pal.surface,
          borderColor: pal.axis,
          textStyle: { color: pal.ink, fontSize: 12 },
          formatter: (par: { data?: { point?: ModelPoint } }) => {
            const p = par.data?.point;
            if (!p) return '';
            return formatHierarchicalTooltip(p, pal, [
              `I-SPY 1 CV ${mInfo.short}: <b>${mInfo.fmt(getPointMetric(p, 'cv', metric))}</b>`,
              `External NACT ${mInfo.short}: <b>${mInfo.fmt(getPointMetric(p, 'nact', metric))}</b>`,
              `Params: ${fmtParams(p.nParams)}`,
            ]);
          },
        },
        legend: { top: 0, left: 0, right: 64, textStyle: { color: pal.ink2, fontSize: 11.5 } },
        grid: { left: 64, right: 24, top: 48, bottom: 52 },
        xAxis: {
          type: 'value',
          name: `Internal I-SPY 1 CV (${mInfo.short})`,
          nameLocation: 'middle',
          nameGap: 32,
          scale: true,
          axisLabel: { color: pal.ink2 },
          axisLine: { lineStyle: { color: pal.axis } },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        yAxis: {
          type: 'value',
          name: `External NACT-Pilot (${mInfo.short})`,
          nameLocation: 'middle',
          nameGap: 46,
          scale: true,
          axisLabel: { color: pal.ink2 },
          axisLine: { onZero: false, lineStyle: { color: pal.axis } },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        series,
      };
    }

    // Grouped strip plots for Longitudinal MRI, Inputs, Multimodal Fusion, Prediction Head
    const cats: { key: string; label: string }[] =
      axis === 'longitudinal'
        ? LONG_ORDER.map((k) => ({ key: k, label: LONGITUDINAL_LABELS[k] }))
        : axis === 'inputs'
        ? INPUTS_ORDER.map((k) => ({ key: k, label: INPUTS_LABELS[k] }))
        : axis === 'fusion'
        ? FUSION_ORDER.map((k) => ({ key: k, label: FUSION_LABELS[k] }))
        : MTL_ORDER.map((k) => ({ key: k, label: MTL_LABELS[k] }));

    const getCat = (p: ModelPoint): string =>
      axis === 'longitudinal'
        ? p.longitudinal
        : axis === 'inputs'
        ? p.inputs
        : axis === 'fusion'
        ? p.clinicalFusion
        : p.mtl;

    const colorGroups = splitByVolume
      ? [
          { key: 'volume', label: 'With Volume', color: pal.orange, match: (p: ModelPoint) => p.useVolume },
          { key: 'novolume', label: 'Without Volume', color: pal.muted, match: (p: ModelPoint) => !p.useVolume },
        ]
      : REGIME_ORDER.map((r) => ({
          key: r,
          label: REGIME_LABELS[r],
          color: regimeColor(r),
          match: (p: ModelPoint) => p.regime === r,
        })).filter((g) => points.some(g.match));

    const series: Record<string, unknown>[] = [];
    const summaryData: [number, number, number, number][] = [];

    colorGroups.forEach((cg) => {
      const sub = points.filter(cg.match);
      const activePerCat = cats.map((c) => colorGroups.filter((g) => points.some((p) => getCat(p) === c.key && g.match(p))));
      const pts = sub
        .map((p) => {
          const xi = cats.findIndex((c) => c.key === getCat(p));
          const yv = getPointMetric(p, cohort, metric);
          if (xi < 0 || yv == null) return null;
          const present = activePerCat[xi];
          const localIdx = present.findIndex((g) => g.key === cg.key);
          const offset = present.length > 1 ? ((localIdx / (present.length - 1)) - 0.5) * 0.42 : 0;
          const spread = present.length > 1 ? 0.14 : 0.28;
          const isPinned = pinnedIds.includes(p.id);
          return {
            value: [xi + offset + hashUnit(p.id) * spread, yv],
            point: p,
            symbolSize: isPinned ? 11.5 : 6.2,
            itemStyle: isPinned
              ? { color: cg.color, borderColor: pal.ink, borderWidth: 2 }
              : { color: hexToRgba(cg.color, 0.66) },
          };
        })
        .filter(Boolean);

      series.push({
        name: cg.label,
        type: 'scatter',
        itemStyle: { color: cg.color },
        data: pts,
        z: 3,
      });

      cats.forEach((c, xi) => {
        const vals = sub
          .filter((p) => getCat(p) === c.key)
          .map((p) => getPointMetric(p, cohort, metric))
          .filter((v): v is number => v != null);
        if (vals.length === 0) return;
        const present = activePerCat[xi];
        const localIdx = present.findIndex((g) => g.key === cg.key);
        const offset = present.length > 1 ? ((localIdx / (present.length - 1)) - 0.5) * 0.42 : 0;
        const st = statsOf(vals);
        summaryData.push([xi + offset, st.q25, st.median, st.q75]);
      });
    });

    series.push({
      name: 'Median & IQR',
      type: 'custom',
      silent: true,
      z: 5,
      renderItem: (_: unknown, api: { value: (i: number) => number; coord: (p: [number, number]) => [number, number] }) => {
        const x = api.value(0);
        const q25 = api.coord([x, api.value(1)]);
        const med = api.coord([x, api.value(2)]);
        const q75 = api.coord([x, api.value(3)]);
        return {
          type: 'group',
          children: [
            { type: 'line', shape: { x1: q25[0], y1: q25[1], x2: q75[0], y2: q75[1] }, style: { stroke: pal.ink, lineWidth: 2.2 } },
            { type: 'line', shape: { x1: med[0] - 10, y1: med[1], x2: med[0] + 10, y2: med[1] }, style: { stroke: pal.ink, lineWidth: 2.8 } },
          ],
        };
      },
      data: summaryData,
    });

    // Annotate structurally N/A empty category inside the chart (e.g., Two-Stage · Direct on Survival + pCR MTL)
    const directMtlNa = axis === 'head' && regimeFilter === 'two_stage_convex' && points.length > 0;
    const noVolNa =
      axis === 'inputs' &&
      (regimeFilter === 'two_stage_convex' || regimeFilter === 'single_stage') &&
      points.length > 0;
    if (directMtlNa || noVolNa) {
      const yVals = points
        .map((p) => getPointMetric(p, cohort, metric))
        .filter((v): v is number => v != null);
      const yMid = yVals.length ? (Math.min(...yVals) + Math.max(...yVals)) / 2 : 0.65;
      const line1 = directMtlNa ? 'N/A — Survival Only by design' : 'Not run for this pipeline';
      const line2 = directMtlNa
        ? 'No shared MLP trunk (linear pCR decouples: ∂L_pcr / ∂w_surv = 0)'
        : 'Without-Volume ablation was run on Two-Stage · MLP only';
      series.push({
        name: 'Structural N/A',
        type: 'custom',
        silent: true,
        z: 4,
        renderItem: (_: unknown, api: { value: (i: number) => number; coord: (p: [number, number]) => [number, number] }) => {
          const [cx, cy] = api.coord([api.value(0), api.value(1)]);
          const boxW = 350;
          const boxH = 58;
          return {
            type: 'group',
            children: [
              {
                type: 'rect',
                shape: { x: cx - boxW / 2, y: cy - boxH / 2, width: boxW, height: boxH, r: 6 },
                style: {
                  fill: pal.surfaceAlt,
                  stroke: pal.axis,
                  lineWidth: 1,
                  lineDash: [4, 3],
                },
              },
              {
                type: 'text',
                style: {
                  x: cx,
                  y: cy - 9,
                  text: line1,
                  textAlign: 'center',
                  textVerticalAlign: 'middle',
                  fill: pal.ink,
                  font: '600 12px system-ui, -apple-system, sans-serif',
                },
              },
              {
                type: 'text',
                style: {
                  x: cx,
                  y: cy + 10,
                  text: line2,
                  textAlign: 'center',
                  textVerticalAlign: 'middle',
                  fill: pal.muted,
                  font: '400 10.5px system-ui, -apple-system, sans-serif',
                },
              },
            ],
          };
        },
        data: [[1, yMid]],
      });
    }

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (par: { data?: { point?: ModelPoint } }) => {
          const p = par.data?.point;
          if (!p) return '';
          return formatHierarchicalTooltip(p, pal, [
            `${cohLabel} ${mInfo.short}: <b>${mInfo.fmt(getPointMetric(p, cohort, metric))}</b>`,
            `NACT Uno: ${METRIC_INFO.Uno.fmt(p.nact_Uno)} · CV Uno: ${METRIC_INFO.Uno.fmt(p.cv_Uno)} · Params: ${fmtParams(p.nParams)}`,
          ]);
        },
      },
      legend: {
        top: 0,
        left: 0,
        right: 64,
        data: colorGroups.map((g) => g.label),
        textStyle: { color: pal.ink2, fontSize: 11.5 },
      },
      grid: { left: 64, right: 24, top: 48, bottom: 64 },
      xAxis: {
        type: 'value',
        min: -0.5,
        max: cats.length - 0.5,
        interval: 0.5,
        axisTick: { show: false },
        axisLabel: {
          color: pal.ink,
          fontSize: 11.5,
          formatter: (v: number) =>
            Math.abs(v - Math.round(v)) < 1e-6 && cats[Math.round(v)] ? cats[Math.round(v)].label : '',
        },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        name: `${cohLabel} ${mInfo.short}`,
        nameLocation: 'middle',
        nameGap: 46,
        scale: true,
        axisLabel: { color: pal.ink2 },
        axisLine: { onZero: false, lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series,
    };
  }, [axis, points, stage2LossRows, lossBranchFilter, regimeFilter, splitByVolume, cohort, metric, mInfo, cohLabel, pal, pinnedIds]);

  // ------------------------- Group Summary Table -------------------------
  const groupSummary = useMemo(() => {
    const groups = new Map<string, { label: string; regime: string; color: string; pts: ModelPoint[] }>();
    const source = axis === 'stage2_loss' ? stage2LossPoints : points;
    for (const p of source) {
      const axisName =
        axis === 'longitudinal'
          ? LONGITUDINAL_SHORT[p.longitudinal]
          : axis === 'inputs'
          ? INPUTS_SHORT[p.inputs]
          : axis === 'fusion'
          ? FUSION_SHORT[p.clinicalFusion]
          : axis === 'head'
          ? MTL_LABELS[p.mtl]
          : axis === 'stage2_loss'
          ? LOSS_LABEL_BY_CODE[p.lossCode ?? ''] ?? p.lossCode ?? p.headDetail
          : REGIME_LABELS[p.regime];
      const subKey =
        axis === 'stage2_loss'
          ? p.longitudinal === 'pca'
            ? LOSS_BRANCH_META[lossBranchFilter].ctrlLegend
            : LONGITUDINAL_SHORT[p.longitudinal]
          : splitByVolume
          ? INPUTS_SHORT[p.inputs]
          : REGIME_LABELS[p.regime];
      const color =
        axis === 'stage2_loss'
          ? p.longitudinal === 'pca'
            ? pal.muted
            : p.longitudinal === 'contrastive'
            ? pal.teal
            : p.longitudinal === 'gated'
            ? pal.blue
            : pal.orange
          : splitByVolume
          ? p.useVolume
            ? pal.orange
            : pal.muted
          : regimeColor(p.regime);
      const k = `${axisName}||${subKey}`;
      if (!groups.has(k)) {
        groups.set(k, {
          label: axisName,
          regime: subKey,
          color,
          pts: [],
        });
      }
      groups.get(k)!.pts.push(p);
    }

    return Array.from(groups.values())
      .map((g) => {
        const nactVals = g.pts.map((p) => getPointMetric(p, 'nact', metric)).filter((v): v is number => v != null);
        const cvVals = g.pts.map((p) => getPointMetric(p, 'cv', metric)).filter((v): v is number => v != null);
        const stN = statsOf(nactVals);
        const stC = statsOf(cvVals);
        const bestN = mInfo.higherIsBetter ? stN.max : stN.min;
        const cvWinner = [...g.pts]
          .filter((p) => p.cv_Uno != null)
          .sort((a, b) => (b.cv_Uno ?? -1) - (a.cv_Uno ?? -1))[0];
        return {
          ...g,
          n: g.pts.length,
          nactMed: stN.median,
          nactQ25: stN.q25,
          nactQ75: stN.q75,
          nactBest: bestN,
          cvMed: stC.median,
          cvSelNact: cvWinner ? getPointMetric(cvWinner, 'nact', metric) : null,
        };
      })
      .sort((a, b) => (mInfo.higherIsBetter ? b.nactMed - a.nactMed : a.nactMed - b.nactMed));
  }, [points, stage2LossPoints, axis, lossBranchFilter, splitByVolume, metric, mInfo.higherIsBetter, pal]);

  const pinnedPoints = useMemo(() => {
    const byId = new Map(allPoints.map((p) => [p.id, p]));
    return pinnedIds.map((id) => byId.get(id)).filter((p): p is ModelPoint => Boolean(p));
  }, [allPoints, pinnedIds]);

  const summarySubCol = axis === 'stage2_loss' ? 'Branch' : splitByVolume ? 'Volume' : 'Pipeline';

  const copySummaryMd = () => {
    const hdr = [
      axis === 'stage2_loss' ? 'Survival Loss' : 'Group',
      summarySubCol,
      'N',
      `NACT ${mInfo.short} Median [IQR]`,
      'NACT Best',
      'CV-Selected NACT',
      `CV ${mInfo.short} Median`,
    ];
    const rows = groupSummary.map((r) => [
      r.label,
      r.regime,
      String(r.n),
      `${mInfo.fmt(r.nactMed)} [${mInfo.fmt(r.nactQ25)}–${mInfo.fmt(r.nactQ75)}]`,
      mInfo.fmt(r.nactBest),
      mInfo.fmt(r.cvSelNact),
      mInfo.fmt(r.cvMed),
    ]);
    const md = [`| ${hdr.join(' | ')} |`, `| ${hdr.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
    navigator.clipboard?.writeText(md);
    setCopied('summary');
    setTimeout(() => setCopied(null), 1600);
  };

  const copyDiffMd = () => {
    const hdr = ['Model', 'Backbone', 'Longitudinal MRI', 'Inputs', 'Multimodal Fusion', 'Prediction Head', 'Params', 'NACT Uno', 'CV Uno', 'NACT IBS', 'CV pCR'];
    const rows = pinnedPoints.map((p) => [
      p.shortName,
      p.backboneName,
      `${LONGITUDINAL_SHORT[p.longitudinal]} · ${p.longitudinalDetail}`,
      p.inputsDetail,
      `${FUSION_SHORT[p.clinicalFusion]} · ${p.fusionDetail}`,
      `${MTL_LABELS[p.mtl]} · ${p.headDetail}`,
      fmtParams(p.nParams),
      METRIC_INFO.Uno.fmt(p.nact_Uno),
      METRIC_INFO.Uno.fmt(p.cv_Uno),
      METRIC_INFO.IBS.fmt(p.nact_IBS),
      METRIC_INFO.pcr_AUC.fmt(p.cv_pcr_AUC),
    ]);
    const md = [`| ${hdr.join(' | ')} |`, `| ${hdr.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
    navigator.clipboard?.writeText(md);
    setCopied('diff');
    setTimeout(() => setCopied(null), 1600);
  };

  const sortedRuns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return displayedPoints
      .filter((p) => {
        if (!q) return true;
        return (
          p.backboneName.toLowerCase().includes(q) ||
          p.longitudinalDetail.toLowerCase().includes(q) ||
          LONGITUDINAL_SHORT[p.longitudinal].toLowerCase().includes(q) ||
          p.inputsDetail.toLowerCase().includes(q) ||
          p.fusionDetail.toLowerCase().includes(q) ||
          p.headDetail.toLowerCase().includes(q) ||
          p.shortName.toLowerCase().includes(q) ||
          p.rawId.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const va = getPointMetric(a, cohort, metric) ?? (mInfo.higherIsBetter ? -999 : 999);
        const vb = getPointMetric(b, cohort, metric) ?? (mInfo.higherIsBetter ? -999 : 999);
        return mInfo.higherIsBetter ? vb - va : va - vb;
      });
  }, [displayedPoints, search, cohort, metric, mInfo.higherIsBetter]);

  const backboneName = manifest.encoders.specs[encoder]?.name ?? encoder;

  return (
    <div>
      <PipelineDiagram
        activeBlock={activeBlock}
        backboneName={backboneName}
        onSelectBlock={handleSelectBlock}
      />

      <div className="panel">
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Comparison axis">
            <button type="button" className={axis === 'longitudinal' ? 'active' : ''} onClick={() => selectAxis('longitudinal')}>
              Longitudinal MRI
            </button>
            <button type="button" className={axis === 'inputs' ? 'active' : ''} onClick={() => selectAxis('inputs')}>
              Inputs
            </button>
            <button type="button" className={axis === 'fusion' ? 'active' : ''} onClick={() => selectAxis('fusion')}>
              Multimodal Fusion
            </button>
            <button type="button" className={axis === 'head' ? 'active' : ''} onClick={() => selectAxis('head')}>
              Prediction Head
            </button>
            <button type="button" className={axis === 'stage2_loss' ? 'active' : ''} onClick={() => selectAxis('stage2_loss')}>
              Survival Losses
            </button>
            <button type="button" className={axis === 'cv_vs_nact' ? 'active' : ''} onClick={() => selectAxis('cv_vs_nact')}>
              CV vs External
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: 'auto', flexWrap: 'wrap' }}>
            <select aria-label="Metric" value={metric} onChange={(e) => setMetric(e.target.value as MetricKey)}>
              <option value="Uno">Uno's C (5y)</option>
              <option value="C">Harrell's C</option>
              <option value="IBS">IBS (lower = better)</option>
              <option value="pcr_AUC">CV pCR AUC</option>
            </select>

            <button
              type="button"
              className={`btn ${filtersOpen ? 'active' : ''}`}
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <SlidersHorizontal size={13} />
              <span>Filters</span>
            </button>
          </div>
        </div>

        {filtersOpen && (
          <div className="drawer">
            <div className="filter-grid">
              <div>
                <div className="field-lbl">Pipeline</div>
                <div className="chip-row">
                  {([
                    ['all', 'All'],
                    ['two_stage_convex', REGIME_LABELS.two_stage_convex],
                    ['two_stage_mlp', REGIME_LABELS.two_stage_mlp],
                    ['single_stage', REGIME_LABELS.single_stage],
                  ] as const).map(([k, lbl]) => (
                    <button key={k} type="button" className={`chip ${regimeFilter === k ? 'on' : ''}`} onClick={() => setRegimeFilter(k)}>
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="field-lbl">Inputs (Volume)</div>
                <div className="chip-row">
                  {([
                    ['volume', 'With Volume'],
                    ['novolume', 'Without Volume'],
                    ['both', 'Both'],
                  ] as const).map(([k, lbl]) => (
                    <button key={k} type="button" className={`chip ${volumeFilter === k ? 'on' : ''}`} onClick={() => setVolumeFilter(k)}>
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="field-lbl">Backbone</div>
                <div className="chip-row">
                  {manifest.encoders.order.map((enc) => (
                    <button key={enc} type="button" className={`chip ${encoder === enc ? 'on' : ''}`} onClick={() => setEncoder(enc)}>
                      {manifest.encoders.specs[enc].name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {axis === 'stage2_loss' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', marginBottom: '0.65rem' }}>
            <span className="field-lbl" style={{ marginBottom: 0 }}>Stage-1 Branch</span>
            <div className="chip-row" role="group" aria-label="Stage-1 branch family">
              {LOSS_BRANCH_ORDER.map((bk) => (
                <button
                  key={bk}
                  type="button"
                  className={`chip ${lossBranchFilter === bk ? 'on' : ''}`}
                  onClick={() => setLossBranchFilter(bk)}
                >
                  {LOSS_BRANCH_META[bk].chip}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="stat-strip" style={{ alignItems: 'center' }}>
          <span><strong>{displayedPoints.length}</strong> {axis === 'stage2_loss' ? 'survival-loss runs' : 'models'}</span>
          {regimeFilter !== 'all' && (
            <span>Pipeline: <strong>{REGIME_LABELS[regimeFilter]}</strong></span>
          )}
          <span>Volume: <strong>{volumeFilter === 'volume' ? 'With Volume' : volumeFilter === 'novolume' ? 'Without Volume' : 'Both'}</strong></span>
          <span>Backbone: <strong>{backboneName}</strong></span>
          {loadingBackbone && (
            <span className="updating-pill" style={{ marginLeft: 'auto' }}>
              <span className="updating-dot" />
              Updating…
            </span>
          )}
        </div>

        {axis === 'head' && regimeFilter === 'two_stage_convex' && points.length > 0 && (
          <div className="chart-banner" role="note">
            <span>
              <strong>Two-Stage · Linear Probe is Survival-Only by design:</strong> with frozen Stage-1 features and no hidden MLP layer, an auxiliary linear pCR head shares zero trainable weights with survival (<code>∂L_pcr / ∂w_surv = 0</code>), so MTL reduces identically to Survival Only.
            </span>
            <div className="chart-banner-actions">
              <button type="button" className="btn" onClick={() => setRegimeFilter('two_stage_mlp')}>
                Compare on Two-Stage · MLP
              </button>
              <button type="button" className="btn" onClick={() => setRegimeFilter('all')}>
                Show All Pipelines
              </button>
            </div>
          </div>
        )}

        {axis === 'head' && regimeFilter === 'all' && dataEncoder === 'meddinov3' && points.length > 0 && (
          <div className="chart-banner" role="note">
            <span>
              <strong>Note:</strong> <strong>Two-Stage · Linear Probe</strong> appears only under <em>Survival Only</em> because a linear probe has no shared hidden trunk to couple an auxiliary pCR head (MTL is evaluated on <strong>Two-Stage · MLP</strong> and <strong>Single-Stage</strong>).
            </span>
          </div>
        )}

        {axis === 'inputs' && (regimeFilter === 'two_stage_convex' || regimeFilter === 'single_stage') && points.length > 0 && (
          <div className="chart-banner" role="note">
            <span>
              <strong>Note:</strong> The <em>Without Volume</em> ablation was run only on <strong>Two-Stage · MLP</strong>.
            </span>
            <div className="chart-banner-actions">
              <button type="button" className="btn" onClick={() => setRegimeFilter('all')}>
                Show All Pipelines
              </button>
            </div>
          </div>
        )}

        {stage2LossEmptyReason ? (
          <div className="chart-notice" role="status">
            <p className="chart-notice-text">{stage2LossEmptyReason}</p>
            <button type="button" className="btn active" onClick={showAvailableStage2Losses}>
              Show available 9-loss runs
            </button>
          </div>
        ) : genericEmptyReason ? (
          <div className="chart-notice" role="status">
            <p className="chart-notice-text">{genericEmptyReason}</p>
            <button
              type="button"
              className="btn active"
              onClick={() => {
                setRegimeFilter('all');
                setVolumeFilter('volume');
                if (metric === 'pcr_AUC') setMetric('Uno');
              }}
            >
              Reset filters
            </button>
          </div>
        ) : (
          <EChart
            option={chartOption}
            height={430}
            dark={dark}
            onPointClick={(par: unknown) => {
              const p = (par as { data?: { point?: ModelPoint } })?.data?.point;
              if (p) togglePin(p.id);
            }}
            exportName={`midl-compare-${axis}-${cohort}-${metric}`}
          />
        )}
      </div>

      {pinnedPoints.length > 0 && (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Spec Diff ({pinnedPoints.length})</h2>
              <p className="panel-sub">
                <span className="badge same">Matched</span>{' '}
                <span className="badge diff">Differs</span>
              </p>
            </div>
            <div style={{ display: 'flex', gap: '0.45rem' }}>
              <button type="button" className="btn" onClick={copyDiffMd}>
                {copied === 'diff' ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied === 'diff' ? 'Copied' : 'Copy Markdown'}</span>
              </button>
              <button type="button" className="btn" onClick={() => setPinnedIds([])}>
                <X size={13} /> Clear
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th style={{ width: 165 }}>Block / Metric</th>
                  {pinnedPoints.map((p) => (
                    <th key={p.id}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                        <div>
                          <div>{p.shortName}</div>
                          <div className="cell-detail">{p.backboneName}</div>
                        </div>
                        <button type="button" className="btn" style={{ padding: '0 4px', border: 'none' }} onClick={() => togglePin(p.id)}>
                          ×
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {([
                  ['Pipeline', (p: ModelPoint) => REGIME_LABELS[p.regime]],
                  ['Backbone', (p: ModelPoint) => p.backboneName],
                  ['Longitudinal MRI', (p: ModelPoint) => `${LONGITUDINAL_SHORT[p.longitudinal]} · ${p.longitudinalDetail}`],
                  ['Inputs', (p: ModelPoint) => p.inputsDetail],
                  ['Multimodal Fusion', (p: ModelPoint) => `${FUSION_SHORT[p.clinicalFusion]} · ${p.fusionDetail}`],
                  ['Prediction Head', (p: ModelPoint) => `${MTL_LABELS[p.mtl]} · ${p.headDetail}`],
                ] as [string, (p: ModelPoint) => string][]).map(([lbl, getter]) => {
                  const vals = pinnedPoints.map(getter);
                  const allSame = pinnedPoints.length > 1 && new Set(vals).size === 1;
                  return (
                    <tr key={lbl}>
                      <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>{lbl}</td>
                      {vals.map((v, i) => (
                        <td key={pinnedPoints[i].id}>
                          {pinnedPoints.length > 1 ? <span className={`badge ${allSame ? 'same' : 'diff'}`}>{v}</span> : v}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                <tr>
                  <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>Params</td>
                  {pinnedPoints.map((p) => <td key={p.id}>{fmtParams(p.nParams)}</td>)}
                </tr>
                <tr>
                  <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>NACT Uno / Harrell / IBS</td>
                  {pinnedPoints.map((p) => (
                    <td key={p.id}>
                      <strong>{METRIC_INFO.Uno.fmt(p.nact_Uno)}</strong> / {METRIC_INFO.C.fmt(p.nact_C)} / {METRIC_INFO.IBS.fmt(p.nact_IBS)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>I-SPY 1 CV Uno / pCR AUC</td>
                  {pinnedPoints.map((p) => (
                    <td key={p.id}>
                      <strong>{METRIC_INFO.Uno.fmt(p.cv_Uno)}</strong> / {METRIC_INFO.pcr_AUC.fmt(p.cv_pcr_AUC)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Group Summary</h2>
          <div style={{ display: 'flex', gap: '0.45rem' }}>
            <button type="button" className="btn" onClick={copySummaryMd}>
              {copied === 'summary' ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied === 'summary' ? 'Copied' : 'Copy Markdown'}</span>
            </button>
            <button type="button" className={`btn ${showRunsTable ? 'active' : ''}`} onClick={() => setShowRunsTable(!showRunsTable)}>
              {showRunsTable ? 'Hide Runs' : `Browse ${displayedPoints.length} Runs`}
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{axis === 'stage2_loss' ? 'Survival Loss' : 'Group'}</th>
                <th>{summarySubCol}</th>
                <th>Runs</th>
                <th>NACT {mInfo.short} Median [IQR]</th>
                <th>NACT Best</th>
                <th>CV-Selected NACT</th>
                <th>I-SPY 1 CV Median</th>
              </tr>
            </thead>
            <tbody>
              {groupSummary.map((r) => (
                <tr key={`${r.label}-${r.regime}`}>
                  <td style={{ fontWeight: 600 }}>{r.label}</td>
                  <td>
                    <span className="dot" style={{ background: r.color }} />
                    {r.regime}
                  </td>
                  <td>{r.n}</td>
                  <td>
                    <strong>{mInfo.fmt(r.nactMed)}</strong>{' '}
                    <span style={{ color: 'var(--muted)' }}>[{mInfo.fmt(r.nactQ25)}–{mInfo.fmt(r.nactQ75)}]</span>
                  </td>
                  <td>{mInfo.fmt(r.nactBest)}</td>
                  <td>{mInfo.fmt(r.cvSelNact)}</td>
                  <td>{mInfo.fmt(r.cvMed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {showRunsTable && (
          <div style={{ marginTop: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.5rem' }}>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter runs…"
                style={{ width: 240 }}
              />
            </div>
            <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
              <table className="tbl">
                <thead style={{ position: 'sticky', top: 0, zIndex: 2 }}>
                  <tr>
                    <th>Backbone</th>
                    <th>Longitudinal MRI</th>
                    <th>Inputs</th>
                    <th>Multimodal Fusion</th>
                    <th>Prediction Head</th>
                    <th>Params</th>
                    <th>NACT {mInfo.short}</th>
                    <th>CV {mInfo.short}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRuns.slice(0, 100).map((p) => (
                    <tr
                      key={p.id}
                      className={pinnedIds.includes(p.id) ? 'pinned' : ''}
                      style={{ cursor: 'pointer' }}
                      onClick={() => togglePin(p.id)}
                    >
                      <td>
                        <strong>{p.backboneName}</strong>
                        <div className="cell-detail">{REGIME_LABELS[p.regime]}</div>
                      </td>
                      <td>
                        <strong>{LONGITUDINAL_SHORT[p.longitudinal]}</strong>
                        <div className="cell-detail">{p.longitudinalDetail}</div>
                      </td>
                      <td>
                        <strong>{INPUTS_SHORT[p.inputs]}</strong>
                        <div className="cell-detail">{p.inputsDetail}</div>
                      </td>
                      <td>
                        <strong>{FUSION_SHORT[p.clinicalFusion]}</strong>
                        <div className="cell-detail">{p.fusionDetail}</div>
                      </td>
                      <td>
                        <strong>{MTL_LABELS[p.mtl]}</strong>
                        <div className="cell-detail">{p.headDetail}</div>
                      </td>
                      <td>{fmtParams(p.nParams)}</td>
                      <td><strong>{mInfo.fmt(getPointMetric(p, 'nact', metric))}</strong></td>
                      <td>{mInfo.fmt(getPointMetric(p, 'cv', metric))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
