import { useState } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import type { Cohort, EncoderId, Manifest, ReferenceModel, StudyModel, TwoStageCell } from '../types';
import { makeCellPin } from '../data/loader';
import { fmtParams, METRIC_INFO } from '../theme';

export interface UnifiedModelRow {
  id: string;
  kind: 'two_stage' | 'reference' | 'study';
  title: string;
  rawId: string;
  encoder: string;
  pipeline: string;
  stage1: string;
  inputs: string;
  ftv: string;
  fusion: string;
  objective: string;
  arch: string;
  n_params: number | null;
  nact_Uno: number | null;
  nact_C: number | null;
  nact_iAUC: number | null;
  nact_IBS: number | null;
  cv_Uno: number | null;
  cv_C: number | null;
  cv_IBS: number | null;
  cv_pcr_AUC: number | null;
  train_C: number | null;
}

export function cellToUnified(c: TwoStageCell, manifest: Manifest, encoder: EncoderId): UnifiedModelRow {
  const encName = manifest.encoders.specs[encoder]?.name ?? encoder;
  const b = manifest.axes.branch[c.branch]?.short ?? c.branch;
  const al = manifest.axes.aligned[c.aligned]?.short ?? c.aligned;
  const fu = manifest.axes.fusion[c.fusion]?.short ?? c.fusion;
  const mt = manifest.axes.mtl[c.mtl]?.short ?? c.mtl;
  const inputParts = [
    c.aligned === 'speed' ? 'MRI speed (1D)' : c.aligned === 'first' ? 'MRI speed + ρ₁ (2D)' : 'MRI speed + ρ₁ + 8D dir (10D)',
    c.use_ftv ? '+ log FTV₀, FTV_last (2D)' : 'no FTV',
    '+ Clin (7D)',
  ];
  return {
    id: makeCellPin(encoder, c.cell),
    kind: 'two_stage',
    title: `${encName} · ${b} · ${al}${c.use_ftv ? '+FTV' : ''} · ${fu} · ${mt}`,
    rawId: `${encoder}:${c.cell}`,
    encoder: encName,
    pipeline: 'Two-Stage (frozen S1 + MLP S2)',
    stage1: manifest.axes.branch[c.branch]?.name ?? c.branch,
    inputs: inputParts.join(' '),
    ftv: c.use_ftv ? 'Included (log FTV₀, last)' : 'Excluded',
    fusion: manifest.axes.fusion[c.fusion]?.name ?? c.fusion,
    objective: manifest.axes.mtl[c.mtl]?.name ?? c.mtl,
    arch: `d=${c.d}, clinL=${c.clin_layers}, headL=${c.head_layers} (${c.scale})`,
    n_params: c.n_params,
    nact_Uno: c.nact_Uno,
    nact_C: c.nact_C,
    nact_iAUC: c.nact_iAUC,
    nact_IBS: c.nact_IBS,
    cv_Uno: c.cv_Uno,
    cv_C: c.cv_C,
    cv_IBS: c.cv_IBS,
    cv_pcr_AUC: c.cv_pcr_AUC,
    train_C: c.train_C,
  };
}

export function refToUnified(r: ReferenceModel): UnifiedModelRow {
  const isE2e = r.id === 'ref:e2e';
  const isPca = r.id === 'ref:pca_lin';
  const isCfRidge = r.id === 'ref:cf_ridge';
  const isCfMtlr = r.id === 'ref:cf_mtlr';
  const isCf = isCfRidge || isCfMtlr;
  return {
    id: r.id,
    kind: 'reference',
    title: r.label,
    rawId: r.raw_key,
    encoder: isE2e || isPca || isCf ? 'MedDINOv3' : 'None',
    pipeline: isE2e
      ? 'Single-Stage End-to-End Neural'
      : isCfMtlr
      ? 'Two-Stage Frozen + Discrete-Time MTLR'
      : isPca || isCfRidge
      ? 'Two-Stage Frozen + Linear Ridge Cox'
      : 'Non-parametric Reference',
    stage1: isE2e
      ? 'None (end-to-end 768D scans)'
      : isPca
      ? 'Untrained PCA-8 (0 weights)'
      : isCf
      ? 'Axis + Margin Ranking (frozen, unlabeled)'
      : 'None',
    inputs: isE2e
      ? 'Raw 768D z₀ + (z_last−z₀) + FTV + Clin (9D)'
      : isPca || isCf
      ? 'Stage-1 trajectory features + FTV + Clin (9D)'
      : 'Event times only',
    ftv: isE2e || isPca || isCf ? 'Included (in 9D clin)' : 'None',
    fusion: isE2e ? 'Visit + Modality Gated' : isPca || isCf ? 'Direct linear concat' : 'None',
    objective: isE2e
      ? 'Survival only (Cox)'
      : isCfMtlr
      ? 'Survival only (MTLR discrete-time)'
      : isPca || isCfRidge
      ? 'Survival only (Ridge Cox)'
      : 'Kaplan-Meier',
    arch: isE2e
      ? 'End-to-end gated trunk (≤10k)'
      : isCfMtlr
      ? 'Convex MTLR on frozen Stage-1'
      : isPca || isCfRidge
      ? 'Exact Newton Ridge Cox'
      : '0 weights',
    n_params: r.n_params ?? (isPca ? 11 : null),
    nact_Uno: r.nact_Uno ?? null,
    nact_C: r.nact_C ?? null,
    nact_iAUC: r.nact_iAUC ?? null,
    nact_IBS: r.nact_IBS ?? null,
    cv_Uno: r.ispy1_cv_Uno ?? null,
    cv_C: r.ispy1_cv_C ?? null,
    cv_IBS: r.ispy1_cv_IBS ?? null,
    cv_pcr_AUC: null,
    train_C: null,
  };
}

