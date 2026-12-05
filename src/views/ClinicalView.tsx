import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type {
  Cohort,
  EmbeddingBranchFull,
  EmbeddingSummary,
  EncoderId,
  EncoderSpotlight,
  FeatureImportanceRow,
  KmDcaData,
  Manifest,
} from '../types';
import {
  loadEmbeddingBranch,
  loadEmbeddingSummary,
  loadFeatureImportance,
  loadKmDca,
} from '../data/loader';
import { fmtP, fmtParams, getPalette, hexToRgba } from '../theme';
import { EChart } from '../components/EChart';
import { FlowDiagram } from '../components/ArchitectureSvg';

interface ClinicalViewProps {
  manifest: Manifest;
  encoder: EncoderId;
  cohort: Cohort;
  showRawIds: boolean;
  dark: boolean;
}

type ColorRole = 'orange' | 'green' | 'teal' | 'muted' | 'orangeDark' | 'blue';

interface KmModelDisplay {
  key: string;
  name: string;
  rawCell: string;
  spec: string;
  colorRole: ColorRole;
}

const KM_ROLE_META: Record<string, { title: string; colorRole: ColorRole; order: number }> = {
  top_sep: { title: 'Lead (Balanced Surv+pCR)', colorRole: 'orange', order: 0 },
  top_cv: { title: 'CV-Selected #1 (Leak-Free)', colorRole: 'teal', order: 1 },
  top_mtl: { title: 'Peak External', colorRole: 'green', order: 2 },
  best_no_ftv: { title: 'Without Tumour Volume', colorRole: 'muted', order: 3 },
  ref_pca_lin: { title: 'PCA-8 + Linear Control', colorRole: 'orangeDark', order: 4 },
  ref_e2e: { title: 'Single-Stage Neural Baseline', colorRole: 'blue', order: 5 },
};

const EMB_BRANCH_ORDER = ['S1-H-MR', 'S1-L-RNC', 'S1-P-MR', 'S1-PCA'];

function formatCellOption(
  cellId: string,
  manifest: Manifest,
  spotlight: EncoderSpotlight
): string {
  const parts = cellId.split('__');
  let base = cellId;
  if (parts.length === 4) {
    const [branch, feature, fusion, mtl] = parts;
    const useFtv = feature.endsWith('_ftv');
    const aligned = useFtv ? feature.slice(0, -4) : feature;
    const b = manifest.axes.branch[branch]?.short ?? branch;
    const al = manifest.axes.aligned[aligned]?.short ?? aligned;
    const fu = manifest.axes.fusion[fusion]?.short ?? fusion;
    const mt = manifest.axes.mtl[mtl]?.short ?? mtl;
    base = `${b} · ${al}${useFtv ? '+FTV' : ''} · ${fu} · ${mt}`;
  }
  const tags: string[] = [];
  if (cellId === spotlight.top_cv.cell) tags.push('CV#1');
  if (cellId === spotlight.peak.cell) tags.push('Peak');
  else if (cellId === spotlight.lead.cell) tags.push('Lead');
  if (cellId === spotlight.no_ftv.cell) tags.push('No-FTV');
  return tags.length > 0 ? `${base} [${tags.join(' / ')}]` : base;
}

