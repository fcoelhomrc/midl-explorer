import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type { Cohort, EncoderId, EncodersBundle } from '../types';
import { loadEncodersSummary } from '../data/loader';
import { fmtP, getPalette } from '../theme';
import { EChart } from '../components/EChart';

interface EncodersViewProps {
  cohort: Cohort;
  activeEncoder: EncoderId;
  onInspectEncoder: (enc: EncoderId) => void;
  dark: boolean;
}

export function EncodersView({ cohort, activeEncoder, onInspectEncoder, dark }: EncodersViewProps) {
  const pal = getPalette(dark);
  const [bundle, setBundle] = useState<EncodersBundle | null>(null);
  const [statMode, setStatMode] = useState<'median' | 'peak'>('median');
  const [aucMode, setAucMode] = useState<'cv_selected' | 'peak' | 'noftv'>('cv_selected');

  useEffect(() => {
    loadEncodersSummary().then(setBundle);
  }, []);

  const ordered = useMemo(() => {
    if (!bundle) return [];
    const byId = new Map(bundle.encoders.map((e) => [e.id, e]));
    return bundle.order.map((id) => byId.get(id)!).filter(Boolean);
  }, [bundle]);

  const cohLbl = cohort === 'nact' ? 'External NACT-Pilot' : 'Internal I-SPY 1 CV';

  const perfOption: EChartsCoreOption | null = useMemo(() => {
    if (!ordered.length) return null;
    const names = ordered.map((e) => e.name);
    const pick = (s: { median: number | null; max: number | null }) =>
      Number(((statMode === 'median' ? s.median : s.max) ?? 0).toFixed(4));

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, left: 0, right: 56, textStyle: { color: pal.ink2, fontSize: 11 } },
      grid: { left: 56, right: 16, top: 48, bottom: 44 },
      xAxis: { type: 'category', data: names, axisLabel: { color: pal.ink, fontSize: 11.5 }, axisLine: { lineStyle: { color: pal.axis } } },
      yAxis: { type: 'value', name: `${cohLbl} Uno's C`, nameLocation: 'middle', nameGap: 42, min: 0.5, max: 0.74, axisLabel: { color: pal.ink2 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: '+FTV (all 252)', type: 'bar', barMaxWidth: 20, itemStyle: { color: pal.orange, borderRadius: [3, 3, 0, 0] }, data: ordered.map((e) => pick(e.cohorts[cohort].ftv_all.Uno)) },
        { name: 'No-FTV Trained (216)', type: 'bar', barMaxWidth: 20, itemStyle: { color: pal.blue, borderRadius: [3, 3, 0, 0] }, data: ordered.map((e) => pick(e.cohorts[cohort].noftv_trained.Uno)) },
        { name: 'No-FTV PCA-8 (36)', type: 'bar', barMaxWidth: 20, itemStyle: { color: pal.muted, borderRadius: [3, 3, 0, 0] }, data: ordered.map((e) => pick(e.cohorts[cohort].noftv_pca.Uno)) },
      ],
    };
  }, [ordered, cohort, statMode, pal, cohLbl]);

  const aucOption: EChartsCoreOption | null = useMemo(() => {
    if (!ordered.length) return null;
    const series = ordered.map((enc) => {
      const c = enc.cohorts[cohort];
      const curve = aucMode === 'cv_selected' ? c.cv_selected_auc_curve : aucMode === 'peak' ? c.peak_auc_curve : c.noftv_auc_curve;
      const iauc = aucMode === 'cv_selected' ? c.cv_selected_iAUC : aucMode === 'peak' ? c.peak_iAUC : c.noftv_peak_iAUC;
      return {
        name: `${enc.name} (${iauc.toFixed(3)})`,
        type: 'line',
        symbolSize: 7,
        lineStyle: { color: enc.color, width: enc.id === activeEncoder ? 3 : 2.1, type: enc.dash === 'dashed' ? 'dashed' : 'solid' },
        itemStyle: { color: enc.color },
        data: curve.map((v) => Number(v.toFixed(4))),
      };
    });
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.surface, borderColor: pal.axis, textStyle: { color: pal.ink, fontSize: 12 } },
      legend: { top: 0, left: 0, right: 56, textStyle: { color: pal.ink2, fontSize: 10.5 } },
      grid: { left: 56, right: 16, top: 64, bottom: 44 },
      xAxis: { type: 'category', name: 'Horizon (years)', nameLocation: 'middle', nameGap: 28, data: ['1y', '2y', '3y', '4y', '5y'], axisLabel: { color: pal.ink } },
      yAxis: { type: 'value', name: 'Time-Dependent AUC', nameLocation: 'middle', nameGap: 42, scale: true, axisLabel: { color: pal.ink2 }, splitLine: { lineStyle: { color: pal.grid } } },
      series,
    };
  }, [ordered, cohort, aucMode, activeEncoder, pal]);

  if (!bundle) return <div className="empty">Loading 5-encoder summary…</div>;

  return (
    <div>
      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">5 Vision Backbones · 504 Two-Stage Configurations Each</h2>
            <p className="panel-sub">Click any row to inspect that backbone in Compare.</p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <div className="seg">
              <button type="button" className={statMode === 'median' ? 'active' : ''} onClick={() => setStatMode('median')}>Median</button>
              <button type="button" className={statMode === 'peak' ? 'active' : ''} onClick={() => setStatMode('peak')}>Peak</button>
            </div>
            <div className="seg">
              <button type="button" className={aucMode === 'cv_selected' ? 'active' : ''} onClick={() => setAucMode('cv_selected')}>AUC: CV#1</button>
              <button type="button" className={aucMode === 'peak' ? 'active' : ''} onClick={() => setAucMode('peak')}>AUC: Peak</button>
              <button type="button" className={aucMode === 'noftv' ? 'active' : ''} onClick={() => setAucMode('noftv')}>AUC: No-FTV</button>
            </div>
          </div>
        </div>

        <div className="grid-2" style={{ marginBottom: '1.15rem' }}>
          {perfOption && <EChart option={perfOption} height={330} dark={dark} exportName={`midl-enc-perf-${cohort}-${statMode}`} />}
          {aucOption && <EChart option={aucOption} height={330} dark={dark} exportName={`midl-enc-auc-${cohort}-${aucMode}`} />}
        </div>

        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Backbone</th>
                <th>Pretraining Domain</th>
                <th>+FTV Uno (Med / Peak)</th>
                <th>No-FTV Trained (Med / Peak)</th>
                <th>CV-Selected Uno (HR, p)</th>
                <th>3y NB @ 25%</th>
                <th>Stage-1 |r| vs ΔFTV</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((e) => {
                const c = e.cohorts[cohort];
                return (
                  <tr
                    key={e.id}
                    className={e.id === activeEncoder ? 'pinned' : ''}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onInspectEncoder(e.id)}
                  >
                    <td style={{ fontWeight: 600 }}>
                      <span className="dot" style={{ background: e.color }} />
                      {e.name}
                    </td>
                    <td style={{ color: 'var(--ink2)' }}>{e.domain}</td>
                    <td>
                      <strong>{(c.ftv_all.Uno.median ?? 0).toFixed(3)}</strong> / {(c.ftv_all.Uno.max ?? 0).toFixed(3)}
                    </td>
                    <td>
                      <strong>{(c.noftv_trained.Uno.median ?? 0).toFixed(3)}</strong> / {(c.noftv_trained.Uno.max ?? 0).toFixed(3)}
                    </td>
                    <td>
                      <strong>{c.cv_selected_Uno.toFixed(3)}</strong>{' '}
                      <span style={{ color: 'var(--muted)' }}>(HR {c.cv_selected_hr.toFixed(2)}, {fmtP(c.cv_selected_logrank_p)})</span>
                    </td>
                    <td>{c.best_nb25 == null ? '—' : `${c.best_nb25 >= 0 ? '+' : ''}${c.best_nb25.toFixed(3)}`}</td>
                    <td>
                      <strong>{c.stage1_shrinkage_r_trained.toFixed(2)}</strong>{' '}
                      <span style={{ color: 'var(--muted)' }}>(PCA {c.stage1_shrinkage_r_pca.toFixed(2)})</span>
                    </td>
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