export function studyToUnified(s: StudyModel): UnifiedModelRow {
  const isProbe = s.family === 'probe' || s.family === 'cf';
  return {
    id: `study:${s.cap}:${s.model}`,
    kind: 'study',
    title: `${s.label} (${s.cap})`,
    rawId: `${s.model} [${s.cap}]`,
    encoder: 'MedDINOv3',
    pipeline: isProbe ? `Two-Stage (${s.readout})` : `Single-Stage / Neural (${s.branch_family})`,
    stage1: `${s.branch_family} (${s.family})`,
    inputs: 'Full study feature set (MRI + Clin + FTV)',
    ftv: 'Included (9D clin)',
    fusion: s.branch_family === 'Gated fusion' ? 'Gated fusion' : s.readout,
    objective: s.head,
    arch: `${s.readout}, cap ≤ ${s.cap}`,
    n_params: s.n_params,
    nact_Uno: s.nact_Uno,
    nact_C: s.nact_C,
    nact_iAUC: null,
    nact_IBS: s.nact_IBS,
    cv_Uno: s.cv_Uno,
    cv_C: s.cv_C,
    cv_IBS: s.cv_IBS,
    cv_pcr_AUC: s.cv_pcr_AUC,
    train_C: s.train_C,
  };
}

interface SpecDiffCardProps {
  models: UnifiedModelRow[];
  cohort: Cohort;
  showRawIds: boolean;
  onRemove?: (id: string) => void;
  onClear?: () => void;
}

const SPEC_ROWS: { key: keyof UnifiedModelRow; label: string }[] = [
  { key: 'encoder', label: 'Backbone Encoder' },
  { key: 'pipeline', label: 'Pipeline Paradigm' },
  { key: 'stage1', label: 'MRI Branch / Stage 1' },
  { key: 'inputs', label: 'Exact Inputs' },
  { key: 'ftv', label: 'Tumour Volumes (FTV)' },
  { key: 'fusion', label: 'Fusion Mechanism' },
  { key: 'objective', label: 'Loss / Objective' },
  { key: 'arch', label: 'Architecture & Scale' },
];

