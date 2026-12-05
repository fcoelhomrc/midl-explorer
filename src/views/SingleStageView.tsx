import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import { Pin } from 'lucide-react';
import type { Cohort, EncoderId, Manifest, MetricKey, StudyModel, TwoStageCell } from '../types';
import { loadStudyModels, makeCellPin, statsOf } from '../data/loader';
import { fmtParams, getPalette, hexToRgba, METRIC_INFO } from '../theme';
import { EChart } from '../components/EChart';

interface SingleStageViewProps {
  manifest: Manifest;
  encoder: EncoderId;
  cells: TwoStageCell[];
  cohort: Cohort;
  metric: MetricKey;
  pinned: string[];
  togglePin: (id: string) => void;
  showRawIds: boolean;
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

function getStudyMetric(m: StudyModel, cohort: Cohort, metric: MetricKey): number | null {
  if (metric === 'pcr_AUC') return m.cv_pcr_AUC;
  if (metric === 'overfit_gap') {
    if (m.train_C == null) return null;
    const held = cohort === 'nact' ? m.nact_C : m.cv_C;
    return held == null ? null : m.train_C - held;
  }
  if (metric === 'iAUC') return null;
  const key = `${cohort}_${metric}` as keyof StudyModel;
  const v = m[key];
  return typeof v === 'number' && !Number.isNaN(v) ? v : null;
}

function classifyBucket(m: StudyModel): string {
  const isProbe = m.family === 'probe' || m.family === 'cf';
  if (!isProbe) {
    if (m.branch_family === 'Gated fusion') return 'Single-Stage\nGated Neural';
    if (m.branch_family === 'Sequence') return 'Single-Stage\nSequence Neural';
    return 'End-to-End\nContrastive Neural';
  }
  if (m.model.includes('CTRL')) return 'PCA-8 Control +\nConvex S2';
  if (m.branch_family === 'Contrastive') return 'Contrastive +\nConvex S2 (#200/#211)';
  return 'Frozen Gated/Seq +\nConvex Probe';
}

export function SingleStageView({
  manifest,
  encoder,
  cells,
  cohort,
  metric,
  pinned,
  togglePin,
  showRawIds,
  dark,
}: SingleStageViewProps) {
  const pal = getPalette(dark);
  const encName = manifest.encoders.specs[encoder]?.name ?? encoder;
  const [models, setModels] = useState<StudyModel[] | null>(null);
  const [cap, setCap] = useState<'10k' | '1k'>('10k');
  const [readoutFilter, setReadoutFilter] = useState<'all' | 'neural' | 'probe'>('all');
  const [familyFilter, setFamilyFilter] = useState<string[]>(['Gated fusion', 'Sequence', 'Contrastive']);
  const [plotKind, setPlotKind] = useState<'family' | 'stage2_loss' | 'cv_vs_nact' | 'params'>('family');
  const [includeTwoStage, setIncludeTwoStage] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    loadStudyModels().then(setModels);
  }, []);

  const effMetric: MetricKey = metric === 'iAUC' ? 'Uno' : metric;
  const mInfo = METRIC_INFO[effMetric];
  const cohLabel = cohort === 'nact' ? 'External NACT-Pilot' : 'Internal I-SPY 1 CV';

  const filtered = useMemo(() => {
    if (!models) return [];
    const fSet = new Set(familyFilter);
    return models.filter((m) => {
      if (m.cap !== cap) return false;
      if (m.family === 'reference') return false;
      if (!fSet.has(m.branch_family)) return false;
      const isProbe = m.family === 'probe' || m.family === 'cf';
      if (readoutFilter === 'neural' && isProbe) return false;
      if (readoutFilter === 'probe' && !isProbe) return false;
      return true;
    });
  }, [models, cap, familyFilter, readoutFilter]);

  const twoStageFtv = useMemo(() => cells.filter((c) => c.use_ftv), [cells]);

  const chartOption: EChartsCoreOption = useMemo(() => {
    // Mode 2: Apples-to-apples Stage-2 Loss comparison (Trained Contrastive vs PCA-8 CF-CTRL)
    if (plotKind === 'stage2_loss') {
      const probeRows = (models ?? []).filter((m) => m.cap === '10k' && m.family === 'probe' && m.branch_family === 'Contrastive');
      const rows = LOSS_META.map((lm) => {
        const sub = probeRows.filter((m) => m.head === lm.code);
        const ctrlRow = sub.find((m) => m.model.includes('CF-CTRL'));
        const trained = sub.filter((m) => !m.model.includes('CF-CTRL'));
        const ctrlVal = ctrlRow ? getStudyMetric(ctrlRow, cohort, effMetric) : null;
        const tVals = trained.map((m) => getStudyMetric(m, cohort, effMetric)).filter((v): v is number => v != null);
        const st = statsOf(tVals);
        const bestVal = tVals.length ? (mInfo.higherIsBetter ? st.max : st.min) : null;
        return { ...lm, ctrlVal, medVal: tVals.length ? st.median : null, bestVal, n: tVals.length };
      }).filter((r) => r.ctrlVal != null && r.medVal != null);

      const rev = [...rows].reverse();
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
            const dMed = r.medVal != null && r.ctrlVal != null ? r.medVal - r.ctrlVal : 0;
            const dBest = r.bestVal != null && r.ctrlVal != null ? r.bestVal - r.ctrlVal : 0;
            return [
              `<b>${r.label} (${r.code})</b>`,
              `PCA-8 Control (CF-CTRL): <b>${mInfo.fmt(r.ctrlVal)}</b>`,
              `Trained Contrastive Median (${r.n} branches): <b>${mInfo.fmt(r.medVal)}</b> (${dMed >= 0 ? '+' : ''}${dMed.toFixed(3)})`,
              `Trained Contrastive Best: <b>${mInfo.fmt(r.bestVal)}</b> (${dBest >= 0 ? '+' : ''}${dBest.toFixed(3)})`,
            ].join('<br/>');
          },
        },
        legend: { top: 0, left: 0, right: 62, textStyle: { color: pal.ink2, fontSize: 11 } },
        grid: { left: 165, right: 44, top: 46, bottom: 48 },
        xAxis: {
          type: 'value',
          name: `${cohLabel} ${mInfo.short} (same Stage-2 loss, apples-to-apples)`,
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
          {
            name: 'PCA-8 Control (CF-CTRL)',
            type: 'bar',
            barMaxWidth: 12,
            itemStyle: { color: pal.muted, borderRadius: 2 },
            data: rev.map((r) => (r.ctrlVal == null ? null : Number(r.ctrlVal.toFixed(4)))),
          },
          {
            name: 'Trained Contrastive Median (16 branches)',
            type: 'bar',
            barMaxWidth: 12,
            itemStyle: { color: pal.teal, borderRadius: 2 },
            data: rev.map((r) => (r.medVal == null ? null : Number(r.medVal.toFixed(4)))),
          },
          {
            name: 'Trained Contrastive Best',
            type: 'bar',
            barMaxWidth: 12,
            itemStyle: { color: pal.orange, borderRadius: 2 },
            data: rev.map((r) => (r.bestVal == null ? null : Number(r.bestVal.toFixed(4)))),
          },
        ],
      };
    }

    const bucketDefs: { label: string; color: string }[] = [
      { label: 'Single-Stage\nGated Neural', color: pal.blue },
      { label: 'Single-Stage\nSequence Neural', color: pal.green },
      { label: 'End-to-End\nContrastive Neural', color: pal.orangeDark },
      { label: 'Frozen Gated/Seq +\nConvex Probe', color: pal.purple },
      { label: 'PCA-8 Control +\nConvex S2', color: pal.muted },
      { label: 'Contrastive +\nConvex S2 (#200/#211)', color: pal.teal },
    ];
    const twoStageLabel = `Two-Stage MLP\n(${encName} +FTV)`;
    if (includeTwoStage) {
      bucketDefs.push({ label: twoStageLabel, color: pal.orange });
    }

    if (plotKind === 'family') {
      const buckets = bucketDefs.map((b) => ({
        ...b,
        items: [] as { id: string; title: string; val: number; sub: string }[],
      }));
      const bucketIdx = new Map(buckets.map((b, i) => [b.label, i]));

      for (const m of filtered) {
        const v = getStudyMetric(m, cohort, effMetric);
        if (v == null) continue;
        const idx = bucketIdx.get(classifyBucket(m));
        if (idx == null) continue;
        buckets[idx].items.push({
          id: `study:${m.cap}:${m.model}`,
          title: m.label,
          val: v,
          sub: `Params: ${fmtParams(m.n_params)} · CV Uno: ${METRIC_INFO.Uno.fmt(m.cv_Uno)} · NACT Uno: ${METRIC_INFO.Uno.fmt(m.nact_Uno)}`,
        });
      }

      if (includeTwoStage) {
        const tsIdx = bucketIdx.get(twoStageLabel)!;
        for (const c of twoStageFtv) {
          const v =
            effMetric === 'pcr_AUC'
              ? c.cv_pcr_AUC
              : effMetric === 'overfit_gap'
              ? cohort === 'nact'
                ? c.overfit_gap_nact
                : c.overfit_gap_cv
              : (c[`${cohort}_${effMetric}` as keyof TwoStageCell] as number);
          if (v == null || Number.isNaN(v)) continue;
          buckets[tsIdx].items.push({
            id: makeCellPin(encoder, c.cell),
            title: `${encName} · ${c.branch} · ${c.aligned}+FTV · ${c.fusion} · ${c.mtl}`,
            val: v,
            sub: `Params: ${fmtParams(c.n_params)} · CV Uno: ${c.cv_Uno.toFixed(3)} · NACT Uno: ${c.nact_Uno.toFixed(3)}`,
          });
        }
      }

      const hashU = (s: string) => {
        let h = 5381;
        for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
        return ((h >>> 0) % 1000) / 1000 - 0.5;
      };

      const series: Record<string, unknown>[] = [];
      const summaryData: [number, number, number, number][] = [];

      buckets.forEach((b, bi) => {
        const pts = b.items.map((it) => {
          const isPinned = pinned.includes(it.id);
          return {
            value: [bi + hashU(it.id) * 0.34, it.val],
            itemId: it.id,
            title: it.title,
            sub: it.sub,
            symbolSize: isPinned ? 11 : 6,
            itemStyle: isPinned
              ? { color: b.color, borderColor: pal.ink, borderWidth: 2 }
              : { color: hexToRgba(b.color, 0.65) },
          };
        });
        series.push({
          name: b.label.replace('\n', ' '),
          type: 'scatter',
          itemStyle: { color: b.color },
          data: pts,
          z: 3,
        });
        if (b.items.length > 0) {
          const st = statsOf(b.items.map((x) => x.val));
          summaryData.push([bi, st.q25, st.median, st.q75]);
        }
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
              { type: 'line', shape: { x1: q25[0], y1: q25[1], x2: q75[0], y2: q75[1] }, style: { stroke: pal.ink, lineWidth: 2.3 } },
              { type: 'line', shape: { x1: med[0] - 11, y1: med[1], x2: med[0] + 11, y2: med[1] }, style: { stroke: pal.ink, lineWidth: 3 } },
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
          formatter: (p: { data?: { title?: string; sub?: string; value?: [number, number] } }) => {
            if (!p.data?.title || !p.data?.value) return '';
            return `<b>${p.data.title}</b><br/>${cohLabel} ${mInfo.short}: <b>${mInfo.fmt(p.data.value[1])}</b><br/>${p.data.sub}<br/>Click to pin`;
          },
        },
        grid: { left: 58, right: 24, top: 40, bottom: 72 },
        xAxis: {
          type: 'value',
          min: -0.5,
          max: buckets.length - 0.5,
          interval: 0.5,
          axisTick: { show: false },
          axisLabel: {
            color: pal.ink,
            fontSize: 10.5,
            formatter: (v: number) =>
              Math.abs(v - Math.round(v)) < 1e-6 && buckets[Math.round(v)] ? buckets[Math.round(v)].label : '',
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
    }

    // Scatter: CV vs External or log_params (with exact series-color parity!)
    const isParams = plotKind === 'params';
    const groups = new Map<string, { color: string; pts: Record<string, unknown>[] }>(
      bucketDefs.map((b) => [b.label.replace('\n', ' '), { color: b.color, pts: [] }])
    );

    for (const m of filtered) {
      const x = isParams ? (m.n_params ? Math.log10(Math.max(1, m.n_params)) : null) : getStudyMetric(m, 'cv', effMetric);
      const y = getStudyMetric(m, isParams ? cohort : 'nact', effMetric);
      if (x == null || y == null) continue;
      const gName = classifyBucket(m).replace('\n', ' ');
      const grp = groups.get(gName);
      if (!grp) continue;
      const id = `study:${m.cap}:${m.model}`;
      const isPinned = pinned.includes(id);
      grp.pts.push({
        value: [x, y],
        itemId: id,
        title: m.label,
        sub: `Params: ${fmtParams(m.n_params)} · CV Uno: ${METRIC_INFO.Uno.fmt(m.cv_Uno)} · NACT Uno: ${METRIC_INFO.Uno.fmt(m.nact_Uno)}`,
        symbolSize: isPinned ? 11 : 6.5,
        itemStyle: isPinned
          ? { color: grp.color, borderColor: pal.ink, borderWidth: 2 }
          : { color: hexToRgba(grp.color, 0.72) },
      });
    }

    if (includeTwoStage) {
      const grp = groups.get(twoStageLabel.replace('\n', ' '))!;
      for (const c of twoStageFtv) {
        const x = isParams
          ? Math.log10(Math.max(1, c.n_params))
          : effMetric === 'pcr_AUC'
          ? c.cv_pcr_AUC
          : effMetric === 'overfit_gap'
          ? c.overfit_gap_cv
          : (c[`cv_${effMetric}` as keyof TwoStageCell] as number);
        const y =
          effMetric === 'pcr_AUC'
            ? c.cv_pcr_AUC
            : effMetric === 'overfit_gap'
            ? cohort === 'nact'
              ? c.overfit_gap_nact
              : c.overfit_gap_cv
            : (c[`${isParams ? cohort : 'nact'}_${effMetric}` as keyof TwoStageCell] as number);
        if (x == null || y == null || Number.isNaN(x) || Number.isNaN(y)) continue;
        const pinId = makeCellPin(encoder, c.cell);
        const isPinned = pinned.includes(pinId);
        grp.pts.push({
          value: [x, y],
          itemId: pinId,
          title: `${encName} · ${c.branch} · ${c.aligned}+FTV · ${c.fusion} · ${c.mtl}`,
          sub: `Params: ${fmtParams(c.n_params)} · CV Uno: ${c.cv_Uno.toFixed(3)} · NACT Uno: ${c.nact_Uno.toFixed(3)}`,
          symbolSize: isPinned ? 11 : 6.5,
          itemStyle: isPinned
            ? { color: grp.color, borderColor: pal.ink, borderWidth: 2 }
            : { color: hexToRgba(grp.color, 0.65) },
        });
      }
    }

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: pal.surface,
        borderColor: pal.axis,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (p: { data?: { title?: string; sub?: string } }) =>
          p.data?.title ? `<b>${p.data.title}</b><br/>${p.data.sub}<br/>Click to pin` : '',
      },
      legend: { top: 0, left: 0, right: 62, textStyle: { color: pal.ink2, fontSize: 10.8 } },
      grid: { left: 58, right: 24, top: 62, bottom: 50 },
      xAxis: {
        type: 'value',
        name: isParams ? 'Trainable weights (log₁₀)' : `Internal I-SPY 1 CV (${mInfo.short})`,
        nameLocation: 'middle',
        nameGap: 30,
        scale: true,
        axisLabel: { color: pal.ink2, formatter: (v: number) => (isParams ? fmtParams(Math.round(10 ** v)) : v.toFixed(2)) },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      yAxis: {
        type: 'value',
        name: `${isParams ? cohLabel : 'External NACT-Pilot'} (${mInfo.short})`,
        scale: true,
        axisLabel: { color: pal.ink2 },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series: Array.from(groups.entries()).map(([name, g]) => ({
        name,
        type: 'scatter',
        itemStyle: { color: g.color },
        data: g.pts,
      })),
    };
  }, [models, filtered, twoStageFtv, includeTwoStage, plotKind, cohort, effMetric, mInfo, pal, pinned, cohLabel, encoder, encName]);

  const tableRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const arr = filtered.filter((m) => !q || m.label.toLowerCase().includes(q) || m.model.toLowerCase().includes(q) || m.readout.toLowerCase().includes(q));
    return [...arr].sort((a, b) => {
      const va = getStudyMetric(a, cohort, effMetric) ?? (mInfo.higherIsBetter ? -999 : 999);
      const vb = getStudyMetric(b, cohort, effMetric) ?? (mInfo.higherIsBetter ? -999 : 999);
      return mInfo.higherIsBetter ? vb - va : va - vb;
    });
  }, [filtered, search, cohort, effMetric, mInfo.higherIsBetter]);

  if (!models) {
    return <div className="loading-box">Loading single-stage & earlier study benchmarks (123 KB)…</div>;
  }

  return (
    <div>
      {metric === 'iAUC' && (
        <div className="verdict-box">
          <strong>Note on incomplete metrics:</strong> Time-dependent <code>iAUC (1–5y)</code> is computed on the two-stage grid, not on all earlier study runs—showing <strong>Uno's C-index</strong> here so single-stage and two-stage pipelines stay directly comparable.
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Single-Stage Neural vs. Contrastive Convex (#200/#211) vs. Two-Stage MLP</h3>
            <p className="card-sub">
              Contrastive + Convex Stage-2 (#200/#211) is separated cleanly from Frozen Gated/Sequence probes and PCA-8 Control. Switch to <strong>Stage-2 Loss Ablation</strong> for exact apples-to-apples Contrastive vs PCA-8 comparisons.
            </p>
          </div>
          <div className="seg-group">
            <button type="button" className={`seg-btn ${plotKind === 'family' ? 'active' : ''}`} onClick={() => setPlotKind('family')}>Paradigm Strips</button>
            <button type="button" className={`seg-btn ${plotKind === 'stage2_loss' ? 'active' : ''}`} onClick={() => setPlotKind('stage2_loss')}>Stage-2 Loss (CF vs PCA)</button>
            <button type="button" className={`seg-btn ${plotKind === 'cv_vs_nact' ? 'active' : ''}`} onClick={() => setPlotKind('cv_vs_nact')}>CV vs External</button>
            <button type="button" className={`seg-btn ${plotKind === 'params' ? 'active' : ''}`} onClick={() => setPlotKind('params')}>Params vs Score</button>
          </div>
        </div>

        {plotKind !== 'stage2_loss' && (
          <div className="controls-row">
            <div className="control-group">
              <span className="control-label">Weight Cap:</span>
              <div className="seg-group">
                <button type="button" className={`seg-btn ${cap === '10k' ? 'active' : ''}`} onClick={() => setCap('10k')}>≤ 10k pass</button>
                <button type="button" className={`seg-btn ${cap === '1k' ? 'active' : ''}`} onClick={() => setCap('1k')}>≤ 1k pass</button>
              </div>
            </div>
            <div className="control-group">
              <span className="control-label">Readout:</span>
              <div className="seg-group">
                <button type="button" className={`seg-btn ${readoutFilter === 'all' ? 'active' : ''}`} onClick={() => setReadoutFilter('all')}>All</button>
                <button type="button" className={`seg-btn ${readoutFilter === 'neural' ? 'active' : ''}`} onClick={() => setReadoutFilter('neural')}>Single-Stage Neural</button>
                <button type="button" className={`seg-btn ${readoutFilter === 'probe' ? 'active' : ''}`} onClick={() => setReadoutFilter('probe')}>Frozen + Convex S2</button>
              </div>
            </div>
            <div className="control-group">
              <span className="control-label">Branch Family:</span>
              <div className="chip-wrap">
                {['Gated fusion', 'Sequence', 'Contrastive'].map((f) => {
                  const on = familyFilter.includes(f);
                  return (
                    <button
                      key={f}
                      type="button"
                      className={`chip ${on ? 'on' : ''}`}
                      onClick={() => {
                        const next = on ? familyFilter.filter((x) => x !== f) : [...familyFilter, f];
                        if (next.length) setFamilyFilter(next);
                      }}
                    >
                      {f}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="control-group" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={includeTwoStage} onChange={(e) => setIncludeTwoStage(e.target.checked)} />
              <span className="control-label">Overlay Two-Stage MLP ({encName} +FTV)</span>
            </label>
          </div>
        )}

        <EChart
          option={chartOption}
          height={440}
          dark={dark}
          onPointClick={(p: unknown) => {
            const id = (p as { data?: { itemId?: string } })?.data?.itemId;
            if (id) togglePin(id);
          }}
          exportName={`midl-single-vs-two-stage-${plotKind}-${cap}-${cohort}-${effMetric}`}
        />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Earlier Study Models ({tableRows.length} · cap ≤ {cap})</h3>
            <p className="card-sub">Pin any single-stage or contrastive convex model to compare apples-to-apples in Paper Curation.</p>
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search CF-A-MR, MTLR, S-PMF, LSTM, Gated…"
            style={{ width: 270 }}
          />
        </div>
        <div className="table-wrap" style={{ maxHeight: 400, overflowY: 'auto' }}>
          <table className="data-table">
            <thead style={{ position: 'sticky', top: 0, zIndex: 2 }}>
              <tr>
                <th>Pin</th>
                <th>Model</th>
                <th>Branch Family</th>
                <th>Readout / Loss</th>
                <th>Params</th>
                <th>NACT Uno's C</th>
                <th>NACT Harrell's C</th>
                <th>NACT IBS</th>
                <th>CV Uno's C</th>
                <th>CV pCR</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.slice(0, 120).map((m) => {
                const pid = `study:${m.cap}:${m.model}`;
                const isPinned = pinned.includes(pid);
                return (
                  <tr key={pid} className={isPinned ? 'pinned-row' : ''}>
                    <td>
                      <button type="button" className={`chip ${isPinned ? 'on' : ''}`} onClick={() => togglePin(pid)}>
                        <Pin size={11} />
                      </button>
                    </td>
                    <td>
                      <strong>{m.label}</strong>
                      {showRawIds && <div className="mono" style={{ color: 'var(--muted)', fontSize: '0.7rem' }}>{m.model}</div>}
                    </td>
                    <td>{m.branch_family}</td>
                    <td>{m.readout}</td>
                    <td>{fmtParams(m.n_params)}</td>
                    <td><strong>{METRIC_INFO.Uno.fmt(m.nact_Uno)}</strong></td>
                    <td>{METRIC_INFO.C.fmt(m.nact_C)}</td>
                    <td>{METRIC_INFO.IBS.fmt(m.nact_IBS)}</td>
                    <td>{METRIC_INFO.Uno.fmt(m.cv_Uno)}</td>
                    <td>{METRIC_INFO.pcr_AUC.fmt(m.cv_pcr_AUC)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
