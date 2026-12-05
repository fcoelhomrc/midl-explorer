import { useEffect, useMemo, useState } from 'react';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table';
import type { EChartsCoreOption } from 'echarts/core';
import { SlidersHorizontal, RotateCcw, Pin } from 'lucide-react';
import type {
  AxisKey,
  Cohort,
  EncoderId,
  FilterState,
  Manifest,
  MetricKey,
  ScaleTraceRow,
  TwoStageCell,
} from '../types';
import {
  applyFilters,
  defaultFilters,
  getCellMetric,
  loadScaleTrace,
  makeCellPin,
  statsOf,
} from '../data/loader';
import { fmtParams, getPalette, hexToRgba, METRIC_INFO } from '../theme';
import { EChart } from '../components/EChart';

type PlotMode = 'flexible' | 'ablation' | 'honesty' | 'capacity';
type XAxisChoice = AxisKey | 'log_params' | 'cv_metric' | 'train_C';
type ColorChoice = AxisKey | 'none';

interface PlotWorkbenchProps {
  manifest: Manifest;
  encoder: EncoderId;
  cells: TwoStageCell[];
  cohort: Cohort;
  metric: MetricKey;
  filters: FilterState;
  setFilters: (f: FilterState) => void;
  pinned: string[];
  togglePin: (id: string) => void;
  showRawIds: boolean;
  dark: boolean;
}

const SCALE_ORDER = ['tiny', 'small', 'medium', 'large', 'huge'];
const BRANCH_ORDER = ['S1-H-MR', 'S1-H-RNC', 'S1-L-MR', 'S1-L-RNC', 'S1-P-MR', 'S1-P-RNC', 'S1-PCA'];
const ALIGNED_ORDER = ['speed', 'first', 'dir'];
const FUSION_ORDER = ['concat', 'gated'];
const MTL_ORDER = ['SURV', 'EQ', 'W73', 'W37', 'UW', 'DWA'];

const AXIS_LABELS: Record<AxisKey, string> = {
  branch: 'Stage-1 Encoder',
  aligned: 'MRI Feature Summary',
  use_ftv: 'Tumour Volumes (FTV)',
  fusion: 'Multimodal Fusion',
  mtl: 'Multi-Task Objective',
  scale: 'Stage-2 Param Scale',
};

function axisValue(c: TwoStageCell, axis: AxisKey): string {
  if (axis === 'use_ftv') return c.use_ftv ? 'true' : 'false';
  return c[axis];
}

function axisOptionLabel(axis: AxisKey, val: string, manifest: Manifest, short = true): string {
  if (axis === 'use_ftv') return val === 'true' ? (short ? 'With FTV' : 'With Tumour Volumes (FTV)') : (short ? 'No FTV' : 'Without Tumour Volumes');
  const meta = manifest.axes[axis][val];
  return meta ? (short ? meta.short : meta.name) : val;
}

function axisOrder(axis: AxisKey): string[] {
  if (axis === 'branch') return BRANCH_ORDER;
  if (axis === 'aligned') return ALIGNED_ORDER;
  if (axis === 'use_ftv') return ['false', 'true'];
  if (axis === 'fusion') return FUSION_ORDER;
  if (axis === 'mtl') return MTL_ORDER;
  return SCALE_ORDER;
}

