import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type {
  Cohort,
  EmbeddingBranchFull,
  EmbeddingSummary,
  EncoderId,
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
import { fmtP, getPalette, hexToRgba } from '../theme';
import { EChart } from '../components/EChart';

type SubView = 'km' | 'fi' | 'emb';

interface DeepDiveViewProps {
  manifest: Manifest;
  encoder: EncoderId;
  setEncoder: (e: EncoderId) => void;
  cohort: Cohort;
  dark: boolean;
}

const KM_ROLES: { key: string; title: string; colorKey: 'orange' | 'teal' | 'green' | 'orangeDark' | 'blue' | 'muted' }[] = [
  { key: 'top_sep', title: 'Lead (Surv + pCR)', colorKey: 'orange' },
  { key: 'top_cv', title: 'CV-Selected #1', colorKey: 'teal' },
  { key: 'top_mtl', title: 'Peak External', colorKey: 'green' },
  { key: 'ref_pca_lin', title: 'PCA-8 + Linear Cox', colorKey: 'orangeDark' },
  { key: 'ref_e2e', title: 'Single-Stage Baseline', colorKey: 'blue' },
  { key: 'best_no_ftv', title: 'Without Volume', colorKey: 'muted' },
];

const EMB_BRANCHES = ['S1-H-MR', 'S1-L-RNC', 'S1-P-MR', 'S1-PCA'];

function formatCellShort(cell: string, manifest: Manifest): string {
  const [b, feat, fu, mtl] = cell.split('__');
  if (!b || !feat || !fu || !mtl) return cell;
  const al = feat.replace(/_ftv$/, '');
  const vol = feat.endsWith('_ftv') ? '+Volume' : 'No Volume';
  const fuLabel = fu === 'concat' ? 'Concat' : fu === 'gated' ? 'Gated' : fu;
  const mtlLabel = manifest.axes.mtl[mtl]?.short ?? mtl;
  return `${manifest.axes.branch[b]?.short ?? b} · ${manifest.axes.aligned[al]?.short ?? al} · ${vol} · ${fuLabel} · ${mtlLabel}`;
}

function formatFeatureLabel(raw: string): string {
  if (raw === 'ALL MRI tumor volumes (FTV)') return 'ALL Volume features';
  if (raw === 'Final tumor volume (log FTV_last)') return 'Final volume (log V_last)';
  if (raw === 'First tumor volume (log FTV₀)') return 'First volume (log V₀)';
  return raw.replace(/FTV/g, 'Volume');
}

export function DeepDiveView({ manifest, encoder, setEncoder, cohort, dark }: DeepDiveViewProps) {
  const pal = getPalette(dark);
  const [sub, setSub] = useState<SubView>('km');

  const [kmDca, setKmDca] = useState<KmDcaData | null>(null);
  const [kmKey, setKmKey] = useState('top_sep');

  const [fiData, setFiData] = useState<FeatureImportanceRow[] | null>(null);
  const [fiModelA, setFiModelA] = useState('');
  const [fiModelB, setFiModelB] = useState('');
  const [fiScope, setFiScope] = useState<'blocks' | 'features'>('features');

  const [embSummary, setEmbSummary] = useState<EmbeddingSummary | null>(null);
  const [embBranch, setEmbBranch] = useState('S1-H-MR');
  const [embFull, setEmbFull] = useState<EmbeddingBranchFull | null>(null);
  const [embProj, setEmbProj] = useState<'tsne' | 'pca'>('tsne');
  const [embColor, setEmbColor] = useState<'subtype' | 'd_ftv' | 'event'>('subtype');

  const [loadingSub, setLoadingSub] = useState(false);
  const [loadingBranch, setLoadingBranch] = useState(false);

  // Stale-while-revalidate: never null out mounted chart data while switching backbones
  useEffect(() => {
    let alive = true;
    setLoadingSub(true);
    if (sub === 'km') {
      loadKmDca(encoder).then((d) => {
        if (!alive) return;
        setKmDca(d);
        setLoadingSub(false);
      });
    } else if (sub === 'fi') {
      loadFeatureImportance(encoder).then((rows) => {
        if (!alive) return;
        setFiData(rows);
        const unique = Array.from(new Set(rows.map((r) => r.cell)));
        setFiModelA((prev) => (prev && unique.includes(prev) ? prev : unique[0] ?? ''));
        setFiModelB((prev) => (prev && unique.includes(prev) ? prev : unique[1] ?? unique[0] ?? ''));
        setLoadingSub(false);
      });
    } else {
      loadEmbeddingSummary(encoder).then((s) => {
        if (!alive) return;
        setEmbSummary(s);
        setLoadingSub(false);
      });
    }
    return () => {
      alive = false;
    };
  }, [sub, encoder]);

  useEffect(() => {
    if (sub !== 'emb') return;
    let alive = true;
    setLoadingBranch(true);
    loadEmbeddingBranch(encoder, embBranch).then((b) => {
      if (!alive) return;
      setEmbFull(b);
      setLoadingBranch(false);
    });
    return () => {
      alive = false;
    };
  }, [sub, encoder, embBranch]);

  const kmCoh = cohort === 'nact' ? 'nact' : 'ispy1_cv';
  const embCoh = cohort === 'nact' ? 'nact' : 'ispy1_oof';

  const kmOption: EChartsCoreOption | null = useMemo(() => {
    if (!kmDca || !kmDca[kmKey]) return null;
    const c = kmDca[kmKey].cohorts[kmCoh];
    const xy = (ys: number[], vs: number[]) => ys.map((y, i) => [y, vs[i]]);
    const lo = `Low risk (n=${c.km_low.n}, ${c.km_low.events} ev)`;
    const hi = `High risk (n=${c.km_high.n}, ${c.km_high.events} ev)`;

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, left: 0, right: 56, data: [lo, hi], textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 56, right: 16, top: 48, bottom: 48 },
      xAxis: { type: 'value', name: 'Years', nameLocation: 'middle', nameGap: 28, min: 0, max: 5.2, axisLabel: { color: pal.ink2 }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: 'Recurrence-free survival', nameLocation: 'middle', nameGap: 42, min: 0, max: 1.03, axisLabel: { color: pal.ink2, formatter: (v: number) => `${Math.round(v * 100)}%` }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: lo, type: 'line', step: 'end', symbol: 'none', lineStyle: { color: pal.blue, width: 2.5 }, itemStyle: { color: pal.blue }, data: xy(c.km_low.years, c.km_low.surv) },
        { name: 'Low CI lo', type: 'line', step: 'end', symbol: 'none', silent: true, lineStyle: { color: hexToRgba(pal.blue, 0.3), width: 1, type: 'dotted' }, data: xy(c.km_low.years, c.km_low.ci_lo) },
        { name: 'Low CI hi', type: 'line', step: 'end', symbol: 'none', silent: true, lineStyle: { color: hexToRgba(pal.blue, 0.3), width: 1, type: 'dotted' }, data: xy(c.km_low.years, c.km_low.ci_hi) },
        { name: hi, type: 'line', step: 'end', symbol: 'none', lineStyle: { color: pal.red, width: 2.5 }, itemStyle: { color: pal.red }, data: xy(c.km_high.years, c.km_high.surv) },
        { name: 'High CI lo', type: 'line', step: 'end', symbol: 'none', silent: true, lineStyle: { color: hexToRgba(pal.red, 0.3), width: 1, type: 'dotted' }, data: xy(c.km_high.years, c.km_high.ci_lo) },
        { name: 'High CI hi', type: 'line', step: 'end', symbol: 'none', silent: true, lineStyle: { color: hexToRgba(pal.red, 0.3), width: 1, type: 'dotted' }, data: xy(c.km_high.years, c.km_high.ci_hi) },
      ],
    };
  }, [kmDca, kmKey, kmCoh, pal]);

  const dcaOption: EChartsCoreOption | null = useMemo(() => {
    if (!kmDca || !kmDca.top_sep) return null;
    const refDca = kmDca.top_sep.cohorts[kmCoh].dca_3y;
    const ymax = Math.max(0.32, refDca.event_rate_km + 0.05);
    const series: Record<string, unknown>[] = [
      { name: 'Treat none', type: 'line', symbol: 'none', lineStyle: { color: pal.axis, width: 1.4, type: 'dotted' }, itemStyle: { color: pal.axis }, data: refDca.thresholds.map((t) => [t, 0]) },
      { name: 'Treat all', type: 'line', symbol: 'none', lineStyle: { color: pal.muted, width: 1.6, type: 'dashed' }, itemStyle: { color: pal.muted }, data: refDca.thresholds.map((t, i) => [t, refDca.treat_all[i]]) },
    ];
    for (const r of KM_ROLES) {
      if (r.key === 'best_no_ftv' || !kmDca[r.key]) continue;
      const d = kmDca[r.key].cohorts[kmCoh].dca_3y;
      const col = pal[r.colorKey];
      series.push({
        name: r.title,
        type: 'line',
        symbol: 'none',
        lineStyle: { color: col, width: r.key === kmKey ? 2.8 : 1.8 },
        itemStyle: { color: col },
        data: d.thresholds.map((t, i) => [t, d.net_benefit[i]]),
      });
    }
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 11.5 } },
      legend: { top: 0, left: 0, right: 56, textStyle: { color: pal.ink2, fontSize: 10.5 } },
      grid: { left: 56, right: 16, top: 68, bottom: 48 },
      xAxis: { type: 'value', name: '3-year risk threshold', nameLocation: 'middle', nameGap: 28, min: 0.05, max: 0.55, axisLabel: { color: pal.ink2, formatter: (v: number) => `${Math.round(v * 100)}%` }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: 'Net benefit', nameLocation: 'middle', nameGap: 42, min: -0.04, max: Number(ymax.toFixed(2)), axisLabel: { color: pal.ink2 }, splitLine: { lineStyle: { color: pal.grid } } },
      series,
    };
  }, [kmDca, kmCoh, kmKey, pal]);

  const fiCells = useMemo(() => (fiData ? Array.from(new Set(fiData.map((r) => r.cell))) : []), [fiData]);

  const fiOption: EChartsCoreOption | null = useMemo(() => {
    if (!fiData || !fiModelA) return null;
    const isBlock = fiScope === 'blocks';
    const subA = fiData.filter((r) => r.cell === fiModelA && r.cohort === kmCoh && (isBlock ? r.domain === 'Block' : r.domain !== 'Block'));
    const subB = fiData.filter((r) => r.cell === fiModelB && r.cohort === kmCoh && (isBlock ? r.domain === 'Block' : r.domain !== 'Block'));
    const mapA = new Map(subA.map((r) => [r.feature, r.drop_uno_mean]));
    const mapB = new Map(subB.map((r) => [r.feature, r.drop_uno_mean]));
    const feats = Array.from(new Set([...subA.map((r) => r.feature), ...subB.map((r) => r.feature)]));
    feats.sort((a, b) => (mapA.get(a) ?? -1) - (mapA.get(b) ?? -1));

    const series: Record<string, unknown>[] = [
      {
        name: formatCellShort(fiModelA, manifest),
        type: 'bar',
        barMaxWidth: 16,
        itemStyle: { color: pal.orange, borderRadius: 2 },
        data: feats.map((f) => (mapA.has(f) ? Number(mapA.get(f)!.toFixed(4)) : null)),
        markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0, lineStyle: { color: pal.ink, width: 1.2 } }] },
      },
    ];
    if (fiModelB && fiModelB !== fiModelA) {
      series.push({
        name: formatCellShort(fiModelB, manifest),
        type: 'bar',
        barMaxWidth: 16,
        itemStyle: { color: pal.blue, borderRadius: 2 },
        data: feats.map((f) => (mapB.has(f) ? Number(mapB.get(f)!.toFixed(4)) : null)),
      });
    }

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, left: 0, right: 64, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 215, right: 28, top: 44, bottom: 44 },
      xAxis: { type: 'value', name: "Held-out ΔUno's C when shuffled", nameLocation: 'middle', nameGap: 28, axisLabel: { color: pal.ink2 }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'category', data: feats.map(formatFeatureLabel), axisLabel: { color: pal.ink, fontSize: 11.5 }, axisLine: { lineStyle: { color: pal.axis } } },
      series,
    };
  }, [fiData, fiModelA, fiModelB, fiScope, kmCoh, manifest, pal]);

  const embScatterOption: EChartsCoreOption | null = useMemo(() => {
    if (!embFull) return null;
    const cd = embFull.cohorts[embCoh];
    const pts = cd.points;
    const xs = embProj === 'tsne' ? pts.tsne1 : pts.pc1;
    const ys = embProj === 'tsne' ? pts.tsne2 : pts.pc2;

    if (embColor === 'd_ftv') {
      const data = xs.map((x, i) => (pts.d_ftv[i] == null ? null : { value: [x, ys[i], pts.d_ftv[i]] })).filter(Boolean);
      return {
        backgroundColor: 'transparent',
        visualMap: { min: -2.5, max: 0.5, dimension: 2, orient: 'horizontal', top: 0, left: 'center', text: ['Growth', 'Shrinkage'], textStyle: { color: pal.ink2, fontSize: 11 }, inRange: { color: [pal.blue, '#e8e7e1', pal.red] } },
        grid: { left: 40, right: 16, top: 48, bottom: 40 },
        xAxis: { type: 'value', axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        yAxis: { type: 'value', axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        series: [{ type: 'scatter', symbolSize: 8.5, data }],
      };
    }

    const groups = new Map<string, { color: string; pts: [number, number][] }>();
    const subCol: Record<string, string> = { 'HR+/HER2−': pal.blue, 'HER2+': pal.orange, 'Triple-Negative': pal.green, Unknown: pal.muted };
    for (let i = 0; i < xs.length; i++) {
      const lbl = embColor === 'subtype' ? pts.subtype[i] : pts.event[i] === 1 ? 'Recurrence' : 'Event-free';
      const col = embColor === 'subtype' ? subCol[lbl] ?? pal.muted : pts.event[i] === 1 ? pal.red : pal.blue;
      if (!groups.has(lbl)) groups.set(lbl, { color: col, pts: [] });
      groups.get(lbl)!.pts.push([xs[i], ys[i]]);
    }

    return {
      backgroundColor: 'transparent',
      legend: { top: 0, left: 0, right: 56, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 40, right: 16, top: 46, bottom: 40 },
      xAxis: { type: 'value', axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
      series: Array.from(groups.entries()).map(([name, g]) => ({
        name: `${name} (${g.pts.length})`,
        type: 'scatter',
        symbolSize: name === 'Unknown' ? 5.5 : 8.5,
        itemStyle: { color: g.color, opacity: name === 'Unknown' ? 0.45 : 0.85 },
        data: g.pts,
      })),
    };
  }, [embFull, embCoh, embProj, embColor, pal]);

  const embBarOption: EChartsCoreOption | null = useMemo(() => {
    if (!embSummary) return null;
    const rev = [...EMB_BRANCHES].reverse();
    const labels = rev.map((b) => manifest.axes.branch[b]?.short ?? b);
    const volR = rev.map((b) => Number(Math.abs(embSummary.branches[b]?.cohorts[embCoh]?.continuous_corrs['Δlog FTV']?.speed_r ?? 0).toFixed(3)));
    const subAuc = rev.map((b) => {
      const tp = embSummary.branches[b]?.cohorts[embCoh]?.trait_probes;
      if (!tp) return 0;
      const vals = ['ER+', 'PR+', 'HER2+', 'HR+/HER2−', 'Triple-Negative'].map((k) => tp[k]?.lin_auc).filter((v): v is number => v != null && Number.isFinite(v));
      return vals.length ? Number((vals.reduce((a, x) => a + x, 0) / vals.length).toFixed(3)) : 0;
    });

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, left: 0, right: 56, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 130, right: 24, top: 48, bottom: 44 },
      xAxis: { type: 'value', name: 'Score (0–1)', nameLocation: 'middle', nameGap: 28, min: 0, max: 0.85, axisLabel: { color: pal.ink2 }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'category', data: labels, axisLabel: { color: pal.ink, fontSize: 11 } },
      series: [
        { name: '|r(MRI speed, ΔVolume)|', type: 'bar', itemStyle: { color: pal.orange, borderRadius: 2 }, data: volR },
        { name: 'Receptor probe AUC (chance=0.50)', type: 'bar', itemStyle: { color: pal.muted, borderRadius: 2 }, data: subAuc, markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0.5, lineStyle: { color: pal.axis, type: 'dotted' } }] } },
      ],
    };
  }, [embSummary, embCoh, manifest, pal]);

  const activeKm = kmDca?.[kmKey]?.cohorts[kmCoh];
  const activeEmb = embSummary?.branches[embBranch]?.cohorts[embCoh];
  const isUpdating =
    (sub === 'km' && loadingSub && Boolean(kmDca)) ||
    (sub === 'fi' && loadingSub && Boolean(fiData)) ||
    (sub === 'emb' && (loadingSub || loadingBranch) && Boolean(embSummary || embFull));

  return (
    <div className="panel">
      <div className="toolbar">
        <div className="seg" role="tablist">
          <button type="button" className={sub === 'km' ? 'active' : ''} onClick={() => setSub('km')}>
            Risk & Net Benefit
          </button>
          <button type="button" className={sub === 'fi' ? 'active' : ''} onClick={() => setSub('fi')}>
            Feature Importance
          </button>
          <button type="button" className={sub === 'emb' ? 'active' : ''} onClick={() => setSub('emb')}>
            Embedding Biology
          </button>
        </div>

        <div className="field" style={{ marginLeft: 'auto' }}>
          {isUpdating && (
            <span className="updating-pill">
              <span className="updating-dot" />
              Updating…
            </span>
          )}
          <span className="field-lbl">Backbone</span>
          <select value={encoder} onChange={(e) => setEncoder(e.target.value as EncoderId)}>
            {manifest.encoders.order.map((enc) => (
              <option key={enc} value={enc}>{manifest.encoders.specs[enc].name}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Subview 1: KM + DCA */}
      {sub === 'km' && (
        <div>
          <div className="stat-strip" style={{ alignItems: 'center' }}>
            <div className="field">
              <span className="field-lbl">KM Model</span>
              <select value={kmKey} onChange={(e) => setKmKey(e.target.value)}>
                {KM_ROLES.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}
              </select>
            </div>
            {activeKm && (
              <>
                <span>HR = <strong>{activeKm.hr_high_vs_low.hr.toFixed(2)}</strong> ({activeKm.hr_high_vs_low.ci_lo.toFixed(2)}–{activeKm.hr_high_vs_low.ci_hi.toFixed(2)})</span>
                <span>Log-rank <strong>{fmtP(activeKm.logrank.p)}</strong></span>
              </>
            )}
          </div>

          {kmOption && dcaOption ? (
            <div className="grid-2">
              <EChart option={kmOption} height={370} dark={dark} exportName={`midl-km-${encoder}-${kmKey}-${kmCoh}`} />
              <EChart option={dcaOption} height={370} dark={dark} exportName={`midl-dca-${encoder}-${kmCoh}`} />
            </div>
          ) : (
            <div className="empty">Loading survival curves…</div>
          )}
        </div>
      )}

      {/* Subview 2: Feature Importance */}
      {sub === 'fi' && (
        <div>
          <div className="stat-strip" style={{ alignItems: 'center' }}>
            <select value={fiModelA} onChange={(e) => setFiModelA(e.target.value)}>
              {fiCells.map((c) => <option key={c} value={c}>{formatCellShort(c, manifest)}</option>)}
            </select>
            <span>vs</span>
            <select value={fiModelB} onChange={(e) => setFiModelB(e.target.value)}>
              {fiCells.map((c) => <option key={c} value={c}>{formatCellShort(c, manifest)}</option>)}
            </select>
            <div className="seg" style={{ marginLeft: 'auto' }}>
              <button type="button" className={fiScope === 'features' ? 'active' : ''} onClick={() => setFiScope('features')}>Features</button>
              <button type="button" className={fiScope === 'blocks' ? 'active' : ''} onClick={() => setFiScope('blocks')}>Blocks</button>
            </div>
          </div>

          {fiOption ? (
            <EChart option={fiOption} height={fiScope === 'blocks' ? 240 : 390} dark={dark} exportName={`midl-fi-${encoder}-${kmCoh}`} />
          ) : (
            <div className="empty">Loading permutation importance…</div>
          )}
        </div>
      )}

      {/* Subview 3: Embedding Biology */}
      {sub === 'emb' && (
        <div>
          <div className="stat-strip" style={{ alignItems: 'center' }}>
            <select value={embBranch} onChange={(e) => setEmbBranch(e.target.value)}>
              {EMB_BRANCHES.map((b) => <option key={b} value={b}>{manifest.axes.branch[b]?.short ?? b}</option>)}
            </select>
            <div className="seg">
              <button type="button" className={embProj === 'tsne' ? 'active' : ''} onClick={() => setEmbProj('tsne')}>t-SNE</button>
              <button type="button" className={embProj === 'pca' ? 'active' : ''} onClick={() => setEmbProj('pca')}>PCA</button>
            </div>
            <select value={embColor} onChange={(e) => setEmbColor(e.target.value as typeof embColor)}>
              <option value="subtype">Color: Receptor Subtype</option>
              <option value="d_ftv">Color: Shrinkage (ΔVolume)</option>
              <option value="event">Color: Recurrence</option>
            </select>
            {activeEmb && (
              <span style={{ marginLeft: 'auto' }}>
                Shrinkage |r| vs ΔVolume = <strong>{Math.abs(activeEmb.continuous_corrs['Δlog FTV']?.speed_r ?? 0).toFixed(2)}</strong> · Subtype Δcos = {activeEmb.subtype_clustering.delta_cos.toFixed(3)}
              </span>
            )}
          </div>

          <div className="grid-2">
            {embScatterOption ? (
              <EChart option={embScatterOption} height={360} dark={dark} exportName={`midl-emb-${encoder}-${embBranch}-${embProj}`} />
            ) : (
              <div className="empty">Loading embedding map…</div>
            )}
            {embBarOption ? (
              <EChart option={embBarOption} height={360} dark={dark} exportName={`midl-emb-align-${encoder}-${embCoh}`} />
            ) : (
              <div className="empty">Loading alignment bars…</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
