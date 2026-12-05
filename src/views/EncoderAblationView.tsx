import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import { ArrowUpRight, Layers, Pin } from 'lucide-react';
import type {
  Cohort,
  EncoderId,
  EncodersBundle,
  EncoderSummary,
  Manifest,
  TwoStageCell,
} from '../types';
import {
  loadAllEncoderCells,
  loadEncodersSummary,
  makeCellPin,
  statsOf,
} from '../data/loader';
import { fmtP, fmtParams, getPalette, hexToRgba } from '../theme';
import { EChart } from '../components/EChart';

interface EncoderAblationViewProps {
  manifest: Manifest;
  cohort: Cohort;
  activeEncoder: EncoderId;
  onSelectEncoder: (encoder: EncoderId, openWorkbench?: boolean) => void;
  pinned: string[];
  togglePin: (id: string) => void;
  showRawIds: boolean;
  dark: boolean;
}

type StatMode = 'median' | 'peak';
type AucMode = 'cv_selected' | 'peak' | 'noftv';
type StripFilter = 'ftv' | 'noftv' | 'trained_vs_pca';

function hashUnit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000 - 0.5;
}

export function EncoderAblationView({
  manifest,
  cohort,
  activeEncoder,
  onSelectEncoder,
  pinned,
  togglePin,
  showRawIds,
  dark,
}: EncoderAblationViewProps) {
  const pal = getPalette(dark);
  const [bundle, setBundle] = useState<EncodersBundle | null>(null);
  const [statMode, setStatMode] = useState<StatMode>('median');
  const [aucMode, setAucMode] = useState<AucMode>('cv_selected');

  // Optional lazy-loaded 2,520-cell cross-encoder strip view
  const [showAllCells, setShowAllCells] = useState(false);
  const [allCells, setAllCells] = useState<Record<EncoderId, TwoStageCell[]> | null>(null);
  const [loadingAllCells, setLoadingAllCells] = useState(false);
  const [stripFilter, setStripFilter] = useState<StripFilter>('ftv');

  useEffect(() => {
    let active = true;
    loadEncodersSummary().then((data) => {
      if (active) setBundle(data);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!showAllCells || allCells || !bundle) return;
    let active = true;
    setLoadingAllCells(true);
    loadAllEncoderCells(bundle.order)
      .then((res) => {
        if (active) setAllCells(res);
      })
      .finally(() => {
        if (active) setLoadingAllCells(false);
      });
    return () => {
      active = false;
    };
  }, [showAllCells, allCells, bundle]);

  const orderedEncoders: EncoderSummary[] = useMemo(() => {
    if (!bundle) return [];
    const byId = new Map(bundle.encoders.map((e) => [e.id, e]));
    return bundle.order
      .map((id) => byId.get(id))
      .filter((e): e is EncoderSummary => e != null);
  }, [bundle]);

  const cohLabel = cohort === 'nact' ? 'External NACT-Pilot (n = 64)' : 'Internal I-SPY 1 CV (n = 200)';
  const cohShort = cohort === 'nact' ? 'NACT' : 'CV';

  // KPI highlights across the 5 encoders
  const kpi = useMemo(() => {
    if (orderedEncoders.length === 0) return null;
    const byFtvMed = [...orderedEncoders].sort(
      (a, b) => b.cohorts[cohort].ftv_all.Uno.median - a.cohorts[cohort].ftv_all.Uno.median
    );
    const byCvSel = [...orderedEncoders].sort(
      (a, b) => b.cohorts[cohort].cv_selected_Uno - a.cohorts[cohort].cv_selected_Uno
    );
    const byShrink = [...orderedEncoders].sort(
      (a, b) => b.cohorts[cohort].stage1_shrinkage_r_trained - a.cohorts[cohort].stage1_shrinkage_r_trained
    );
    const medVals = orderedEncoders.map((e) => e.cohorts[cohort].ftv_all.Uno.median);
    const spread = Math.max(...medVals) - Math.min(...medVals);
    return {
      topFtvMed: byFtvMed[0],
      topCvSel: byCvSel[0],
      topShrink: byShrink[0],
      spread,
    };
  }, [orderedEncoders, cohort]);

  // ------------------------- Panel A: +FTV vs No-FTV Trained vs No-FTV PCA-8 -------------------------
  const distOption: EChartsCoreOption | null = useMemo(() => {
    if (orderedEncoders.length === 0) return null;
    const names = orderedEncoders.map((e) => e.name);
    const pick = (st: { median: number; max: number }) => (statMode === 'median' ? st.median : st.max);

    const ftvData = orderedEncoders.map((e) => Number(pick(e.cohorts[cohort].ftv_all.Uno).toFixed(4)));
    const noFtvTrainedData = orderedEncoders.map((e) =>
      Number(pick(e.cohorts[cohort].noftv_trained.Uno).toFixed(4))
    );
    const noFtvPcaData = orderedEncoders.map((e) =>
      Number(pick(e.cohorts[cohort].noftv_pca.Uno).toFixed(4))
    );

    const allVals = [...ftvData, ...noFtvTrainedData, ...noFtvPcaData];
    const ymin = Math.max(0.45, Math.floor((Math.min(...allVals) - 0.03) * 20) / 20);
    const ymax = Math.min(0.8, Math.ceil((Math.max(...allVals) + 0.025) * 20) / 20);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (items: { dataIndex?: number }[]) => {
          const idx = items[0]?.dataIndex ?? 0;
          const enc = orderedEncoders[idx];
          if (!enc) return '';
          const c = enc.cohorts[cohort];
          if (statMode === 'median') {
            return [
              `<b>${enc.name}</b> (${enc.short})`,
              `+FTV (252): <b>${c.ftv_all.Uno.median.toFixed(3)}</b> [IQR ${c.ftv_all.Uno.q25.toFixed(3)}–${c.ftv_all.Uno.q75.toFixed(3)}]`,
              `No-FTV Trained S1 (216): <b>${c.noftv_trained.Uno.median.toFixed(3)}</b> [IQR ${c.noftv_trained.Uno.q25.toFixed(3)}–${c.noftv_trained.Uno.q75.toFixed(3)}]`,
              `No-FTV PCA-8 Control (36): <b>${c.noftv_pca.Uno.median.toFixed(3)}</b> [IQR ${c.noftv_pca.Uno.q25.toFixed(3)}–${c.noftv_pca.Uno.q75.toFixed(3)}]`,
            ].join('<br/>');
          }
          return [
            `<b>${enc.name}</b> (${enc.short})`,
            `+FTV Peak: <b>${c.ftv_all.Uno.max.toFixed(3)}</b> (${c.peak_cell})`,
            `No-FTV Trained Peak: <b>${c.noftv_trained.Uno.max.toFixed(3)}</b> (${c.noftv_peak_cell})`,
            `No-FTV PCA-8 Peak: <b>${c.noftv_pca.Uno.max.toFixed(3)}</b>`,
          ].join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 54, right: 18, top: 44, bottom: 44 },
      xAxis: {
        type: 'category',
        data: names,
        axisLabel: { color: pal.ink, fontSize: 11.5 },
        axisLine: { lineStyle: { color: pal.axis } },
      },
      yAxis: {
        type: 'value',
        name: `${cohShort} Uno's C (${statMode === 'median' ? 'Median' : 'Peak'})`,
        min: ymin,
        max: ymax,
        axisLabel: { color: pal.ink2, formatter: (v: number) => v.toFixed(2) },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series: [
        {
          name: '+FTV (all 252)',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: pal.orange, borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'top', formatter: ({ value }: { value: number }) => value.toFixed(3), fontSize: 10, color: pal.ink2 },
          data: ftvData,
        },
        {
          name: 'No-FTV Trained S1 (216)',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: pal.blue, borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'top', formatter: ({ value }: { value: number }) => value.toFixed(3), fontSize: 10, color: pal.ink2 },
          data: noFtvTrainedData,
        },
        {
          name: 'No-FTV PCA-8 (36)',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: pal.muted, borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'top', formatter: ({ value }: { value: number }) => value.toFixed(3), fontSize: 10, color: pal.ink2 },
          data: noFtvPcaData,
        },
      ],
    };
  }, [orderedEncoders, cohort, statMode, pal, cohShort]);

  // ------------------------- Panel B: 1–5y Time-Dependent AUC -------------------------
  const aucOption: EChartsCoreOption | null = useMemo(() => {
    if (orderedEncoders.length === 0) return null;

    const series = orderedEncoders.map((enc) => {
      const c = enc.cohorts[cohort];
      const curve =
        aucMode === 'cv_selected'
          ? c.cv_selected_auc_curve
          : aucMode === 'peak'
          ? c.peak_auc_curve
          : c.noftv_auc_curve;
      const iauc =
        aucMode === 'cv_selected'
          ? c.cv_selected_iAUC
          : aucMode === 'peak'
          ? c.peak_iAUC
          : c.noftv_peak_iAUC;
      return {
        name: `${enc.name} (${iauc.toFixed(3)})`,
        type: 'line',
        symbolSize: 7,
        lineStyle: {
          color: enc.color,
          width: enc.id === activeEncoder ? 3 : 2.2,
          type: enc.dash === 'dashed' ? 'dashed' : 'solid',
        },
        itemStyle: { color: enc.color },
        data: curve.map((v) => Number(v.toFixed(4))),
      };
    });

    const allCurveVals = series.flatMap((s) => s.data);
    const ymin = Math.max(0.5, Math.floor((Math.min(...allCurveVals) - 0.03) * 20) / 20);
    const ymax = Math.min(0.85, Math.ceil((Math.max(...allCurveVals) + 0.03) * 20) / 20);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
      },
      legend: { top: 0, left: 0, right: 62, textStyle: { color: pal.ink2, fontSize: 10.5 } },
      grid: { left: 54, right: 20, top: 64, bottom: 44 },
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
        name: `${cohShort} Time-Dependent AUC`,
        min: ymin,
        max: ymax,
        axisLabel: { color: pal.ink2, formatter: (v: number) => v.toFixed(2) },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series,
    };
  }, [orderedEncoders, cohort, aucMode, activeEncoder, pal, cohShort]);

  // ------------------------- Panel C: Modality-Block Permutation Importance -------------------------
  const fiBlockOption: EChartsCoreOption | null = useMemo(() => {
    if (orderedEncoders.length === 0) return null;
    const rev = [...orderedEncoders].reverse();
    const names = rev.map((e) => e.name);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (items: { dataIndex?: number }[]) => {
          const enc = rev[items[0]?.dataIndex ?? 0];
          if (!enc) return '';
          const c = enc.cohorts[cohort];
          return [
            `<b>${enc.name}</b>`,
            `<span style="font-family:monospace;font-size:11px;color:${pal.muted}">${c.fi_cell}</span>`,
            `Contrastive MRI: <b>${c.fi_blocks.contrastive_mri >= 0 ? '+' : ''}${c.fi_blocks.contrastive_mri.toFixed(4)}</b>`,
            `Tumour Volumes (FTV): <b>${c.fi_blocks.ftv >= 0 ? '+' : ''}${c.fi_blocks.ftv.toFixed(4)}</b>`,
            `Clinical: <b>${c.fi_blocks.clinical >= 0 ? '+' : ''}${c.fi_blocks.clinical.toFixed(4)}</b>`,
          ].join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 108, right: 24, top: 42, bottom: 44 },
      xAxis: {
        type: 'value',
        name: `Held-out Δ ${cohShort} Uno's C when block permuted`,
        nameLocation: 'middle',
        nameGap: 28,
        axisLabel: { color: pal.ink2, formatter: (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}` },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      yAxis: {
        type: 'category',
        data: names,
        axisLabel: { color: pal.ink, fontSize: 11.5 },
        axisLine: { lineStyle: { color: pal.axis } },
      },
      series: [
        {
          name: 'Contrastive MRI',
          type: 'bar',
          barMaxWidth: 13,
          itemStyle: { color: pal.orange, borderRadius: [0, 3, 3, 0] },
          data: rev.map((e) => Number(e.cohorts[cohort].fi_blocks.contrastive_mri.toFixed(4))),
          markLine: {
            silent: true,
            symbol: 'none',
            data: [{ xAxis: 0, lineStyle: { color: pal.ink, width: 1.2 } }],
          },
        },
        {
          name: 'Tumour Volumes (FTV)',
          type: 'bar',
          barMaxWidth: 13,
          itemStyle: { color: pal.blue, borderRadius: [0, 3, 3, 0] },
          data: rev.map((e) => Number(e.cohorts[cohort].fi_blocks.ftv.toFixed(4))),
        },
        {
          name: 'Clinical',
          type: 'bar',
          barMaxWidth: 13,
          itemStyle: { color: pal.green, borderRadius: [0, 3, 3, 0] },
          data: rev.map((e) => Number(e.cohorts[cohort].fi_blocks.clinical.toFixed(4))),
        },
      ],
    };
  }, [orderedEncoders, cohort, pal, cohShort]);

  // ------------------------- Panel D: Unsupervised Stage-1 Shrinkage Discovery -------------------------
  const shrinkageOption: EChartsCoreOption | null = useMemo(() => {
    if (orderedEncoders.length === 0) return null;
    const names = orderedEncoders.map((e) => e.name);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (items: { dataIndex?: number }[]) => {
          const enc = orderedEncoders[items[0]?.dataIndex ?? 0];
          if (!enc) return '';
          const c = enc.cohorts[cohort];
          return [
            `<b>${enc.name}</b> (${enc.short})`,
            `Stage-1 Contrastive |Spearman r|: <b>${c.stage1_shrinkage_r_trained.toFixed(3)}</b>`,
            `Untrained PCA-8 |Spearman r|: <b>${c.stage1_shrinkage_r_pca.toFixed(3)}</b>`,
            `Subtype cosine Δ (should be ≈0): ${c.stage1_subtype_delta_cos >= 0 ? '+' : ''}${c.stage1_subtype_delta_cos.toFixed(4)}`,
          ].join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 54, right: 18, top: 44, bottom: 44 },
      xAxis: {
        type: 'category',
        data: names,
        axisLabel: { color: pal.ink, fontSize: 11.5 },
        axisLine: { lineStyle: { color: pal.axis } },
      },
      yAxis: {
        type: 'value',
        name: `|Spearman r| vs Δlog FTV (${cohShort})`,
        min: 0,
        max: 0.78,
        axisLabel: { color: pal.ink2, formatter: (v: number) => v.toFixed(2) },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series: [
        {
          name: 'Stage-1 Contrastive (S1-H-MR)',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: pal.orange, borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'top', formatter: ({ value }: { value: number }) => value.toFixed(2), fontSize: 10.5, color: pal.ink2 },
          data: orderedEncoders.map((e) => Number(e.cohorts[cohort].stage1_shrinkage_r_trained.toFixed(4))),
        },
        {
          name: 'Untrained PCA-8 Control',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: pal.muted, borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'top', formatter: ({ value }: { value: number }) => value.toFixed(2), fontSize: 10.5, color: pal.ink2 },
          data: orderedEncoders.map((e) => Number(e.cohorts[cohort].stage1_shrinkage_r_pca.toFixed(4))),
        },
      ],
    };
  }, [orderedEncoders, cohort, pal, cohShort]);

  // ------------------------- Optional 2,520-Cell Cross-Encoder Strip Chart -------------------------
  const allCellsOption: EChartsCoreOption | null = useMemo(() => {
    if (!showAllCells || !allCells || orderedEncoders.length === 0) return null;

    const names = orderedEncoders.map((e) => e.name);
    const series: Record<string, unknown>[] = [];
    const summaryData: [number, number, number, number][] = [];

    if (stripFilter === 'trained_vs_pca') {
      const trainedPts: Record<string, unknown>[] = [];
      const pcaPts: Record<string, unknown>[] = [];

      orderedEncoders.forEach((enc, ei) => {
        const list = allCells[enc.id] ?? [];
        const trainedVals: number[] = [];
        const pcaVals: number[] = [];

        for (const c of list) {
          const y = cohort === 'nact' ? c.nact_Uno : c.cv_Uno;
          if (!Number.isFinite(y)) continue;
          const pinId = makeCellPin(enc.id, c.cell);
          const isPinned = pinned.includes(pinId);
          const isTrained = c.branch !== 'S1-PCA';
          const offset = isTrained ? -0.17 : 0.17;
          const color = isTrained ? pal.orange : pal.muted;
          const pt = {
            value: [ei + offset + hashUnit(`${enc.id}:${c.cell}`) * 0.18, y],
            pinId,
            encName: enc.name,
            cell: c,
            symbolSize: isPinned ? 10.5 : 5.5,
            itemStyle: isPinned
              ? { color, borderColor: pal.ink, borderWidth: 2 }
              : { color: hexToRgba(color, 0.58) },
          };
          if (isTrained) {
            trainedPts.push(pt);
            trainedVals.push(y);
          } else {
            pcaPts.push(pt);
            pcaVals.push(y);
          }
        }

        if (trainedVals.length) {
          const st = statsOf(trainedVals);
          summaryData.push([ei - 0.17, st.q25, st.median, st.q75]);
        }
        if (pcaVals.length) {
          const st = statsOf(pcaVals);
          summaryData.push([ei + 0.17, st.q25, st.median, st.q75]);
        }
      });

      series.push(
        {
          name: 'Trained Stage-1 (6 branches, 432/enc)',
          type: 'scatter',
          data: trainedPts,
          itemStyle: { color: pal.orange },
          z: 3,
        },
        {
          name: 'Untrained PCA-8 Control (72/enc)',
          type: 'scatter',
          data: pcaPts,
          itemStyle: { color: pal.muted },
          z: 3,
        }
      );
    } else {
      const wantFtv = stripFilter === 'ftv';
      orderedEncoders.forEach((enc, ei) => {
        const list = (allCells[enc.id] ?? []).filter((c) => c.use_ftv === wantFtv);
        const vals: number[] = [];
        const pts = list
          .map((c) => {
            const y = cohort === 'nact' ? c.nact_Uno : c.cv_Uno;
            if (!Number.isFinite(y)) return null;
            vals.push(y);
            const pinId = makeCellPin(enc.id, c.cell);
            const isPinned = pinned.includes(pinId);
            return {
              value: [ei + hashUnit(`${enc.id}:${c.cell}`) * 0.34, y],
              pinId,
              encName: enc.name,
              cell: c,
              symbolSize: isPinned ? 11 : 6,
              itemStyle: isPinned
                ? { color: enc.color, borderColor: pal.ink, borderWidth: 2 }
                : { color: hexToRgba(enc.color, 0.56) },
            };
          })
          .filter(Boolean);

        series.push({
          name: enc.name,
          type: 'scatter',
          data: pts,
          itemStyle: { color: enc.color },
          z: 3,
        });

        if (vals.length) {
          const st = statsOf(vals);
          summaryData.push([ei, st.q25, st.median, st.q75]);
        }
      });
    }

    series.push({
      name: 'Median & IQR',
      type: 'custom',
      silent: true,
      z: 5,
      renderItem: (
        _params: unknown,
        api: { value: (i: number) => number; coord: (p: [number, number]) => [number, number] }
      ) => {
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
              style: { stroke: pal.ink, lineWidth: 2.3 },
            },
            {
              type: 'line',
              shape: { x1: med[0] - 10, y1: med[1], x2: med[0] + 10, y2: med[1] },
              style: { stroke: pal.ink, lineWidth: 3 },
            },
          ],
        };
      },
      data: summaryData,
    });

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (p: { data?: { encName?: string; cell?: TwoStageCell } }) => {
          const c = p.data?.cell;
          if (!c || !p.data?.encName) return '';
          const b = manifest.axes.branch[c.branch]?.short ?? c.branch;
          const al = manifest.axes.aligned[c.aligned]?.short ?? c.aligned;
          return [
            `<b>${p.data.encName}</b> · ${b} · ${al}${c.use_ftv ? '+FTV' : ''} · ${c.fusion} · ${c.mtl}`,
            showRawIds ? `<span style="font-family:monospace;font-size:11px;color:${pal.muted}">${c.cell}</span>` : '',
            `NACT Uno's C: <b>${c.nact_Uno.toFixed(3)}</b> · I-SPY 1 CV Uno's C: <b>${c.cv_Uno.toFixed(3)}</b>`,
            `Params: ${fmtParams(c.n_params)} (${c.scale}) · Click to pin`,
          ]
            .filter(Boolean)
            .join('<br/>');
        },
      },
      legend: {
        top: 0,
        data:
          stripFilter === 'trained_vs_pca'
            ? ['Trained Stage-1 (6 branches, 432/enc)', 'Untrained PCA-8 Control (72/enc)']
            : names,
        textStyle: { color: pal.ink2, fontSize: 11 },
      },
      grid: { left: 56, right: 20, top: 44, bottom: 44 },
      xAxis: {
        type: 'value',
        min: -0.5,
        max: names.length - 0.5,
        interval: 0.5,
        axisTick: { show: false },
        axisLabel: {
          color: pal.ink,
          fontSize: 11.5,
          formatter: (v: number) =>
            Math.abs(v - Math.round(v)) < 1e-6 && names[Math.round(v)] ? names[Math.round(v)] : '',
        },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        name: `${cohShort} Uno's C`,
        scale: true,
        axisLabel: { color: pal.ink2 },
        axisLine: { onZero: false, lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series,
    };
  }, [showAllCells, allCells, orderedEncoders, stripFilter, cohort, pinned, pal, manifest, showRawIds, cohShort]);

  if (!bundle || !kpi) {
    return <div className="loading-box">Loading 5-encoder ablation summary (22 KB)…</div>;
  }

  return (
    <div>
      {/* Top KPI summary */}
      <div className="grid-4" style={{ marginBottom: '0.9rem' }}>
        <div className="kpi-card">
          <div className="kpi-label">Total Backbone Grid</div>
          <div className="kpi-value">
            {manifest.total_encoder_cells.toLocaleString()}{' '}
            <span style={{ fontSize: '0.82rem', fontWeight: 400, color: 'var(--muted)' }}>
              (5 × {manifest.two_stage_cells})
            </span>
          </div>
          <div className="kpi-sub">4 medical ViT-B + 1 natural-image DINOv3</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">+FTV Median Spread ({cohShort})</div>
          <div className="kpi-value">±{(kpi.spread / 2).toFixed(3)}</div>
          <div className="kpi-sub">
            Leader: {kpi.topFtvMed.name} ({kpi.topFtvMed.cohorts[cohort].ftv_all.Uno.median.toFixed(3)})
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Best Leak-Free CV#1 ({cohShort})</div>
          <div className="kpi-value">{kpi.topCvSel.cohorts[cohort].cv_selected_Uno.toFixed(3)}</div>
          <div className="kpi-sub">
            {kpi.topCvSel.name} · HR {kpi.topCvSel.cohorts[cohort].cv_selected_hr.toFixed(2)} (
            {fmtP(kpi.topCvSel.cohorts[cohort].cv_selected_logrank_p)})
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Strongest Unsupervised Shrinkage</div>
          <div className="kpi-value">
            |r| = {kpi.topShrink.cohorts[cohort].stage1_shrinkage_r_trained.toFixed(2)}
          </div>
          <div className="kpi-sub">
            {kpi.topShrink.name} vs {kpi.topShrink.cohorts[cohort].stage1_shrinkage_r_pca.toFixed(2)} PCA-8
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="card">
        <div className="card-head" style={{ marginBottom: '0.55rem' }}>
          <div>
            <h3 className="card-title">5-Encoder Backbone Ablation · {cohLabel}</h3>
            <p className="card-sub">
              Instant summary from <code>encoders/summary.json</code> (22 KB). Toggle all 2,520 cells on demand to inspect &amp; pin individual configs across backbones.
            </p>
          </div>
          <button
            type="button"
            className={`icon-btn ${showAllCells ? 'active' : ''}`}
            onClick={() => setShowAllCells((v) => !v)}
          >
            <Layers size={14} />
            <span>
              {loadingAllCells
                ? 'Loading 2,520 cells…'
                : showAllCells
                ? 'Hide All 2,520 Cells'
                : 'Load All 2,520 Cells'}
            </span>
          </button>
        </div>

        <div className="controls-row" style={{ marginBottom: 0 }}>
          <div className="control-group">
            <span className="control-label">Summary Statistic:</span>
            <div className="seg-group">
              <button
                type="button"
                className={`seg-btn ${statMode === 'median' ? 'active' : ''}`}
                onClick={() => setStatMode('median')}
              >
                Median &amp; IQR
              </button>
              <button
                type="button"
                className={`seg-btn ${statMode === 'peak' ? 'active' : ''}`}
                onClick={() => setStatMode('peak')}
              >
                Peak
              </button>
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Time-AUC Selection:</span>
            <div className="seg-group">
              <button
                type="button"
                className={`seg-btn ${aucMode === 'cv_selected' ? 'active' : ''}`}
                onClick={() => setAucMode('cv_selected')}
              >
                Leak-Free CV-Selected
              </button>
              <button
                type="button"
                className={`seg-btn ${aucMode === 'peak' ? 'active' : ''}`}
                onClick={() => setAucMode('peak')}
              >
                {cohort === 'nact' ? 'Peak External' : 'Peak CV'}
              </button>
              <button
                type="button"
                className={`seg-btn ${aucMode === 'noftv' ? 'active' : ''}`}
                onClick={() => setAucMode('noftv')}
              >
                Best No-FTV
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Optional On-Demand 2,520-Cell Cross-Encoder Strip Plot */}
      {showAllCells && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Cross-Backbone Full Grid Distribution (2,520 Configurations)</h3>
              <p className="card-sub">
                Every dot is a Stage-2 configuration from one of the 5 frozen encoders. Click any dot to pin it directly to Paper Curation. Black bars show median &amp; IQR.
              </p>
            </div>
            <div className="seg-group">
              <button
                type="button"
                className={`seg-btn ${stripFilter === 'ftv' ? 'active' : ''}`}
                onClick={() => setStripFilter('ftv')}
              >
                With FTV (1,260)
              </button>
              <button
                type="button"
                className={`seg-btn ${stripFilter === 'noftv' ? 'active' : ''}`}
                onClick={() => setStripFilter('noftv')}
              >
                Without FTV (1,260)
              </button>
              <button
                type="button"
                className={`seg-btn ${stripFilter === 'trained_vs_pca' ? 'active' : ''}`}
                onClick={() => setStripFilter('trained_vs_pca')}
              >
                Trained Stage-1 vs PCA-8
              </button>
            </div>
          </div>
          {allCellsOption ? (
            <EChart
              option={allCellsOption}
              height={390}
              dark={dark}
              onPointClick={(p: unknown) => {
                const pinId = (p as { data?: { pinId?: string } })?.data?.pinId;
                if (pinId) togglePin(pinId);
              }}
              exportName={`midl-encoders-2520-${stripFilter}-${cohort}`}
            />
          ) : (
            <div className="loading-box">Loading all 5 encoder grids (2,520 configurations)…</div>
          )}
        </div>
      )}

      {/* 5-Encoder Comparison Table */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Backbone Comparison Table ({cohLabel})</h3>
            <p className="card-sub">
              Click <strong>Inspect</strong> to switch the global backbone and open Plot Workbench, or pin any backbone's Leak-Free CV#1 / Peak model directly.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Encoder</th>
                <th>Pretraining Domain &amp; Arch</th>
                <th>Leakage Audit</th>
                <th>+FTV Uno's C (Med [IQR] · Peak)</th>
                <th>No-FTV Trained Uno (Med · Peak)</th>
                <th>Leak-Free CV#1 Uno (HR, p)</th>
                <th>3y NB @25%</th>
                <th>Stage-1 |r| vs ΔFTV</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {orderedEncoders.map((enc) => {
                const c = enc.cohorts[cohort];
                const cvPin = makeCellPin(enc.id, c.cv_selected_cell);
                const peakPin = makeCellPin(enc.id, c.peak_cell);
                const isCvPinned = pinned.includes(cvPin);
                const isPeakPinned = pinned.includes(peakPin);
                const isActive = enc.id === activeEncoder;

                return (
                  <tr key={enc.id} className={isActive ? 'pinned-row' : ''}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <span
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: '50%',
                            background: enc.color,
                            display: 'inline-block',
                            flexShrink: 0,
                          }}
                        />
                        <strong>{enc.name}</strong>
                      </div>
                      <div style={{ display: 'flex', gap: '0.3rem', marginTop: 3, flexWrap: 'wrap' }}>
                        <span className={`tag ${enc.medical ? 'keep' : ''}`}>
                          {enc.medical ? 'Medical' : 'Natural'}
                        </span>
                        {isActive && <span className="tag ablate">Active</span>}
                      </div>
                    </td>
                    <td style={{ maxWidth: 230 }}>
                      <div>{enc.domain}</div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                        {enc.arch} · {enc.ref}
                      </div>
                    </td>
                    <td style={{ fontSize: '0.76rem', color: 'var(--ink2)', maxWidth: 185 }}>
                      {enc.audit}
                    </td>
                    <td className="tabular">
                      <div>
                        <strong>{c.ftv_all.Uno.median.toFixed(3)}</strong>{' '}
                        <span style={{ color: 'var(--muted)', fontSize: '0.74rem' }}>
                          [{c.ftv_all.Uno.q25.toFixed(3)}–{c.ftv_all.Uno.q75.toFixed(3)}]
                        </span>
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--ink2)' }}>
                        Peak: <strong>{c.peak_Uno.toFixed(3)}</strong>
                        {showRawIds && (
                          <div className="mono" style={{ color: 'var(--muted)', fontSize: '0.68rem' }}>
                            {c.peak_cell}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="tabular">
                      <div>
                        <strong>{c.noftv_trained.Uno.median.toFixed(3)}</strong>{' '}
                        <span style={{ color: 'var(--muted)', fontSize: '0.74rem' }}>med</span>
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--ink2)' }}>
                        Peak: <strong>{c.noftv_peak_Uno.toFixed(3)}</strong>
                      </div>
                    </td>
                    <td className="tabular">
                      <div>
                        <strong>{c.cv_selected_Uno.toFixed(3)}</strong>{' '}
                        <span style={{ color: 'var(--muted)', fontSize: '0.74rem' }}>
                          (iAUC {c.cv_selected_iAUC.toFixed(3)})
                        </span>
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--ink2)' }}>
                        HR {c.cv_selected_hr.toFixed(2)} · {fmtP(c.cv_selected_logrank_p)}
                      </div>
                      {showRawIds && (
                        <div className="mono" style={{ color: 'var(--muted)', fontSize: '0.68rem' }}>
                          {c.cv_selected_cell}
                        </div>
                      )}
                    </td>
                    <td className="tabular">
                      <strong>{c.best_nb25.toFixed(3)}</strong>
                    </td>
                    <td className="tabular">
                      <strong>{c.stage1_shrinkage_r_trained.toFixed(2)}</strong>
                      <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                        PCA: {c.stage1_shrinkage_r_pca.toFixed(2)}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.28rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="chip"
                          onClick={() => onSelectEncoder(enc.id, true)}
                          title={`Switch backbone to ${enc.name} and open Plot Workbench`}
                        >
                          <ArrowUpRight size={11} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                          Inspect
                        </button>
                        <button
                          type="button"
                          className={`chip ${isCvPinned ? 'on' : ''}`}
                          onClick={() => togglePin(cvPin)}
                          title={`Pin ${enc.name} Leak-Free CV-Selected #1 (${c.cv_selected_cell})`}
                        >
                          <Pin size={10} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                          CV#1
                        </button>
                        <button
                          type="button"
                          className={`chip ${isPeakPinned ? 'on' : ''}`}
                          onClick={() => togglePin(peakPin)}
                          title={`Pin ${enc.name} Peak (${c.peak_cell})`}
                        >
                          <Pin size={10} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                          Peak
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4 Interactive ECharts Panels (2x2) */}
      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">
                A. +FTV vs No-FTV Trained vs No-FTV PCA-8 ({statMode === 'median' ? 'Median' : 'Peak'})
              </h3>
              <p className="card-sub">
                Across all 5 backbones on {cohShort}: FTV lifts performance uniformly, and Stage-1 contrastive training beats untrained PCA-8 without FTV.
              </p>
            </div>
          </div>
          {distOption && (
            <EChart
              option={distOption}
              height={320}
              dark={dark}
              exportName={`midl-enc-dist-${statMode}-${cohort}`}
            />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">
                B. 1–5 Year Time-Dependent AUC (
                {aucMode === 'cv_selected'
                  ? 'Leak-Free CV#1'
                  : aucMode === 'peak'
                  ? cohort === 'nact'
                    ? 'Peak External'
                    : 'Peak CV'
                  : 'Best No-FTV'}
                )
              </h3>
              <p className="card-sub">
                Solid lines: medical ViT-B backbones. Dashed line: natural-image DINOv3 baseline. Legend shows 1–5y iAUC.
              </p>
            </div>
          </div>
          {aucOption && (
            <EChart
              option={aucOption}
              height={320}
              dark={dark}
              exportName={`midl-enc-auc-${aucMode}-${cohort}`}
            />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">C. Held-Out Modality-Block Permutation Importance</h3>
              <p className="card-sub">
                Drop in {cohShort} Uno's C when permuting Contrastive MRI, Tumour Volumes (FTV), or Clinical features on each encoder's full-10D model.
              </p>
            </div>
          </div>
          {fiBlockOption && (
            <EChart
              option={fiBlockOption}
              height={320}
              dark={dark}
              exportName={`midl-enc-fi-blocks-${cohort}`}
            />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">D. Unsupervised Stage-1 Tumour-Shrinkage Discovery</h3>
              <p className="card-sub">
                Absolute Spearman |r| between unsupervised MRI progression speed and anatomical Δlog FTV (trained Stage-1 vs untrained PCA-8).
              </p>
            </div>
          </div>
          {shrinkageOption && (
            <EChart
              option={shrinkageOption}
              height={320}
              dark={dark}
              exportName={`midl-enc-shrinkage-${cohort}`}
            />
          )}
        </div>
      </div>
    </div>
  );
}