export function SpecDiffCard({ models, cohort, showRawIds, onRemove, onClear }: SpecDiffCardProps) {
  const [copied, setCopied] = useState<'md' | 'tex' | null>(null);

  if (models.length === 0) {
    return (
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Apples-to-Apples Spec Diff & Paper Table</h3>
            <p className="card-sub">
              Click any point on a chart or check any row in the table to pin 2–6 models here. Matching axes highlight green; differing axes highlight amber so you always know if a comparison is apples-to-apples.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const copyTable = (format: 'md' | 'tex') => {
    const headers = [
      'Model',
      'Backbone Encoder',
      'Stage 1',
      'FTV',
      'Fusion',
      'Objective',
      'Params',
      cohort === 'nact' ? "NACT Uno's C" : "CV Uno's C",
      cohort === 'nact' ? "NACT Harrell's C" : "CV Harrell's C",
      cohort === 'nact' ? 'NACT IBS' : 'CV IBS',
      'CV pCR AUC',
    ];
    const rows = models.map((m) => [
      showRawIds ? m.rawId : m.title,
      m.encoder,
      m.stage1,
      m.ftv,
      m.fusion,
      m.objective,
      fmtParams(m.n_params),
      METRIC_INFO.Uno.fmt(cohort === 'nact' ? m.nact_Uno : m.cv_Uno),
      METRIC_INFO.C.fmt(cohort === 'nact' ? m.nact_C : m.cv_C),
      METRIC_INFO.IBS.fmt(cohort === 'nact' ? m.nact_IBS : m.cv_IBS),
      METRIC_INFO.pcr_AUC.fmt(m.cv_pcr_AUC),
    ]);
    let text = '';
    if (format === 'md') {
      text = [
        `| ${headers.join(' | ')} |`,
        `| ${headers.map(() => '---').join(' | ')} |`,
        ...rows.map((r) => `| ${r.join(' | ')} |`),
      ].join('\n');
    } else {
      text = [
        `\\begin{tabular}{l l l l l l r r r r r}`,
        `\\toprule`,
        `${headers.join(' & ')} \\\\`,
        `\\midrule`,
        ...rows.map((r) => `${r.map((x) => x.replace(/_/g, '\\_').replace(/%/g, '\\%')).join(' & ')} \\\\`),
        `\\bottomrule`,
        `\\end{tabular}`,
      ].join('\n');
    }
    navigator.clipboard?.writeText(text);
    setCopied(format);
    setTimeout(() => setCopied(null), 1800);
  };

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h3 className="card-title">
            Apples-to-Apples Spec Comparison ({models.length} pinned)
          </h3>
          <p className="card-sub">
            <span className="diff-same">Matched across all pinned</span>{' '}
            <span className="diff-warn">Differs — check comparability</span>
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          <button type="button" className="icon-btn" onClick={() => copyTable('md')}>
            {copied === 'md' ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied === 'md' ? 'Copied MD' : 'Copy Markdown'}</span>
          </button>
          <button type="button" className="icon-btn" onClick={() => copyTable('tex')}>
            {copied === 'tex' ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied === 'tex' ? 'Copied LaTeX' : 'Copy LaTeX'}</span>
          </button>
          {onClear && (
            <button type="button" className="icon-btn" onClick={onClear}>
              <Trash2 size={13} />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 170 }}>Dimension</th>
              {models.map((m) => (
                <th key={m.id}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
                    <span>{m.title}</span>
                    {onRemove && (
                      <button
                        type="button"
                        className="tiny-link"
                        onClick={() => onRemove(m.id)}
                        title="Unpin model"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  {showRawIds && (
                    <div className="mono" style={{ fontWeight: 400, color: 'var(--muted)', marginTop: 2 }}>
                      {m.rawId}
                    </div>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SPEC_ROWS.map((row) => {
              const vals = models.map((m) => String(m[row.key] ?? '—'));
              const allSame = models.length > 1 && new Set(vals).size === 1;
              const cls = models.length > 1 ? (allSame ? 'diff-same' : 'diff-warn') : '';
              return (
                <tr key={row.key}>
                  <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>{row.label}</td>
                  {vals.map((v, i) => (
                    <td key={models[i].id}>
                      {cls ? <span className={cls}>{v}</span> : v}
                    </td>
                  ))}
                </tr>
              );
            })}
            <tr>
              <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>Trainable Weights</td>
              {models.map((m) => (
                <td key={m.id} className="tabular" style={{ fontWeight: 600 }}>
                  {fmtParams(m.n_params)}
                </td>
              ))}
            </tr>
            <tr>
              <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>External NACT Uno's C / C</td>
              {models.map((m) => (
                <td key={m.id} className="tabular">
                  <strong>{METRIC_INFO.Uno.fmt(m.nact_Uno)}</strong> / {METRIC_INFO.C.fmt(m.nact_C)}
                </td>
              ))}
            </tr>
            <tr>
              <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>External NACT iAUC / IBS</td>
              {models.map((m) => (
                <td key={m.id} className="tabular">
                  {METRIC_INFO.iAUC.fmt(m.nact_iAUC)} / {METRIC_INFO.IBS.fmt(m.nact_IBS)}
                </td>
              ))}
            </tr>
            <tr>
              <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>Internal I-SPY 1 CV Uno / IBS</td>
              {models.map((m) => (
                <td key={m.id} className="tabular">
                  <strong>{METRIC_INFO.Uno.fmt(m.cv_Uno)}</strong> / {METRIC_INFO.IBS.fmt(m.cv_IBS)}
                </td>
              ))}
            </tr>
            <tr>
              <td style={{ fontWeight: 600, color: 'var(--ink2)' }}>I-SPY 1 CV pCR AUC</td>
              {models.map((m) => (
                <td key={m.id} className="tabular">
                  {METRIC_INFO.pcr_AUC.fmt(m.cv_pcr_AUC)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