export function ClinicalView({ manifest, encoder, cohort, showRawIds, dark }: ClinicalViewProps) {
  const pal = getPalette(dark);
  const encSpec = manifest.encoders.specs[encoder];

  const [kmDca, setKmDca] = useState<KmDcaData | null>(null);
  const [fiData, setFiData] = useState<FeatureImportanceRow[] | null>(null);
  const [embSummary, setEmbSummary] = useState<EmbeddingSummary | null>(null);
  const [embBranch, setEmbBranch] = useState<string>('S1-H-MR');
  const [embFull, setEmbFull] = useState<EmbeddingBranchFull | null>(null);

  // Interactive selectors
  const [kmModelKey, setKmModelKey] = useState<string>('top_sep');
  const [dcaModels, setDcaModels] = useState<string[]>(['top_sep', 'top_cv', 'top_mtl', 'ref_e2e', 'ref_pca_lin']);
  const [fiModelA, setFiModelA] = useState<string>('');
  const [fiModelB, setFiModelB] = useState<string>('');
  const [fiMetric, setFiMetric] = useState<'uno' | 'auc3' | 'c'>('uno');
  const [fiScope, setFiScope] = useState<'features' | 'blocks'>('features');
  const [embProj, setEmbProj] = useState<'tsne' | 'pca'>('tsne');
  const [embColor, setEmbColor] = useState<'subtype' | 'event' | 'pcr' | 'd_ftv'>('subtype');

  useEffect(() => {
    let active = true;
    setKmDca(null);
    setFiData(null);
    setEmbSummary(null);
    setEmbFull(null);

    loadKmDca(encoder).then((d) => {
      if (active) setKmDca(d);
    });
    loadFeatureImportance(encoder).then((d) => {
      if (active) setFiData(d);
    });
    loadEmbeddingSummary(encoder).then((d) => {
      if (active) setEmbSummary(d);
    });
    return () => {
      active = false;
    };
  }, [encoder]);

  useEffect(() => {
    let active = true;
    setEmbFull(null);
    loadEmbeddingBranch(encoder, embBranch).then((d) => {
      if (active) setEmbFull(d);
    });
    return () => {
      active = false;
    };
  }, [encoder, embBranch]);

  // Dynamic KM model display specs derived from kmDca keys & labels
  const kmModels: KmModelDisplay[] = useMemo(() => {
    if (!kmDca) return [];
    const fallbackColors: ColorRole[] = ['orange', 'teal', 'green', 'muted', 'orangeDark', 'blue'];
    return Object.entries(kmDca)
      .map(([key, model], idx) => {
        const meta = KM_ROLE_META[key];
        return {
          key,
          name: meta ? meta.title : model.label,
          rawCell: model.cell_id ?? key,
          spec: model.label,
          colorRole: meta ? meta.colorRole : fallbackColors[idx % fallbackColors.length],
          order: meta ? meta.order : 100 + idx,
        };
      })
      .sort((a, b) => a.order - b.order)
      .map((item): KmModelDisplay => ({
        key: item.key,
        name: item.name,
        rawCell: item.rawCell,
        spec: item.spec,
        colorRole: item.colorRole,
      }));
  }, [kmDca]);

  useEffect(() => {
    if (kmModels.length > 0 && !kmModels.some((m) => m.key === kmModelKey)) {
      setKmModelKey(kmModels[0].key);
    }
  }, [kmModels, kmModelKey]);

  // Dynamic FI dropdown options derived from unique `cell` values in fiData
  const fiOptions: { id: string; label: string }[] = useMemo(() => {
    if (!fiData) return [];
    const uniqueCells = Array.from(new Set(fiData.map((r) => r.cell)));
    return uniqueCells.map((id) => ({
      id,
      label: formatCellOption(id, manifest, encSpec.spotlight),
    }));
  }, [fiData, manifest, encSpec.spotlight]);

  const fiLabelMap = useMemo(
    () => new Map(fiOptions.map((o) => [o.id, o.label])),
    [fiOptions]
  );

  useEffect(() => {
    if (fiOptions.length === 0) return;
    if (!fiOptions.some((o) => o.id === fiModelA)) {
      setFiModelA(fiOptions[0].id);
    }
    if (!fiOptions.some((o) => o.id === fiModelB)) {
      setFiModelB((fiOptions[1] ?? fiOptions[0]).id);
    }
  }, [fiOptions, fiModelA, fiModelB]);

  const embBranches: string[] = useMemo(() => {
    if (!embSummary) return EMB_BRANCH_ORDER;
    const keys = Object.keys(embSummary.branches);
    const ordered = EMB_BRANCH_ORDER.filter((b) => keys.includes(b));
    const extras = keys.filter((b) => !EMB_BRANCH_ORDER.includes(b));
    return [...ordered, ...extras];
  }, [embSummary]);

  useEffect(() => {
    if (embBranches.length > 0 && !embBranches.includes(embBranch)) {
      setEmbBranch(embBranches[0]);
    }
  }, [embBranches, embBranch]);

  const kmCohKey = cohort === 'nact' ? 'nact' : 'ispy1_cv';
  const embCohKey = cohort === 'nact' ? 'nact' : 'ispy1_oof';
  const cohTitle = cohort === 'nact' ? 'External NACT-Pilot (n = 64, 24 events)' : 'Internal I-SPY 1 CV (n = 200)';

  const roleColor = (role: ColorRole) => pal[role];

  // ------------------------- KM Chart -------------------------
  const kmOption: EChartsCoreOption | null = useMemo(() => {
    if (!kmDca || !kmDca[kmModelKey]) return null;
    const c = kmDca[kmModelKey].cohorts[kmCohKey];
    const buildCurve = (years: number[], vals: number[]) => years.map((y, i) => [y, vals[i]]);

    const lowName = `Low risk (n=${c.km_low.n}, ${c.km_low.events} ev)`;
    const highName = `High risk (n=${c.km_high.n}, ${c.km_high.events} ev)`;

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (items: { seriesName: string; value: [number, number] }[]) => {
          const valid = items.filter((it) => !it.seriesName.includes('CI'));
          if (!valid.length) return '';
          return [
            `<b>${valid[0].value[0].toFixed(2)} years</b>`,
            ...valid.map((it) => `${it.seriesName}: <b>${(it.value[1] * 100).toFixed(1)}%</b>`),
          ].join('<br/>');
        },
      },
      legend: { top: 0, left: 0, right: 56, data: [lowName, highName], textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 54, right: 20, top: 54, bottom: 48 },
      xAxis: {
        type: 'value',
        name: 'Years since first scan',
        nameLocation: 'middle',
        nameGap: 30,
        min: 0,
        max: 5.2,
        axisLabel: { color: pal.ink2 },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      yAxis: {
        type: 'value',
        name: 'Recurrence-free survival',
        min: 0,
        max: 1.03,
        axisLabel: { color: pal.ink2, formatter: (v: number) => `${Math.round(v * 100)}%` },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series: [
        {
          name: lowName,
          type: 'line',
          step: 'end',
          symbol: 'none',
          lineStyle: { color: pal.blue, width: 2.5 },
          itemStyle: { color: pal.blue },
          data: buildCurve(c.km_low.years, c.km_low.surv),
        },
        {
          name: 'Low CI lo',
          type: 'line',
          step: 'end',
          symbol: 'none',
          silent: true,
          lineStyle: { color: hexToRgba(pal.blue, 0.35), width: 1, type: 'dotted' },
          data: buildCurve(c.km_low.years, c.km_low.ci_lo),
        },
        {
          name: 'Low CI hi',
          type: 'line',
          step: 'end',
          symbol: 'none',
          silent: true,
          lineStyle: { color: hexToRgba(pal.blue, 0.35), width: 1, type: 'dotted' },
          data: buildCurve(c.km_low.years, c.km_low.ci_hi),
        },
        {
          name: highName,
          type: 'line',
          step: 'end',
          symbol: 'none',
          lineStyle: { color: pal.red, width: 2.5 },
          itemStyle: { color: pal.red },
          data: buildCurve(c.km_high.years, c.km_high.surv),
        },
        {
          name: 'High CI lo',
          type: 'line',
          step: 'end',
          symbol: 'none',
          silent: true,
          lineStyle: { color: hexToRgba(pal.red, 0.35), width: 1, type: 'dotted' },
          data: buildCurve(c.km_high.years, c.km_high.ci_lo),
        },
        {
          name: 'High CI hi',
          type: 'line',
          step: 'end',
          symbol: 'none',
          silent: true,
          lineStyle: { color: hexToRgba(pal.red, 0.35), width: 1, type: 'dotted' },
          data: buildCurve(c.km_high.years, c.km_high.ci_hi),
        },
      ],
    };
  }, [kmDca, kmModelKey, kmCohKey, pal]);

  // ------------------------- DCA Chart -------------------------
  const dcaOption: EChartsCoreOption | null = useMemo(() => {
    if (!kmDca || kmModels.length === 0) return null;
    const refEntry = kmDca[kmModelKey] ?? kmDca[kmModels[0].key];
    if (!refEntry) return null;
    const refDca = refEntry.cohorts[kmCohKey].dca_3y;
    const thr = refDca.thresholds;
    const ymax = Math.max(0.32, refDca.event_rate_km + 0.05);

    const series: Record<string, unknown>[] = [
      {
        name: 'Treat none',
        type: 'line',
        symbol: 'none',
        lineStyle: { color: pal.axis, width: 1.4, type: 'dotted' },
        itemStyle: { color: pal.axis },
        data: thr.map((t) => [t, 0]),
      },
      {
        name: 'Treat all',
        type: 'line',
        symbol: 'none',
        lineStyle: { color: pal.muted, width: 1.7, type: 'dashed' },
        itemStyle: { color: pal.muted },
        data: thr.map((t, i) => [t, refDca.treat_all[i]]),
      },
    ];

    for (const m of kmModels) {
      if (!dcaModels.includes(m.key) || !kmDca[m.key]) continue;
      const d = kmDca[m.key].cohorts[kmCohKey].dca_3y;
      const col = roleColor(m.colorRole);
      series.push({
        name: m.name,
        type: 'line',
        symbol: 'none',
        lineStyle: {
          color: col,
          width: m.key === kmModelKey ? 2.8 : 1.9,
          type: m.key === 'best_no_ftv' ? 'dotted' : 'solid',
        },
        itemStyle: { color: col },
        data: d.thresholds.map((t, i) => [t, d.net_benefit[i]]),
      });
    }

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 11.5 } },
      legend: { top: 0, left: 0, right: 58, textStyle: { color: pal.ink2, fontSize: 10.5 } },
      grid: { left: 54, right: 20, top: 72, bottom: 48 },
      xAxis: {
        type: 'value',
        name: '3-year recurrence risk threshold (pₜ)',
        nameLocation: 'middle',
        nameGap: 30,
        min: 0.05,
        max: 0.55,
        axisLabel: { color: pal.ink2, formatter: (v: number) => `${Math.round(v * 100)}%` },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      yAxis: {
        type: 'value',
        name: 'Clinical net benefit',
        min: -0.04,
        max: Number(ymax.toFixed(2)),
        axisLabel: { color: pal.ink2 },
        axisLine: { lineStyle: { color: pal.axis } },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series,
    };
  }, [kmDca, kmModels, dcaModels, kmCohKey, kmModelKey, pal]);

  // ------------------------- Feature Importance Chart -------------------------
  const fiOption: EChartsCoreOption | null = useMemo(() => {
    if (!fiData || !fiModelA || !fiModelB) return null;
    const isBlock = fiScope === 'blocks';
    const subA = fiData.filter((r) => r.cell === fiModelA && r.cohort === kmCohKey && (isBlock ? r.domain === 'Block' : r.domain !== 'Block'));
    const subB = fiData.filter((r) => r.cell === fiModelB && r.cohort === kmCohKey && (isBlock ? r.domain === 'Block' : r.domain !== 'Block'));

    const getVal = (r: FeatureImportanceRow) =>
      fiMetric === 'uno' ? r.drop_uno_mean : fiMetric === 'auc3' ? r.drop_auc3_mean : r.drop_c_mean;

    const mapA = new Map(subA.map((r) => [r.feature, r]));
    const mapB = new Map(subB.map((r) => [r.feature, r]));
    const allFeats = Array.from(new Set([...subA.map((r) => r.feature), ...subB.map((r) => r.feature)]));
    const sortScore = (feat: string) => {
      const aRow = mapA.get(feat);
      if (aRow) return getVal(aRow);
      const bRow = mapB.get(feat);
      return bRow ? getVal(bRow) : -1;
    };
    allFeats.sort((a, b) => sortScore(a) - sortScore(b));

    const mLabel = fiMetric === 'uno' ? "Δ Uno's C" : fiMetric === 'auc3' ? 'Δ 3-year AUC' : "Δ Harrell's C";
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
      },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 215, right: 32, top: 42, bottom: 44 },
      xAxis: {
        type: 'value',
        name: `Held-out drop when permuted (${mLabel})`,
        nameLocation: 'middle',
        nameGap: 28,
        axisLabel: { color: pal.ink2, formatter: (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}` },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      yAxis: {
        type: 'category',
        data: allFeats,
        axisLabel: { color: pal.ink, fontSize: 11 },
        axisLine: { lineStyle: { color: pal.axis } },
      },
      series: [
        {
          name: fiLabelMap.get(fiModelA) ?? fiModelA,
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: pal.orange, borderRadius: 2 },
          data: allFeats.map((f) => (mapA.has(f) ? Number(getVal(mapA.get(f)!).toFixed(4)) : null)),
          markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0, lineStyle: { color: pal.ink, width: 1.2 } }] },
        },
        {
          name: fiLabelMap.get(fiModelB) ?? fiModelB,
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: pal.blue, borderRadius: 2 },
          data: allFeats.map((f) => (mapB.has(f) ? Number(getVal(mapB.get(f)!).toFixed(4)) : null)),
        },
      ],
    };
  }, [fiData, fiModelA, fiModelB, fiLabelMap, fiMetric, fiScope, kmCohKey, pal]);

  // ------------------------- Embedding 2D Map + Alignment Bars -------------------------
  const embScatterOption: EChartsCoreOption | null = useMemo(() => {
    if (!embFull) return null;
    const cd = embFull.cohorts[embCohKey];
    const pts = cd.points;
    const xs = embProj === 'tsne' ? pts.tsne1 : pts.pc1;
    const ys = embProj === 'tsne' ? pts.tsne2 : pts.pc2;
    const xLbl = embProj === 'tsne' ? 'Cosine t-SNE 1' : `PC 1 (${(cd.pca_var_exp[0] * 100).toFixed(1)}%)`;
    const yLbl = embProj === 'tsne' ? 'Cosine t-SNE 2' : `PC 2 (${(cd.pca_var_exp[1] * 100).toFixed(1)}%)`;

    if (embColor === 'd_ftv') {
      const data = xs
        .map((x, i) => (pts.d_ftv[i] == null ? null : { value: [x, ys[i], pts.d_ftv[i]], id: pts.id[i], subtype: pts.subtype[i] }))
        .filter(Boolean);
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'item',
          backgroundColor: pal.surface,
          borderColor: pal.axis,
          textStyle: { color: pal.ink, fontSize: 12 },
          formatter: (p: { data: { value: [number, number, number]; subtype: string } }) =>
            `Subtype: ${p.data.subtype}<br/>Δlog FTV: <b>${p.data.value[2].toFixed(2)}</b>`,
        },
        visualMap: {
          min: -2.5,
          max: 0.5,
          dimension: 2,
          orient: 'horizontal',
          top: 0,
          left: 'center',
          text: ['Growth', 'Shrinkage'],
          textStyle: { color: pal.ink2, fontSize: 11 },
          inRange: { color: [pal.blue, '#e8e7e1', pal.red] },
        },
        grid: { left: 48, right: 20, top: 46, bottom: 44 },
        xAxis: { type: 'value', name: xLbl, nameLocation: 'middle', nameGap: 26, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        yAxis: { type: 'value', name: yLbl, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        series: [{ type: 'scatter', symbolSize: 9, data }],
      };
    }

    const groups: Record<string, { color: string; pts: { value: [number, number]; subtype: string; d_ftv: number | null }[] }> = {};
    const add = (g: string, color: string, i: number) => {
      if (!groups[g]) groups[g] = { color, pts: [] };
      groups[g].pts.push({ value: [xs[i], ys[i]], subtype: pts.subtype[i], d_ftv: pts.d_ftv[i] });
    };

    const subColors: Record<string, string> = {
      'HR+/HER2−': pal.blue,
      'HER2+': pal.orange,
      'Triple-Negative': pal.green,
      Unknown: pal.muted,
    };

    for (let i = 0; i < xs.length; i++) {
      if (embColor === 'subtype') {
        const st = pts.subtype[i];
        add(st, subColors[st] ?? pal.muted, i);
      } else if (embColor === 'event') {
        const ev = pts.event[i] === 1 ? 'Recurrence' : 'Event-free';
        add(ev, pts.event[i] === 1 ? pal.red : pal.blue, i);
      } else {
        const p = pts.pcr[i];
        const lbl = p == null ? 'Not labelled' : p === 1 ? 'pCR = Yes' : 'pCR = No';
        add(lbl, p === 1 ? pal.green : p === 0 ? pal.orange : pal.muted, i);
      }
    }

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (p: { seriesName: string; data: { subtype: string; d_ftv: number | null } }) =>
          `<b>${p.seriesName}</b><br/>Subtype: ${p.data.subtype}<br/>Δlog FTV: ${p.data.d_ftv == null ? '—' : p.data.d_ftv.toFixed(2)}`,
      },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 48, right: 20, top: 44, bottom: 44 },
      xAxis: { type: 'value', name: xLbl, nameLocation: 'middle', nameGap: 26, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: yLbl, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
      series: Object.entries(groups).map(([name, g]) => ({
        name: `${name} (n=${g.pts.length})`,
        type: 'scatter',
        symbolSize: name === 'Unknown' || name === 'Not labelled' ? 6 : 8.5,
        itemStyle: { color: g.color, opacity: name === 'Unknown' ? 0.45 : 0.88 },
        data: g.pts,
      })),
    };
  }, [embFull, embCohKey, embProj, embColor, pal]);

  const embBarOption: EChartsCoreOption | null = useMemo(() => {
    if (!embSummary) return null;
    const rev = [...embBranches].reverse();
    const labels = rev.map((b) => manifest.axes.branch[b]?.short ?? b);
    const ftvR = rev.map((b) => {
      const v = embSummary.branches[b]?.cohorts[embCohKey]?.continuous_corrs['Δlog FTV']?.speed_r;
      return v == null ? 0 : Number(Math.abs(v).toFixed(3));
    });
    const subAuc = rev.map((b) => {
      const tp = embSummary.branches[b]?.cohorts[embCohKey]?.trait_probes;
      if (!tp) return 0;
      const vals = ['ER+', 'PR+', 'HER2+', 'HR+/HER2−', 'Triple-Negative']
        .map((k) => tp[k]?.lin_auc)
        .filter((v): v is number => v != null && !Number.isNaN(v));
      return vals.length ? Number((vals.reduce((a, x) => a + x, 0) / vals.length).toFixed(3)) : 0;
    });

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 140, right: 32, top: 44, bottom: 44 },
      xAxis: {
        type: 'value',
        name: 'Alignment score (0 to 1)',
        nameLocation: 'middle',
        nameGap: 28,
        min: 0,
        max: 0.85,
        axisLabel: { color: pal.ink2 },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      yAxis: { type: 'category', data: labels, axisLabel: { color: pal.ink, fontSize: 11.5 } },
      series: [
        {
          name: '|r(MRI speed, Δlog FTV)|',
          type: 'bar',
          itemStyle: { color: pal.orange, borderRadius: 2 },
          data: ftvR,
          label: { show: true, position: 'right', formatter: '|r|={c}', color: pal.orangeDark, fontSize: 10.5 },
        },
        {
          name: 'Mean receptor probe AUC (chance=0.50)',
          type: 'bar',
          itemStyle: { color: pal.muted, borderRadius: 2 },
          data: subAuc,
          label: { show: true, position: 'right', formatter: 'AUC={c}', color: pal.ink2, fontSize: 10.5 },
          markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0.5, lineStyle: { color: pal.axis, type: 'dotted', width: 1.5 } }] },
        },
      ],
    };
  }, [embSummary, embBranches, embCohKey, manifest, pal]);

  const activeKmMeta = kmModels.find((m) => m.key === kmModelKey) ?? kmModels[0];
  const activeKmStats = activeKmMeta ? kmDca?.[activeKmMeta.key]?.cohorts[kmCohKey] : undefined;
  const activeEmbStats = embSummary?.branches[embBranch]?.cohorts[embCohKey];
  const leadSp = encSpec.spotlight.lead;
  const cvSp = encSpec.spotlight.top_cv;

  return (
    <div>
      {/* Section 1: KM + DCA */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">
              1. Risk Stratification (Kaplan–Meier) &amp; 3-Year Decision Curve Analysis · {encSpec.name}
            </h3>
            <p className="card-sub">
              Showing <strong>{cohTitle}</strong> on frozen <strong>{encSpec.short}</strong> features. Switch models below to compare leak-free CV-selected #1, Lead, Peak External, PCA-Linear, and Single-Stage Neural directly.
            </p>
          </div>
          {kmModels.length > 0 && (
            <div className="control-group">
              <span className="control-label">KM Model:</span>
              <select value={kmModelKey} onChange={(e) => setKmModelKey(e.target.value)}>
                {kmModels.map((m) => (
                  <option key={m.key} value={m.key}>{m.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {activeKmMeta && (
          <div className="verdict-box" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0.5rem' }}>
            <div>
              <strong>{activeKmMeta.name}</strong> — {activeKmMeta.spec}
              {showRawIds && <span className="mono" style={{ marginLeft: 8, color: 'var(--muted)' }}>({activeKmMeta.rawCell})</span>}
            </div>
            {activeKmStats && (
              <div className="tabular" style={{ fontWeight: 600 }}>
                HR = {activeKmStats.hr_high_vs_low.hr.toFixed(2)} ({activeKmStats.hr_high_vs_low.ci_lo.toFixed(2)}–{activeKmStats.hr_high_vs_low.ci_hi.toFixed(2)}) · Log-rank {fmtP(activeKmStats.logrank.p)}
              </div>
            )}
          </div>
        )}

        {kmModels.length > 0 && (
          <div className="controls-row">
            <span className="control-label">Overlay on Decision Curve:</span>
            <div className="chip-wrap">
              {kmModels.map((m) => {
                const on = dcaModels.includes(m.key);
                return (
                  <button
                    key={m.key}
                    type="button"
                    className={`chip ${on ? 'on' : ''}`}
                    onClick={() =>
                      setDcaModels(on ? dcaModels.filter((k) => k !== m.key) : [...dcaModels, m.key])
                    }
                  >
                    {m.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {kmOption && dcaOption ? (
          <div className="grid-2">
            <EChart option={kmOption} height={370} dark={dark} exportName={`midl-${encoder}-km-${kmModelKey}-${kmCohKey}`} />
            <EChart option={dcaOption} height={370} dark={dark} exportName={`midl-${encoder}-dca-${kmCohKey}`} />
          </div>
        ) : (
          <div className="loading-box">Loading {encSpec.name} Kaplan–Meier &amp; Decision Curve curves…</div>
        )}

        {activeKmStats && (
          <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Risk Stratum (Median Split)</th>
                  <th>N (Events)</th>
                  {[0, 1, 2, 3, 4, 5].map((y) => <th key={y}>At risk ({y}y)</th>)}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ color: 'var(--blue)', fontWeight: 600 }}>Low risk</td>
                  <td>{activeKmStats.km_low.n} ({activeKmStats.km_low.events})</td>
                  {[0, 1, 2, 3, 4, 5].map((y) => <td key={y}>{activeKmStats.km_low.at_risk[String(y)]}</td>)}
                </tr>
                <tr>
                  <td style={{ color: 'var(--red)', fontWeight: 600 }}>High risk</td>
                  <td>{activeKmStats.km_high.n} ({activeKmStats.km_high.events})</td>
                  {[0, 1, 2, 3, 4, 5].map((y) => <td key={y}>{activeKmStats.km_high.at_risk[String(y)]}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 2: Permutation Feature Importance */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">
              2. Held-Out Permutation Feature Importance · {encSpec.name} (25 folds × 20 permutations)
            </h3>
            <p className="card-sub">
              Compare what drives predictions across any two precomputed {encSpec.name} models—separating MRI tumour volumes, clinical pathology, and learned contrastive MRI features.
            </p>
          </div>
          {fiOptions.length > 0 && (
            <div className="controls-row" style={{ marginBottom: 0 }}>
              <select value={fiModelA} onChange={(e) => setFiModelA(e.target.value)}>
                {fiOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <span style={{ color: 'var(--muted)', fontSize: '0.78rem' }}>vs</span>
              <select value={fiModelB} onChange={(e) => setFiModelB(e.target.value)}>
                {fiOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <div className="seg-group">
                <button type="button" className={`seg-btn ${fiScope === 'features' ? 'active' : ''}`} onClick={() => setFiScope('features')}>Features</button>
                <button type="button" className={`seg-btn ${fiScope === 'blocks' ? 'active' : ''}`} onClick={() => setFiScope('blocks')}>Blocks</button>
              </div>
              <div className="seg-group">
                <button type="button" className={`seg-btn ${fiMetric === 'uno' ? 'active' : ''}`} onClick={() => setFiMetric('uno')}>ΔUno</button>
                <button type="button" className={`seg-btn ${fiMetric === 'auc3' ? 'active' : ''}`} onClick={() => setFiMetric('auc3')}>Δ3y AUC</button>
                <button type="button" className={`seg-btn ${fiMetric === 'c' ? 'active' : ''}`} onClick={() => setFiMetric('c')}>ΔHarrell C</button>
              </div>
            </div>
          )}
        </div>
        {fiOption ? (
          <EChart option={fiOption} height={fiScope === 'blocks' ? 230 : 380} dark={dark} exportName={`midl-${encoder}-fi-${kmCohKey}-${fiMetric}`} />
        ) : (
          <div className="loading-box">Loading {encSpec.name} feature importance…</div>
        )}
      </div>

      {/* Section 3: Unsupervised Stage-1 Embedding Biology */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">
              3. Unsupervised Stage-1 Embedding Biology · {encSpec.name} (Loaded Per Branch on Demand)
            </h3>
            <p className="card-sub">
              Between-patient contrast does not cluster clinical receptor subtypes (probe AUC ≈ 0.50), while within-patient temporal contrast discovers anatomical tumour shrinkage across all 5 frozen backbones.
            </p>
          </div>
          <div className="controls-row" style={{ marginBottom: 0 }}>
            <div className="control-group">
              <span className="control-label">Branch:</span>
              <select value={embBranch} onChange={(e) => setEmbBranch(e.target.value)}>
                {embBranches.map((b) => (
                  <option key={b} value={b}>{manifest.axes.branch[b]?.name ?? b}</option>
                ))}
              </select>
            </div>
            <div className="seg-group">
              <button type="button" className={`seg-btn ${embProj === 'tsne' ? 'active' : ''}`} onClick={() => setEmbProj('tsne')}>Cosine t-SNE</button>
              <button type="button" className={`seg-btn ${embProj === 'pca' ? 'active' : ''}`} onClick={() => setEmbProj('pca')}>PCA</button>
            </div>
            <div className="control-group">
              <span className="control-label">Color:</span>
              <select value={embColor} onChange={(e) => setEmbColor(e.target.value as typeof embColor)}>
                <option value="subtype">Receptor Subtype</option>
                <option value="d_ftv">Tumour Shrinkage (Δlog FTV)</option>
                <option value="event">Recurrence Event</option>
                <option value="pcr">pCR (I-SPY 1 only)</option>
              </select>
            </div>
          </div>
        </div>

        {activeEmbStats && (
          <div className="verdict-box" style={{ display: 'flex', flexWrap: 'wrap', gap: '1.2rem' }}>
            <span><strong>Subtype cosine Δ:</strong> {activeEmbStats.subtype_clustering.delta_cos >= 0 ? '+' : ''}{activeEmbStats.subtype_clustering.delta_cos.toFixed(3)} ({fmtP(activeEmbStats.subtype_clustering.p_perm)})</span>
            <span><strong>Silhouette:</strong> {activeEmbStats.subtype_clustering.silhouette.toFixed(3)}</span>
            <span><strong>Speed vs Δlog FTV:</strong> r = {activeEmbStats.continuous_corrs['Δlog FTV'].speed_r.toFixed(2)} ({fmtP(activeEmbStats.continuous_corrs['Δlog FTV'].speed_p)})</span>
          </div>
        )}

        <div className="grid-2">
          {embScatterOption ? (
            <EChart option={embScatterOption} height={360} dark={dark} exportName={`midl-${encoder}-emb-${embBranch}-${embProj}-${embCohKey}`} />
          ) : (
            <div className="loading-box">Fetching {encSpec.name} {embBranch} embedding coordinates (20 KB)…</div>
          )}
          {embBarOption ? (
            <EChart option={embBarOption} height={360} dark={dark} exportName={`midl-${encoder}-emb-align-${embCohKey}`} />
          ) : (
            <div className="loading-box">Loading {encSpec.name} embedding summary…</div>
          )}
        </div>
      </div>

      {/* Section 4: Expandable Architecture Diagrams */}
      <details className="spec-drawer">
        <summary>Expand exact pipeline architecture diagrams ({encSpec.name} Two-Stage vs PCA-Linear vs Single-Stage Neural)</summary>
        <div style={{ marginTop: '0.6rem' }}>
          <FlowDiagram
            title={`${encSpec.name} Lead — ${formatCellOption(leadSp.cell, manifest, encSpec.spotlight)} (${fmtParams(leadSp.n_params)} weights)`}
            accent={pal.orange}
            dark={dark}
            boxes={[
              { head: 'Frozen MRI Scans', sub: `2–4 scans × 768D\n${encSpec.name} crops`, tint: 'neutral' },
              { head: 'Stage 1 (Frozen)', sub: 'Temporal contrastive\n(unlabeled ordering)', tint: 'orange' },
              { head: 'MRI + Clinical', sub: 'Speed, ρ₁, FTV₀, FTV_last\n+ ER, PR, HER2, age', tint: 'neutral' },
              { head: 'Stage-2 MLP', sub: `${fmtParams(leadSp.n_params)} weights\nRidge Cox + dropout`, tint: 'blue' },
              { head: 'Dual Heads', sub: 'Recurrence risk\n+ auxiliary pCR AUC', tint: 'green' },
            ]}
          />
          <FlowDiagram
            title={`${encSpec.name} CV-Selected #1 (Leak-Free) — ${formatCellOption(cvSp.cell, manifest, encSpec.spotlight)} (${fmtParams(cvSp.n_params)} weights)`}
            accent={pal.teal}
            dark={dark}
            boxes={[
              { head: 'Frozen MRI Scans', sub: `2–4 scans × 768D\n${encSpec.name} crops`, tint: 'neutral' },
              { head: 'Stage 1 (Frozen)', sub: 'Selected strictly by\nI-SPY 1 outer CV', tint: 'orange' },
              { head: 'MRI + Clinical', sub: 'Compact MRI + FTV\n+ ER, PR, HER2, age', tint: 'neutral' },
              { head: 'Stage-2 Fusion', sub: `${fmtParams(cvSp.n_params)} weights\nCV Uno ${cvSp.cv_Uno.toFixed(3)}`, tint: 'blue' },
              { head: 'External Eval', sub: `NACT Uno ${cvSp.nact_Uno.toFixed(3)}\n(leak-free selection)`, tint: 'green' },
            ]}
          />
          <FlowDiagram
            title="PCA-8 + Linear Survival Control — Untrained PCA-8 · Exact Newton Ridge Cox (11 weights)"
            accent={pal.orangeDark}
            dark={dark}
            boxes={[
              { head: 'Frozen MRI Scans', sub: '2–4 scans × 768D\nReference crops', tint: 'neutral' },
              { head: 'Untrained PCA-8', sub: 'Top 8 principal axes\n(0 trained weights)', tint: 'neutral' },
              { head: '11D Vector', sub: 'MRI speed, ρ₁ (2D)\n+ Clin & FTV (9D)', tint: 'neutral' },
              { head: 'Linear Ridge Cox', sub: 'Exact Newton solver\n11 weights total', tint: 'blue' },
              { head: 'Survival Only', sub: 'Recurrence risk\n(no pCR head)', tint: 'neutral' },
            ]}
          />
          <FlowDiagram
            title="Single-Stage Neural Baseline — End-to-End Gated Fusion (3,262 weights, no Stage-1 pretraining)"
            accent={pal.blue}
            dark={dark}
            boxes={[
              { head: 'Two MRI Visits', sub: 'First scan z₀ (768D)\n+ Change z_last − z₀', tint: 'neutral' },
              { head: 'Visit Gate', sub: 'Trained end-to-end\nwith survival loss', tint: 'blue' },
              { head: 'Modality Gate', sub: 'Gated fusion with\nClin + FTV (9D)', tint: 'blue' },
              { head: 'Shared Trunk', sub: '3,262 weights total\nAdamW early stop', tint: 'blue' },
              { head: 'Survival Only', sub: 'Recurrence risk\n(no pCR head)', tint: 'neutral' },
            ]}
          />
        </div>
      </details>
    </div>
  );
}