export function PlotWorkbench({
  manifest,
  encoder,
  cells,
  cohort,
  metric,
  filters,
  setFilters,
  pinned,
  togglePin,
  showRawIds,
  dark,
}: PlotWorkbenchProps) {
  const pal = getPalette(dark);
  const encSpec = manifest.encoders.specs[encoder];
  const [plotMode, setPlotMode] = useState<PlotMode>('flexible');
  const [xAxis, setXAxis] = useState<XAxisChoice>('branch');
  const [colorBy, setColorBy] = useState<ColorChoice>('use_ftv');
  const [ablateAxis, setAblateAxis] = useState<AxisKey>('branch');
  const [ablateRef, setAblateRef] = useState<string>('S1-PCA');
  const [showBaselines, setShowBaselines] = useState(true);
  const [showPareto, setShowPareto] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [search, setSearch] = useState('');
  const [sorting, setSorting] = useState<SortingState>([{ id: 'active_metric', desc: true }]);
  const [scaleTrace, setScaleTrace] = useState<ScaleTraceRow[] | null>(null);

  useEffect(() => {
    setScaleTrace(null);
  }, [encoder]);

  useEffect(() => {
    if (plotMode !== 'capacity' || scaleTrace) return;
    let active = true;
    loadScaleTrace(encoder).then((rows) => {
      if (active) setScaleTrace(rows);
    });
    return () => {
      active = false;
    };
  }, [plotMode, scaleTrace, encoder]);

  // Keep ablateRef valid when ablateAxis changes (default to the simplest choice!)
  useEffect(() => {
    const simplest: Record<AxisKey, string> = {
      branch: 'S1-PCA',
      aligned: 'speed',
      use_ftv: 'false',
      fusion: 'concat',
      mtl: 'SURV',
      scale: 'medium',
    };
    setAblateRef(simplest[ablateAxis]);
  }, [ablateAxis]);

  const filtered = useMemo(() => applyFilters(cells, filters), [cells, filters]);
  const mInfo = METRIC_INFO[metric];
  const cohLabel = cohort === 'nact' ? 'External NACT-Pilot' : 'Internal I-SPY 1 CV';

  // Keep sorting direction aligned with metric (IBS / gap lower is better)
  useEffect(() => {
    setSorting([{ id: 'active_metric', desc: mInfo.higherIsBetter }]);
  }, [metric, mInfo.higherIsBetter]);

  // KPI summary on filtered set
  const kpi = useMemo(() => {
    const vals = filtered.map((c) => getCellMetric(c, cohort, metric)).filter((v): v is number => v != null);
    const st = statsOf(vals);
    const valid = filtered.filter((c) => getCellMetric(c, cohort, metric) != null);
    const sorted = [...valid].sort((a, b) => {
      const va = getCellMetric(a, cohort, metric)!;
      const vb = getCellMetric(b, cohort, metric)!;
      return mInfo.higherIsBetter ? vb - va : va - vb;
    });
    const best = sorted[0] ?? null;
    // Strictly CV-selected winner inside current slice (by cv_Uno)
    const cvWinner = [...filtered].sort((a, b) => b.cv_Uno - a.cv_Uno)[0] ?? null;
    const medianParams = statsOf(filtered.map((c) => c.n_params)).median;
    return { st, best, cvWinner, medianParams };
  }, [filtered, cohort, metric, mInfo.higherIsBetter]);

  const refLines = useMemo(() => {
    if (!showBaselines) return [];
    const out: { label: string; value: number; color: string; align: 'insideEndTop' | 'insideStartTop' }[] = [];
    for (const r of manifest.references) {
      let val: number | undefined;
      const prefix = cohort === 'nact' ? 'nact' : 'ispy1_cv';
      if (metric === 'Uno') val = r[`${prefix}_Uno`];
      else if (metric === 'C') val = r[`${prefix}_C`];
      else if (metric === 'iAUC') val = r[`${prefix}_iAUC`];
      else if (metric === 'IBS') val = r[`${prefix}_IBS`];
      if (val != null) {
        const color =
          r.id === 'ref:e2e'
            ? pal.blue
            : r.id === 'ref:pca_lin'
            ? pal.muted
            : r.id === 'ref:cf_ridge'
            ? pal.teal
            : r.id === 'ref:cf_mtlr'
            ? pal.green
            : pal.muted;
        const align: 'insideEndTop' | 'insideStartTop' =
          r.id === 'ref:cf_ridge' || r.id === 'ref:e2e' ? 'insideStartTop' : 'insideEndTop';
        out.push({ label: `${r.label}: ${mInfo.fmt(val)}`, value: val, color, align });
      }
    }
    return out;
  }, [showBaselines, manifest.references, cohort, metric, pal, mInfo]);

  const toggleFilterOption = (axis: AxisKey, val: string) => {
    const curr = filters[axis] as string[];
    const exists = curr.includes(val);
    const next = exists ? curr.filter((x) => x !== val) : [...curr, val];
    if (next.length === 0) return; // keep at least 1 selected
    setFilters({ ...filters, [axis]: next });
  };

  const soloFilterOption = (axis: AxisKey, val: string) => {
    setFilters({ ...filters, [axis]: [val] });
  };

  const resetAxis = (axis: AxisKey) => {
    setFilters({ ...filters, [axis]: defaultFilters()[axis] });
  };

  const applyPreset = (preset: 'all' | 'ftv' | 'simple' | 'parsimonious' | 's1hmr') => {
    const def = defaultFilters();
    if (preset === 'all') setFilters(def);
    else if (preset === 'ftv') setFilters({ ...def, use_ftv: ['true'] });
    else if (preset === 'simple')
      setFilters({ ...def, use_ftv: ['true'], fusion: ['concat'], aligned: ['speed', 'first'] });
    else if (preset === 'parsimonious')
      setFilters({ ...def, use_ftv: ['true'], fusion: ['concat'], scale: ['small', 'medium', 'large'] });
    else if (preset === 's1hmr')
      setFilters({ ...def, branch: ['S1-H-MR', 'S1-PCA'], use_ftv: ['true'], fusion: ['concat'] });
  };

  // ------------------------- Chart 1: Flexible XY / Distribution Plot -------------------------
  const flexibleOption: EChartsCoreOption = useMemo(() => {
    const isNumericX = xAxis === 'log_params' || xAxis === 'cv_metric' || xAxis === 'train_C';
    const colorKeys = colorBy === 'none' ? ['all'] : axisOrder(colorBy).filter((v) => (filters[colorBy] as string[]).includes(v));
    const branchColors: Record<string, string> = {
      'S1-H-MR': pal.orange,
      'S1-H-RNC': pal.red,
      'S1-L-MR': pal.blue,
      'S1-L-RNC': pal.teal,
      'S1-P-MR': pal.green,
      'S1-P-RNC': pal.purple,
      'S1-PCA': pal.muted,
    };
    const colorMap: Record<string, string> = {};
    colorKeys.forEach((k, idx) => {
      if (colorBy === 'use_ftv') colorMap[k] = k === 'true' ? pal.orange : pal.muted;
      else if (colorBy === 'branch') colorMap[k] = branchColors[k] ?? pal.series[idx % pal.series.length];
      else if (colorBy === 'fusion') colorMap[k] = k === 'concat' ? pal.green : pal.blue;
      else colorMap[k] = pal.series[idx % pal.series.length];
    });

    const markLineData = refLines.map((rl) => ({
      yAxis: rl.value,
      name: rl.label,
      lineStyle: { color: rl.color, type: 'dashed', width: 1.5 },
      label: { formatter: rl.label, position: rl.align, color: rl.color, fontSize: 10.5 },
    }));

    if (isNumericX) {
      const getX = (c: TwoStageCell): number | null => {
        if (xAxis === 'log_params') return Math.log10(Math.max(1, c.n_params));
        if (xAxis === 'train_C') return c.train_C;
        // cv_metric
        const other: Cohort = cohort === 'nact' ? 'cv' : 'nact';
        return getCellMetric(c, other, metric);
      };
      const xTitle =
        xAxis === 'log_params'
          ? 'Stage-2 trainable weights (log₁₀ scale)'
          : xAxis === 'train_C'
          ? "Training Harrell's C"
          : `${cohort === 'nact' ? 'Internal I-SPY 1 CV' : 'External NACT-Pilot'} ${mInfo.short}`;

      const series: Record<string, unknown>[] = colorKeys.map((ck) => {
        const sub = filtered.filter((c) => (colorBy === 'none' ? true : axisValue(c, colorBy) === ck));
        const pts = sub
          .map((c) => {
            const xv = getX(c);
            const yv = getCellMetric(c, cohort, metric);
            if (xv == null || yv == null) return null;
            const isPinned = pinned.includes(makeCellPin(encoder, c.cell));
            return {
              value: [xv, yv],
              cell: c,
              symbolSize: isPinned ? 12 : 7,
              itemStyle: isPinned
                ? { color: colorMap[ck], borderColor: pal.ink, borderWidth: 2 }
                : { color: hexToRgba(colorMap[ck], 0.78) },
            };
          })
          .filter(Boolean);
        return {
          name: colorBy === 'none' ? 'All filtered' : axisOptionLabel(colorBy, ck, manifest),
          type: 'scatter',
          itemStyle: { color: colorMap[ck] },
          data: pts,
          emphasis: { scale: 1.35 },
          markLine: ck === colorKeys[0] && markLineData.length ? { silent: true, symbol: 'none', data: markLineData } : undefined,
        };
      });

      // Optional Pareto frontier for log_params (simplest non-dominated models!)
      if (showPareto && xAxis === 'log_params') {
        const pts = filtered
          .map((c) => ({ x: Math.log10(Math.max(1, c.n_params)), y: getCellMetric(c, cohort, metric), c }))
          .filter((p): p is { x: number; y: number; c: TwoStageCell } => p.y != null)
          .sort((a, b) => a.x - b.x);
        const front: [number, number][] = [];
        let bestSoFar = mInfo.higherIsBetter ? -Infinity : Infinity;
        for (const p of pts) {
          const better = mInfo.higherIsBetter ? p.y > bestSoFar : p.y < bestSoFar;
          if (better) {
            bestSoFar = p.y;
            front.push([p.x, p.y]);
          }
        }
        series.push({
          name: 'Parsimony frontier',
          type: 'line',
          data: front,
          symbol: 'none',
          lineStyle: { color: pal.ink, width: 1.8, type: 'solid' },
          silent: true,
        });
      }

      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'item',
          backgroundColor: pal.surface,
          borderColor: pal.axis,
          textStyle: { color: pal.ink, fontSize: 12 },
          formatter: (p: { data?: { cell?: TwoStageCell } }) => {
            const c = p.data?.cell;
            if (!c) return '';
            const yv = getCellMetric(c, cohort, metric);
            return [
              `<b>${manifest.axes.branch[c.branch]?.short ?? c.branch} · ${manifest.axes.aligned[c.aligned]?.short ?? c.aligned}${c.use_ftv ? '+FTV' : ''} · ${c.fusion} · ${c.mtl}</b>`,
              showRawIds ? `<span style="font-family:monospace;font-size:11px;color:${pal.muted}">${c.cell}</span>` : '',
              `${cohLabel} ${mInfo.short}: <b>${mInfo.fmt(yv)}</b>`,
              `I-SPY 1 CV Uno's C: ${c.cv_Uno.toFixed(3)} · NACT Uno's C: ${c.nact_Uno.toFixed(3)}`,
              `Params: ${fmtParams(c.n_params)} (${c.scale}) · Click to pin`,
            ]
              .filter(Boolean)
              .join('<br/>');
          },
        },
        legend: { top: 0, left: 0, right: 62, textStyle: { color: pal.ink2, fontSize: 11 } },
        grid: { left: 58, right: 24, top: 56, bottom: 52 },
        xAxis: {
          type: 'value',
          name: xTitle,
          nameLocation: 'middle',
          nameGap: 32,
          scale: true,
          axisLabel: {
            color: pal.ink2,
            formatter: (v: number) => (xAxis === 'log_params' ? fmtParams(Math.round(10 ** v)) : v.toFixed(2)),
          },
          axisLine: { lineStyle: { color: pal.axis } },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        yAxis: {
          type: 'value',
          name: `${cohLabel} ${mInfo.short}`,
          scale: true,
          axisLabel: { color: pal.ink2 },
          axisLine: { lineStyle: { color: pal.axis } },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        series,
      };
    }

    // Categorical X: Jittered strip plot + crisp Median & IQR custom overlay!
    const cats = axisOrder(xAxis).filter((v) => (filters[xAxis] as string[]).includes(v));
    const catLabels = cats.map((v) => axisOptionLabel(xAxis, v, manifest));

    // Deterministic jitter per cell
    const hashUnit = (s: string) => {
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return ((h >>> 0) % 1000) / 1000 - 0.5;
    };

    const series: Record<string, unknown>[] = [];
    const nColors = colorKeys.length;
    const sameAxis = colorBy === xAxis;

    colorKeys.forEach((ck, ci) => {
      const sub = filtered.filter((c) => (colorBy === 'none' ? true : axisValue(c, colorBy) === ck));
      const offset = nColors > 1 && !sameAxis ? ((ci / (nColors - 1)) - 0.5) * 0.44 : 0;
      const spread = nColors > 1 && !sameAxis ? 0.14 : 0.28;
      const pts = sub
        .map((c) => {
          const xi = cats.indexOf(axisValue(c, xAxis));
          const yv = getCellMetric(c, cohort, metric);
          if (xi < 0 || yv == null) return null;
          const isPinned = pinned.includes(makeCellPin(encoder, c.cell));
          return {
            value: [xi + offset + hashUnit(c.cell) * spread, yv],
            cell: c,
            symbolSize: isPinned ? 11 : 6.5,
            itemStyle: isPinned
              ? { color: colorMap[ck], borderColor: pal.ink, borderWidth: 2 }
              : { color: hexToRgba(colorMap[ck], 0.7) },
          };
        })
        .filter(Boolean);

      series.push({
        name: colorBy === 'none' ? 'Configurations' : axisOptionLabel(colorBy, ck, manifest),
        type: 'scatter',
        itemStyle: { color: colorMap[ck] },
        data: pts,
        z: 3,
        markLine: ci === 0 && markLineData.length ? { silent: true, symbol: 'none', data: markLineData } : undefined,
      });

      // Median diamond + IQR whisker for each (cat, colorKey)
      const summaryData: [number, number, number, number][] = [];
      cats.forEach((cat, xi) => {
        const g = sub
          .filter((c) => axisValue(c, xAxis) === cat)
          .map((c) => getCellMetric(c, cohort, metric))
          .filter((v): v is number => v != null);
        if (g.length > 0) {
          const st = statsOf(g);
          summaryData.push([xi + offset, st.q25, st.median, st.q75]);
        }
      });

      series.push({
        name: `${ck}-summary`,
        type: 'custom',
        silent: true,
        z: 5,
        renderItem: (_params: unknown, api: { value: (i: number) => number; coord: (p: [number, number]) => [number, number] }) => {
          const x = api.value(0);
          const q25 = api.coord([x, api.value(1)]);
          const med = api.coord([x, api.value(2)]);
          const q75 = api.coord([x, api.value(3)]);
          return {
            type: 'group',
            children: [
              {
                type: 'line',
                shape: { x1: q25[0], y1: q25[1], x2: q75[0], y2: q75[1] },
                style: { stroke: pal.ink, lineWidth: 2.2 },
              },
              {
                type: 'line',
                shape: { x1: med[0] - 8, y1: med[1], x2: med[0] + 8, y2: med[1] },
                style: { stroke: pal.ink, lineWidth: 2.8 },
              },
            ],
          };
        },
        data: summaryData,
      });
    });

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (p: { data?: { cell?: TwoStageCell } }) => {
          const c = p.data?.cell;
          if (!c) return '';
          const yv = getCellMetric(c, cohort, metric);
          return [
            `<b>${manifest.axes.branch[c.branch]?.short ?? c.branch} · ${manifest.axes.aligned[c.aligned]?.short ?? c.aligned}${c.use_ftv ? '+FTV' : ''} · ${c.fusion} · ${c.mtl}</b>`,
            showRawIds ? `<span style="font-family:monospace;font-size:11px;color:${pal.muted}">${c.cell}</span>` : '',
            `${cohLabel} ${mInfo.short}: <b>${mInfo.fmt(yv)}</b>`,
            `I-SPY 1 CV Uno's C: ${c.cv_Uno.toFixed(3)} · NACT Uno's C: ${c.nact_Uno.toFixed(3)}`,
            `Params: ${fmtParams(c.n_params)} (${c.scale}) · Click to pin`,
          ]
            .filter(Boolean)
            .join('<br/>');
        },
      },
      legend: {
        top: 0,
        left: 0,
        right: 62,
        data: colorKeys.map((ck) => (colorBy === 'none' ? 'Configurations' : axisOptionLabel(colorBy, ck, manifest))),
        textStyle: { color: pal.ink2, fontSize: 11 },
      },
      grid: { left: 58, right: 24, top: 58, bottom: 64 },
      xAxis: {
        type: 'value',
        min: -0.5,
        max: cats.length - 0.5,
        interval: 0.5,
        axisTick: { show: false },
        axisLabel: {
          color: pal.ink,
          fontSize: 11,
          formatter: (v: number) =>
            Math.abs(v - Math.round(v)) < 1e-6 && catLabels[Math.round(v)] ? catLabels[Math.round(v)] : '',
          rotate: cats.length > 5 ? 16 : 0,
        },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        name: `${cohLabel} ${mInfo.short}`,
        nameLocation: 'middle',
        nameGap: 44,
        scale: true,
        axisLabel: { color: pal.ink2 },
        axisLine: { onZero: false, lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series,
    };
  }, [filtered, xAxis, colorBy, filters, cohort, metric, manifest, encoder, pal, pinned, refLines, showPareto, showRawIds, cohLabel, mInfo]);

  // ------------------------- Chart 2: Paired Controlled Ablation -------------------------
  const pairedStats = useMemo(() => {
    // Pair every cell in `filtered` that shares ALL axes EXCEPT `ablateAxis` (and ignore scale if ablating scale, else scale varies per cell search)
    const otherAxes: AxisKey[] = (['branch', 'aligned', 'use_ftv', 'fusion', 'mtl'] as AxisKey[]).filter(
      (a) => a !== ablateAxis
    );
    const byKey = new Map<string, Map<string, TwoStageCell[]>>();
    for (const c of filtered) {
      const k = otherAxes.map((a) => axisValue(c, a)).join('|');
      const v = axisValue(c, ablateAxis);
      if (!byKey.has(k)) byKey.set(k, new Map());
      const m = byKey.get(k)!;
      if (!m.has(v)) m.set(v, []);
      m.get(v)!.push(c);
    }

    const options = axisOrder(ablateAxis).filter((o) => o !== ablateRef);
    const rows: {
      option: string;
      label: string;
      nPairs: number;
      meanDelta: number;
      medianDelta: number;
      q25: number;
      q75: number;
      pctImproved: number;
    }[] = [];

    for (const opt of options) {
      const deltas: number[] = [];
      for (const grp of byKey.values()) {
        const refCells = grp.get(ablateRef);
        const optCells = grp.get(opt);
        if (!refCells?.length || !optCells?.length) continue;
        const refVals = refCells.map((c) => getCellMetric(c, cohort, metric)).filter((x): x is number => x != null);
        const optVals = optCells.map((c) => getCellMetric(c, cohort, metric)).filter((x): x is number => x != null);
        if (!refVals.length || !optVals.length) continue;
        const rMean = refVals.reduce((a, b) => a + b, 0) / refVals.length;
        const oMean = optVals.reduce((a, b) => a + b, 0) / optVals.length;
        deltas.push(oMean - rMean);
      }
      if (deltas.length > 0) {
        const st = statsOf(deltas);
        const improved = deltas.filter((d) => (mInfo.higherIsBetter ? d > 0 : d < 0)).length;
        rows.push({
          option: opt,
          label: axisOptionLabel(ablateAxis, opt, manifest, false),
          nPairs: deltas.length,
          meanDelta: st.mean,
          medianDelta: st.median,
          q25: st.q25,
          q75: st.q75,
          pctImproved: (100 * improved) / deltas.length,
        });
      }
    }
    return rows.sort((a, b) => (mInfo.higherIsBetter ? b.medianDelta - a.medianDelta : a.medianDelta - b.medianDelta));
  }, [filtered, ablateAxis, ablateRef, cohort, metric, manifest, mInfo.higherIsBetter]);

  const ablationOption: EChartsCoreOption = useMemo(() => {
    const rev = [...pairedStats].reverse();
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
          return [
            `<b>${r.label}</b> vs <b>${axisOptionLabel(ablateAxis, ablateRef, manifest, false)}</b>`,
            `Matched pairs: <b>${r.nPairs}</b> (all other axes held fixed)`,
            `Median Δ ${mInfo.short}: <b>${r.medianDelta >= 0 ? '+' : ''}${r.medianDelta.toFixed(4)}</b> (IQR ${r.q25.toFixed(4)} to ${r.q75.toFixed(4)})`,
            `Mean Δ: ${r.meanDelta >= 0 ? '+' : ''}${r.meanDelta.toFixed(4)}`,
            `Pairs improved: <b>${r.pctImproved.toFixed(0)}%</b>`,
          ].join('<br/>');
        },
      },
      grid: { left: 225, right: 68, top: 28, bottom: 48 },
      xAxis: {
        type: 'value',
        name: `Paired Δ ${cohLabel} ${mInfo.short} (vs ${axisOptionLabel(ablateAxis, ablateRef, manifest)})`,
        nameLocation: 'middle',
        nameGap: 30,
        axisLabel: { color: pal.ink2, formatter: (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(3)}` },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      yAxis: {
        type: 'category',
        data: rev.map((r) => r.label),
        axisLabel: { color: pal.ink, fontSize: 11.5 },
        axisLine: { lineStyle: { color: pal.axis } },
      },
      series: [
        {
          type: 'bar',
          barWidth: 22,
          data: rev.map((r) => {
            const good = mInfo.higherIsBetter ? r.medianDelta >= 0 : r.medianDelta <= 0;
            return {
              value: Number(r.medianDelta.toFixed(4)),
              itemStyle: { color: good ? pal.orange : pal.blue, borderRadius: 3 },
            };
          }),
          label: {
            show: true,
            position: 'right',
            color: pal.ink2,
            fontSize: 11,
            formatter: (p: { dataIndex: number }) => {
              const r = rev[p.dataIndex];
              return `${r.medianDelta >= 0 ? '+' : ''}${r.medianDelta.toFixed(3)} (${r.pctImproved.toFixed(0)}% win)`;
            },
          },
          markLine: {
            silent: true,
            symbol: 'none',
            data: [{ xAxis: 0, lineStyle: { color: pal.ink, width: 1.5, type: 'solid' } }],
          },
        },
      ],
    };
  }, [pairedStats, ablateAxis, ablateRef, manifest, pal, cohLabel, mInfo]);

  // ------------------------- Chart 3: Selection Honesty (CV vs External) -------------------------
  const honestyOption: EChartsCoreOption = useMemo(() => {
    const withFtv = filtered.filter((c) => c.use_ftv);
    const noFtv = filtered.filter((c) => !c.use_ftv);
    const makePts = (arr: TwoStageCell[], color: string) =>
      arr
        .map((c) => {
          const x = getCellMetric(c, 'cv', metric);
          const y = getCellMetric(c, 'nact', metric);
          if (x == null || y == null) return null;
          const isPinned = pinned.includes(makeCellPin(encoder, c.cell));
          return {
            value: [x, y],
            cell: c,
            symbolSize: isPinned ? 12 : 7,
            itemStyle: isPinned ? { color, borderColor: pal.ink, borderWidth: 2.2 } : { color: hexToRgba(color, 0.75) },
          };
        })
        .filter(Boolean);

    const refPts = manifest.references
      .map((r) => {
        let x: number | undefined;
        let y: number | undefined;
        if (metric === 'Uno') { x = r.ispy1_cv_Uno; y = r.nact_Uno; }
        else if (metric === 'C') { x = r.ispy1_cv_C; y = r.nact_C; }
        else if (metric === 'iAUC') { x = r.ispy1_cv_iAUC; y = r.nact_iAUC; }
        else if (metric === 'IBS') { x = r.ispy1_cv_IBS; y = r.nact_IBS; }
        if (x == null || y == null) return null;
        return { value: [x, y], name: r.label, refId: r.id };
      })
      .filter(Boolean);

    const sp = encSpec.spotlight;
    const spotlightDefs =
      sp.lead.cell === sp.peak.cell
        ? [
            { key: sp.top_cv.cell, name: 'CV-Selected #1', color: pal.green },
            { key: sp.peak.cell, name: 'Lead & Peak External', color: pal.red },
          ]
        : [
            { key: sp.top_cv.cell, name: 'CV-Selected #1', color: pal.green },
            { key: sp.lead.cell, name: `${encSpec.name} Lead`, color: pal.orangeDark },
            { key: sp.peak.cell, name: 'Peak External', color: pal.red },
          ];

    const spotlights = spotlightDefs
      .map((s) => {
        const c = cells.find((x) => x.cell === s.key);
        if (!c) return null;
        const x = getCellMetric(c, 'cv', metric);
        const y = getCellMetric(c, 'nact', metric);
        if (x == null || y == null) return null;
        return {
          name: s.name,
          value: [x, y],
          cell: c,
          itemStyle: { color: s.color, borderColor: pal.ink, borderWidth: 2 },
        };
      })
      .filter(Boolean);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (p: { data?: { cell?: TwoStageCell; name?: string; value?: [number, number] } }) => {
          if (p.data?.cell) {
            const c = p.data.cell;
            return [
              `<b>${manifest.axes.branch[c.branch]?.short ?? c.branch} · ${manifest.axes.aligned[c.aligned]?.short ?? c.aligned}${c.use_ftv ? '+FTV' : ''} · ${c.fusion} · ${c.mtl}</b>`,
              showRawIds ? `<span style="font-family:monospace;font-size:11px;color:${pal.muted}">${c.cell}</span>` : '',
              `I-SPY 1 CV ${mInfo.short}: <b>${mInfo.fmt(getCellMetric(c, 'cv', metric))}</b>`,
              `External NACT ${mInfo.short}: <b>${mInfo.fmt(getCellMetric(c, 'nact', metric))}</b>`,
              `Params: ${fmtParams(c.n_params)} · Click to pin`,
            ].filter(Boolean).join('<br/>');
          }
          if (p.data?.name && p.data?.value) {
            return `<b>${p.data.name}</b><br/>CV: ${mInfo.fmt(p.data.value[0])} · NACT: ${mInfo.fmt(p.data.value[1])}`;
          }
          return '';
        },
      },
      legend: { top: 0, left: 0, right: 62, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 58, right: 24, top: 52, bottom: 52 },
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
        scale: true,
        axisLabel: { color: pal.ink2 },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series: [
        { name: 'Two-Stage + FTV', type: 'scatter', itemStyle: { color: pal.orange }, data: makePts(withFtv, pal.orange) },
        { name: 'Two-Stage (no FTV)', type: 'scatter', itemStyle: { color: pal.muted }, data: makePts(noFtv, pal.muted) },
        {
          name: 'Study Baselines',
          type: 'scatter',
          symbol: 'diamond',
          symbolSize: 13,
          itemStyle: { color: pal.blue, borderColor: pal.ink, borderWidth: 1.5 },
          label: { show: true, position: 'top', formatter: '{b}', color: pal.blue, fontSize: 10.5 },
          data: refPts,
        },
        {
          name: 'Spotlight Configs',
          type: 'scatter',
          symbol: 'triangle',
          symbolSize: 14,
          itemStyle: { color: pal.red },
          label: { show: true, position: 'right', formatter: '{b}', color: pal.ink, fontSize: 10.5 },
          data: spotlights,
        },
      ],
    };
  }, [filtered, cells, manifest, encoder, encSpec, metric, mInfo, pal, pinned, showRawIds]);

  // ------------------------- Chart 4: Capacity Curve (lazy scale_trace.csv) -------------------------
  const capacityOption: EChartsCoreOption = useMemo(() => {
    const allowedCells = new Set(filtered.map((c) => c.cell));
    const traceFiltered = (scaleTrace ?? []).filter((r) => allowedCells.has(r.cell));
    const labels = SCALE_ORDER.map((s) => manifest.axes.scale[s]?.name ?? s);
    const heldOutByScale = SCALE_ORDER.map((s) => {
      const vals = filtered.filter((c) => c.scale === s).map((c) => getCellMetric(c, cohort, metric)).filter((v): v is number => v != null);
      return vals.length ? Number(statsOf(vals).mean.toFixed(4)) : null;
    });
    const trainByScale = SCALE_ORDER.map((s) => {
      const vals = traceFiltered.filter((r) => r.scale === s).map((r) => r.best_train_c).filter(Number.isFinite);
      return vals.length ? Number(statsOf(vals).mean.toFixed(4)) : null;
    });
    const valByScale = SCALE_ORDER.map((s) => {
      const vals = traceFiltered.filter((r) => r.scale === s).map((r) => r.best_val_c).filter(Number.isFinite);
      return vals.length ? Number(statsOf(vals).mean.toFixed(4)) : null;
    });

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink } },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 58, right: 24, top: 44, bottom: 48 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: pal.ink, fontSize: 11 },
        axisLine: { lineStyle: { color: pal.axis } },
      },
      yAxis: {
        type: 'value',
        name: 'Mean Concordance',
        scale: true,
        axisLabel: { color: pal.ink2 },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series: [
        { name: 'Inner Train C (all cells)', type: 'line', data: trainByScale, symbolSize: 8, lineStyle: { color: pal.muted, type: 'dotted', width: 2 }, itemStyle: { color: pal.muted } },
        { name: 'Inner Val C (all cells)', type: 'line', data: valByScale, symbolSize: 8, lineStyle: { color: pal.blue, type: 'dashed', width: 2 }, itemStyle: { color: pal.blue } },
        { name: `Held-out ${cohLabel} ${mInfo.short} (selected scale)`, type: 'line', data: heldOutByScale, symbolSize: 9, lineStyle: { color: pal.orange, width: 2.8 }, itemStyle: { color: pal.orange } },
      ],
    };
  }, [scaleTrace, filtered, cohort, metric, manifest, pal, cohLabel, mInfo]);

  // ------------------------- TanStack Table -------------------------
  const tableData = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return filtered;
    return filtered.filter(
      (c) =>
        c.cell.toLowerCase().includes(q) ||
        (manifest.axes.branch[c.branch]?.name ?? '').toLowerCase().includes(q) ||
        (manifest.axes.mtl[c.mtl]?.name ?? '').toLowerCase().includes(q) ||
        c.fusion.toLowerCase().includes(q) ||
        c.scale.toLowerCase().includes(q)
    );
  }, [filtered, search, manifest]);

  const colHelper = createColumnHelper<TwoStageCell>();
  const columns = useMemo(
    () => [
      colHelper.display({
        id: 'pin',
        header: 'Pin',
        cell: (info) => {
          const id = makeCellPin(encoder, info.row.original.cell);
          const isPinned = pinned.includes(id);
          return (
            <button
              type="button"
              className={`chip ${isPinned ? 'on' : ''}`}
              onClick={() => togglePin(id)}
              title={isPinned ? 'Unpin model' : 'Pin for side-by-side comparison'}
            >
              <Pin size={11} />
            </button>
          );
        },
      }),
      colHelper.accessor('branch', {
        header: 'Stage-1 Encoder',
        cell: (info) => (
          <div>
            <strong>{manifest.axes.branch[info.getValue()]?.short ?? info.getValue()}</strong>
            {showRawIds && <div className="mono" style={{ color: 'var(--muted)', fontSize: '0.7rem' }}>{info.row.original.cell}</div>}
          </div>
        ),
      }),
      colHelper.accessor('aligned', {
        header: 'MRI Inputs',
        cell: (info) =>
          `${manifest.axes.aligned[info.getValue()]?.short ?? info.getValue()}${info.row.original.use_ftv ? ' + FTV' : ''}`,
      }),
      colHelper.accessor('fusion', {
        header: 'Fusion',
        cell: (info) => manifest.axes.fusion[info.getValue()]?.short ?? info.getValue(),
      }),
      colHelper.accessor('mtl', {
        header: 'Objective',
        cell: (info) => manifest.axes.mtl[info.getValue()]?.short ?? info.getValue(),
      }),
      colHelper.accessor('n_params', {
        header: 'Params',
        cell: (info) => `${fmtParams(info.getValue())} (${info.row.original.scale})`,
      }),
      colHelper.accessor((r) => getCellMetric(r, cohort, metric) ?? -999, {
        id: 'active_metric',
        header: `${cohort === 'nact' ? 'NACT' : 'CV'} ${mInfo.short}`,
        cell: (info) => <strong>{mInfo.fmt(getCellMetric(info.row.original, cohort, metric))}</strong>,
      }),
      colHelper.accessor('nact_Uno', {
        header: 'NACT Uno',
        cell: (info) => info.getValue().toFixed(3),
      }),
      colHelper.accessor('cv_Uno', {
        header: 'CV Uno',
        cell: (info) => info.getValue().toFixed(3),
      }),
      colHelper.accessor('nact_IBS', {
        header: 'NACT IBS',
        cell: (info) => info.getValue().toFixed(4),
      }),
      colHelper.accessor('cv_pcr_AUC', {
        header: 'CV pCR',
        cell: (info) => (info.getValue() == null ? '—' : info.getValue()!.toFixed(3)),
      }),
    ],
    [colHelper, pinned, togglePin, manifest, encoder, showRawIds, cohort, metric, mInfo]
  );

  const table = useReactTable({
    data: tableData,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const handleChartClick = (params: unknown) => {
    const p = params as { data?: { cell?: TwoStageCell; refId?: string } };
    if (p?.data?.cell) togglePin(makeCellPin(encoder, p.data.cell.cell));
    else if (p?.data?.refId) togglePin(p.data.refId);
  };

  return (
    <div>
      {/* KPI summary row */}
      <div className="grid-4" style={{ marginBottom: '0.9rem' }}>
        <div className="kpi-card">
          <div className="kpi-label">Active Slice</div>
          <div className="kpi-value">
            {filtered.length} <span style={{ fontSize: '0.85rem', fontWeight: 400, color: 'var(--muted)' }}>/ {cells.length}</span>
          </div>
          <div className="kpi-sub">Median size: {fmtParams(kpi.medianParams)} weights</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Slice Median {mInfo.short} ({cohort === 'nact' ? 'NACT' : 'CV'})</div>
          <div className="kpi-value">{mInfo.fmt(kpi.st.median)}</div>
          <div className="kpi-sub">IQR: {mInfo.fmt(kpi.st.q25)} – {mInfo.fmt(kpi.st.q75)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Leak-Free CV-Selected #1</div>
          <div className="kpi-value">
            {kpi.cvWinner ? mInfo.fmt(getCellMetric(kpi.cvWinner, cohort, metric)) : '—'}
          </div>
          <div className="kpi-sub">
            {kpi.cvWinner
              ? `${manifest.axes.branch[kpi.cvWinner.branch]?.short} · ${kpi.cvWinner.fusion} · ${kpi.cvWinner.mtl} (${fmtParams(kpi.cvWinner.n_params)})`
              : 'No cells'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Best in Current Slice</div>
          <div className="kpi-value">
            {kpi.best ? mInfo.fmt(getCellMetric(kpi.best, cohort, metric)) : '—'}
          </div>
          <div className="kpi-sub">
            {kpi.best
              ? `${manifest.axes.branch[kpi.best.branch]?.short} · ${kpi.best.fusion} · ${kpi.best.mtl} (${fmtParams(kpi.best.n_params)})`
              : 'No cells'}
          </div>
        </div>
      </div>

      {/* Axis-Lock & Simplification Filter Bar */}
      <div className="card">
        <div className="card-head" style={{ marginBottom: filtersOpen ? '0.6rem' : 0 }}>
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <SlidersHorizontal size={15} />
              Axis-Lock & Simplification Controls
            </h3>
            <p className="card-sub">
              Click chips to include/exclude, double-click any chip to solo-lock that value, or test a paper curation preset.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.4rem' }}>
            <button type="button" className="icon-btn" onClick={() => setFilters(defaultFilters())}>
              <RotateCcw size={13} /> Reset All
            </button>
            <button type="button" className="icon-btn" onClick={() => setFiltersOpen(!filtersOpen)}>
              {filtersOpen ? 'Hide Filters' : 'Show Filters'}
            </button>
          </div>
        </div>

        <div className="preset-bar">
          <span className="control-label">Presets:</span>
          <button type="button" className="preset-btn" onClick={() => applyPreset('all')}>All 504 cells</button>
          <button type="button" className="preset-btn" onClick={() => applyPreset('ftv')}>With FTV only (252)</button>
          <button type="button" className="preset-btn" onClick={() => applyPreset('simple')}>Simple Concat + Compact MRI</button>
          <button type="button" className="preset-btn" onClick={() => applyPreset('parsimonious')}>Parsimonious (≤10k, Concat+FTV)</button>
          <button type="button" className="preset-btn" onClick={() => applyPreset('s1hmr')}>Lead Branch vs PCA-8 Control</button>
        </div>

        {filtersOpen && (
          <div className="filter-grid">
            {(['branch', 'aligned', 'use_ftv', 'fusion', 'mtl', 'scale'] as AxisKey[]).map((axis) => {
              const opts = axisOrder(axis);
              const selected = filters[axis] as string[];
              return (
                <div key={axis}>
                  <div className="filter-axis-head">
                    <span className="filter-axis-title">{AXIS_LABELS[axis]}</span>
                    {selected.length < opts.length && (
                      <button type="button" className="tiny-link" onClick={() => resetAxis(axis)}>all</button>
                    )}
                  </div>
                  <div className="chip-wrap">
                    {opts.map((val) => {
                      const on = selected.includes(val);
                      return (
                        <button
                          key={val}
                          type="button"
                          className={`chip ${on ? 'on' : ''}`}
                          onClick={() => toggleFilterOption(axis, val)}
                          onDoubleClick={() => soloFilterOption(axis, val)}
                          title="Click to toggle · Double-click to lock only this option"
                        >
                          {axisOptionLabel(axis, val, manifest)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modular Plot Canvas */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Interactive Plot Workbench</h3>
            <p className="card-sub">
              Click any point to pin it to the Apples-to-Apples comparison tray. Black bars show median & IQR.
            </p>
          </div>
          <div className="seg-group">
            <button type="button" className={`seg-btn ${plotMode === 'flexible' ? 'active' : ''}`} onClick={() => setPlotMode('flexible')}>
              Flexible Plot
            </button>
            <button type="button" className={`seg-btn ${plotMode === 'ablation' ? 'active' : ''}`} onClick={() => setPlotMode('ablation')}>
              Paired Ablation
            </button>
            <button type="button" className={`seg-btn ${plotMode === 'honesty' ? 'active' : ''}`} onClick={() => setPlotMode('honesty')}>
              CV vs External
            </button>
            <button type="button" className={`seg-btn ${plotMode === 'capacity' ? 'active' : ''}`} onClick={() => setPlotMode('capacity')}>
              Capacity Curve
            </button>
          </div>
        </div>

        {/* Mode-specific controls */}
        {plotMode === 'flexible' && (
          <div className="controls-row">
            <div className="control-group">
              <span className="control-label">X-Axis:</span>
              <select value={xAxis} onChange={(e) => setXAxis(e.target.value as XAxisChoice)}>
                <optgroup label="Experimental Axes (Distribution)">
                  <option value="branch">Stage-1 Encoder</option>
                  <option value="aligned">MRI Feature Summary</option>
                  <option value="use_ftv">Tumour Volumes (FTV)</option>
                  <option value="fusion">Multimodal Fusion</option>
                  <option value="mtl">Multi-Task Objective</option>
                  <option value="scale">Stage-2 Parameter Scale</option>
                </optgroup>
                <optgroup label="Continuous Axes (Scatter)">
                  <option value="log_params">Trainable Weights (log₁₀ · Parsimony)</option>
                  <option value="cv_metric">Other Cohort ({cohort === 'nact' ? 'I-SPY 1 CV' : 'NACT-Pilot'})</option>
                  <option value="train_C">Training C-index</option>
                </optgroup>
              </select>
            </div>
            <div className="control-group">
              <span className="control-label">Color / Split by:</span>
              <select value={colorBy} onChange={(e) => setColorBy(e.target.value as ColorChoice)}>
                <option value="none">Single series</option>
                <option value="use_ftv">Tumour Volumes (FTV)</option>
                <option value="branch">Stage-1 Encoder</option>
                <option value="aligned">MRI Features</option>
                <option value="fusion">Fusion</option>
                <option value="mtl">MTL Objective</option>
                <option value="scale">Param Scale</option>
              </select>
            </div>
            <label className="control-group" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={showBaselines} onChange={(e) => setShowBaselines(e.target.checked)} />
              <span className="control-label">Overlay Single-Stage & PCA-Linear Baselines</span>
            </label>
            {xAxis === 'log_params' && (
              <label className="control-group" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={showPareto} onChange={(e) => setShowPareto(e.target.checked)} />
                <span className="control-label">Show Parsimony Frontier</span>
              </label>
            )}
          </div>
        )}

        {plotMode === 'ablation' && (
          <div className="controls-row">
            <div className="control-group">
              <span className="control-label">Test Axis ("Does complexity pay off?"):</span>
              <select value={ablateAxis} onChange={(e) => setAblateAxis(e.target.value as AxisKey)}>
                <option value="branch">Stage-1 Encoder</option>
                <option value="use_ftv">Tumour Volumes (FTV)</option>
                <option value="aligned">MRI Feature Summary</option>
                <option value="fusion">Multimodal Fusion</option>
                <option value="mtl">Multi-Task Objective</option>
              </select>
            </div>
            <div className="control-group">
              <span className="control-label">Baseline Reference:</span>
              <select value={ablateRef} onChange={(e) => setAblateRef(e.target.value)}>
                {axisOrder(ablateAxis).map((v) => (
                  <option key={v} value={v}>
                    {axisOptionLabel(ablateAxis, v, manifest, false)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {plotMode === 'flexible' && (
          <EChart
            option={flexibleOption}
            height={420}
            dark={dark}
            onPointClick={handleChartClick}
            exportName={`midl-${encoder}-${xAxis}-${cohort}-${metric}`}
          />
        )}
        {plotMode === 'ablation' && (
          <EChart
            option={ablationOption}
            height={Math.max(260, pairedStats.length * 46 + 90)}
            dark={dark}
            exportName={`midl-${encoder}-paired-${ablateAxis}-${cohort}-${metric}`}
          />
        )}
        {plotMode === 'honesty' && (
          <EChart
            option={honestyOption}
            height={430}
            dark={dark}
            onPointClick={handleChartClick}
            exportName={`midl-${encoder}-cv-vs-nact-${metric}`}
          />
        )}
        {plotMode === 'capacity' &&
          (scaleTrace ? (
            <EChart
              option={capacityOption}
              height={380}
              dark={dark}
              exportName={`midl-${encoder}-capacity-${cohort}-${metric}`}
            />
          ) : (
            <div className="loading-box">Loading {encSpec.name} 2,520-row capacity trace…</div>
          ))}
      </div>

      {/* Interactive Table */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">{encSpec.name} · Filtered Configurations ({tableData.length})</h3>
            <p className="card-sub">Click column headers to sort. Pin models to compare exact inputs, parameters, and 1–5y AUC curves across any encoder.</p>
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search branch, fusion, objective, cell ID…"
            style={{ width: 270 }}
          />
        </div>
        <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table className="data-table">
            <thead style={{ position: 'sticky', top: 0, zIndex: 2 }}>
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((h) => (
                    <th
                      key={h.id}
                      className={h.column.getCanSort() ? 'sortable' : ''}
                      onClick={h.column.getToggleSortingHandler()}
                    >
                      {flexRender(h.column.columnDef.header, h.getContext())}
                      {h.column.getIsSorted() === 'asc' ? ' ▲' : h.column.getIsSorted() === 'desc' ? ' ▼' : ''}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.slice(0, 120).map((row) => (
                <tr
                  key={row.id}
                  className={pinned.includes(makeCellPin(encoder, row.original.cell)) ? 'pinned-row' : ''}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tableData.length > 120 && (
          <p className="card-sub" style={{ marginTop: '0.45rem' }}>
            Showing top 120 sorted rows of {tableData.length} matching configurations. Refine filters or search to narrow down.
          </p>
        )}
      </div>
    </div>
  );
}
