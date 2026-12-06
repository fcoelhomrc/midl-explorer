import type { Cohort, EncoderId, Manifest, MetricKey, StudyModel, TwoStageCell } from '../types';
import { makeCellPin } from './loader';

/** Block 2: How longitudinal MRI scans are aggregated. */
export type LongitudinalGroup = 'contrastive' | 'pca' | 'gated' | 'sequence';

/** Block 3: Whether tumour Volume is included alongside Clinical + MRI inputs. */
export type InputsGroup = 'with_volume' | 'without_volume';

/** Block 4: How modalities are combined into predictions. */
export type ClinicalFusionGroup = 'convex' | 'concat_mlp' | 'gated_mlp' | 'e2e_neural';

/** Block 5: Prediction head objective. */
export type MtlGroup = 'surv' | 'pcr_mtl';

/** Pipeline training split. */
export type Regime = 'two_stage_convex' | 'two_stage_mlp' | 'single_stage';

/** Stage-1 branch family for Two-Stage Linear Probe (#211) survival-loss models. */
export type ProbeFamily = 'contrastive' | 'gated' | 'sequence';

export interface ModelPoint {
  id: string;
  rawId: string;
  shortName: string;
  encoder: EncoderId;
  backboneName: string;
  regime: Regime;
  longitudinal: LongitudinalGroup;
  longitudinalDetail: string;
  inputs: InputsGroup;
  inputsDetail: string;
  useVolume: boolean;
  clinicalFusion: ClinicalFusionGroup;
  fusionDetail: string;
  mtl: MtlGroup;
  headDetail: string;
  lossCode: string | null;
  probeFamily: ProbeFamily | null;
  nParams: number | null;
  nact_Uno: number | null;
  nact_C: number | null;
  nact_IBS: number | null;
  nact_iAUC: number | null;
  cv_Uno: number | null;
  cv_C: number | null;
  cv_IBS: number | null;
  cv_iAUC: number | null;
  cv_pcr_AUC: number | null;
  train_C: number | null;
}

export const LONGITUDINAL_LABELS: Record<LongitudinalGroup, string> = {
  contrastive: 'Contrastive\nUnsupervised S1',
  pca: 'PCA-8\nUntrained control',
  gated: 'First + Last Scan\nPaired visits',
  sequence: 'Recurrent\nLSTM / GRU',
};

export const LONGITUDINAL_SHORT: Record<LongitudinalGroup, string> = {
  contrastive: 'Contrastive',
  pca: 'PCA-8',
  gated: 'First + Last Scan',
  sequence: 'Recurrent',
};

export const INPUTS_LABELS: Record<InputsGroup, string> = {
  with_volume: 'With Volume\nClinical + Volume + MRI',
  without_volume: 'Without Volume\nClinical + MRI only',
};

export const INPUTS_SHORT: Record<InputsGroup, string> = {
  with_volume: 'With Volume',
  without_volume: 'Without Volume',
};

export const FUSION_LABELS: Record<ClinicalFusionGroup, string> = {
  convex: 'Linear Probe\nLinear (8) · Trees (1)',
  concat_mlp: 'Concatenation\nMLP',
  gated_mlp: 'Gated\nMLP',
  e2e_neural: 'Joint End-to-End\nSingle-stage',
};

export const FUSION_SHORT: Record<ClinicalFusionGroup, string> = {
  convex: 'Linear Probe',
  concat_mlp: 'Concatenation',
  gated_mlp: 'Gated',
  e2e_neural: 'Joint End-to-End',
};

export const MTL_LABELS: Record<MtlGroup, string> = {
  surv: 'Survival Only',
  pcr_mtl: 'Survival + pCR (MTL)',
};

export const REGIME_LABELS: Record<Regime, string> = {
  two_stage_convex: 'Two-Stage · Linear Probe',
  two_stage_mlp: 'Two-Stage · MLP',
  single_stage: 'Single-Stage',
};

const LOSS_NAMES: Record<string, string> = {
  'S-PMF': 'PMF',
  'S-DH': 'DeepHit',
  'S-MTLR': 'MTLR',
  'S-WEIB': 'Weibull',
  'S-DT': 'Discrete-Time',
  'S-RIDGE': 'Ridge Cox',
  'S-ENET': 'Elastic-Net Cox',
  'S-RANK': 'Pairwise Rank',
  'S-GBM': 'Boosted Cox',
};

const GEOM_NAMES: Record<string, string> = {
  A: 'Axis',
  H: 'Sep Head',
  L: 'Log-Norm',
  P: 'Norm',
};

const CONTRAST_LOSS_NAMES: Record<string, string> = {
  GAP: 'GAP',
  MR: 'Order',
  PS: 'Pairwise',
  RNC: 'Dist',
};

function formatMriDim(aligned: string, manifest: Manifest): string {
  if (aligned === 'speed') return 'MRI 1D (speed)';
  if (aligned === 'first') return 'MRI 2D (speed + ρ₁)';
  if (aligned === 'dir') return 'MRI 10D (full)';
  return manifest.axes.aligned[aligned]?.short ?? aligned;
}

function formatMtlDetail(code: string): string {
  switch (code) {
    case 'SURV':
      return 'Survival only';
    case 'EQ':
      return 'Survival + pCR (1:1)';
    case 'W55':
      return 'Survival + pCR (0.5/0.5)';
    case 'W73':
      return 'Survival + pCR (0.7/0.3)';
    case 'W37':
      return 'Survival + pCR (0.3/0.7)';
    case 'UW':
      return 'Survival + pCR (UW)';
    case 'DWA':
      return 'Survival + pCR (DWA)';
    default:
      return code;
  }
}

function formatStudyLongitudinal(m: StudyModel, longitudinal: LongitudinalGroup): string {
  if (longitudinal === 'pca') return 'PCA-8';
  if (longitudinal === 'contrastive') {
    const match = m.model.match(/(?:CFM?|S1)-([AHLP])-(GAP|MR|PS|RNC)/);
    if (match) {
      const geom = GEOM_NAMES[match[1]] ?? match[1];
      const loss = CONTRAST_LOSS_NAMES[match[2]] ?? match[2];
      return `${geom} + ${loss}`;
    }
    return 'Contrastive';
  }
  if (longitudinal === 'gated') {
    if (m.model.includes('d10k') || m.model.includes(':D-')) return 'First scan + change';
    if (m.model.includes('grid')) return 'Both scans (uncapped)';
    return 'Both scans';
  }
  const token = m.model.split(':')[1] ?? m.model;
  if (token.startsWith('GRUD-CHG')) return 'GRU-D + changes';
  if (token.startsWith('GRUD')) return 'GRU-D';
  if (token.startsWith('GRU-DT-CHG')) return 'GRU + Δt + changes';
  if (token.startsWith('GRU-DT')) return 'GRU + Δt';
  if (token.startsWith('GRU-CHG')) return 'GRU + changes';
  if (token.startsWith('GRU')) return 'GRU';
  if (token.startsWith('TLSTM-CHG')) return 'Time-LSTM + changes';
  if (token.startsWith('TLSTM')) return 'Time-LSTM';
  if (token.startsWith('LSTM-DT-CHG')) return 'LSTM + Δt + changes';
  if (token.startsWith('LSTM-DT')) return 'LSTM + Δt';
  if (token.startsWith('LSTM-CHG')) return 'LSTM + changes';
  if (token.startsWith('LSTM')) return 'LSTM';
  if (token.startsWith('POOL')) return 'Mean Pool';
  return token;
}

export function buildUnifiedPoints(
  cells: TwoStageCell[],
  studyModels: StudyModel[],
  manifest: Manifest,
  encoder: EncoderId,
  includeStudy: boolean
): ModelPoint[] {
  const out: ModelPoint[] = [];
  const backboneName = manifest.encoders.specs[encoder]?.name ?? encoder;

  // 1. Two-Stage MLP 504-cell grid (for the active backbone)
  for (const c of cells) {
    const isPca = c.branch === 'S1-PCA';
    const longitudinal: LongitudinalGroup = isPca ? 'pca' : 'contrastive';
    const longitudinalDetail = isPca ? 'PCA-8' : manifest.axes.branch[c.branch]?.short ?? c.branch;
    const mriDim = formatMriDim(c.aligned, manifest);
    const useVolume = c.use_ftv;
    const inputs: InputsGroup = useVolume ? 'with_volume' : 'without_volume';
    const inputsDetail = useVolume
      ? `Clinical + Volume + ${mriDim}`
      : `Clinical + ${mriDim} (no Volume)`;
    const clinicalFusion: ClinicalFusionGroup = c.fusion === 'concat' ? 'concat_mlp' : 'gated_mlp';
    const fusionDetail = c.fusion === 'concat'
      ? `Concatenation MLP (${c.scale})`
      : `Gated MLP (${c.scale})`;
    const mtl: MtlGroup = c.mtl === 'SURV' ? 'surv' : 'pcr_mtl';
    const headDetail = formatMtlDetail(c.mtl);
    const shortName = `${LONGITUDINAL_SHORT[longitudinal]} · ${c.fusion === 'concat' ? 'Concat MLP' : 'Gated MLP'}`;

    out.push({
      id: makeCellPin(encoder, c.cell),
      rawId: c.cell,
      shortName,
      encoder,
      backboneName,
      regime: 'two_stage_mlp',
      longitudinal,
      longitudinalDetail,
      inputs,
      inputsDetail,
      useVolume,
      clinicalFusion,
      fusionDetail,
      mtl,
      headDetail,
      lossCode: null,
      probeFamily: null,
      nParams: c.n_params,
      nact_Uno: c.nact_Uno,
      nact_C: c.nact_C,
      nact_IBS: c.nact_IBS,
      nact_iAUC: c.nact_iAUC,
      cv_Uno: c.cv_Uno,
      cv_C: c.cv_C,
      cv_IBS: c.cv_IBS,
      cv_iAUC: c.cv_iAUC,
      cv_pcr_AUC: c.cv_pcr_AUC,
      train_C: c.train_C,
    });
  }

  // 2. Study models (MedDINOv3 <= 10k pass: Single-Stage First+Last/Recurrent + Two-Stage cf208 + Two-Stage Linear Probe)
  if (includeStudy && encoder === 'meddinov3') {
    for (const m of studyModels) {
      if (m.cap !== '10k' || m.family === 'reference') continue;
      if (m.family === 'cf') continue;

      const isProbe = m.family === 'probe';
      const isCf208 = m.family === 'cf208';
      const isCtrl = m.model.includes('CTRL');

      let longitudinal: LongitudinalGroup;
      if (isCtrl) longitudinal = 'pca';
      else if (m.branch_family === 'Contrastive') longitudinal = 'contrastive';
      else if (m.branch_family === 'Gated fusion') longitudinal = 'gated';
      else longitudinal = 'sequence';

      const probeFamily: ProbeFamily | null = !isProbe
        ? null
        : m.branch_family === 'Contrastive'
        ? 'contrastive'
        : m.branch_family === 'Gated fusion'
        ? 'gated'
        : 'sequence';

      // cf208 freezes the #200 contrastive Stage-1 branch (CFMTLNet) and trains only a Stage-2 gated MLP head.
      const regime: Regime = isProbe ? 'two_stage_convex' : isCf208 ? 'two_stage_mlp' : 'single_stage';
      const clinicalFusion: ClinicalFusionGroup = isProbe ? 'convex' : isCf208 ? 'gated_mlp' : 'e2e_neural';
      const mtl: MtlGroup = !isProbe && m.head !== 'SURV' ? 'pcr_mtl' : 'surv';
      const longitudinalDetail = formatStudyLongitudinal(m, longitudinal);
      const lossName = LOSS_NAMES[m.head] ?? m.head;

      const fusionDetail = isProbe
        ? m.head === 'S-GBM'
          ? `Probe ${lossName} (trees, no MLP)`
          : `Linear Probe ${lossName} (no MLP)`
        : isCf208
        ? 'Gated MLP (frozen #200 S1)'
        : longitudinal === 'gated'
        ? 'Joint Gated'
        : longitudinal === 'sequence'
        ? 'Joint Recurrent'
        : 'Joint Neural';

      const headDetail = isProbe
        ? lossName
        : m.head === 'SURV'
        ? 'Survival only (Cox)'
        : formatMtlDetail(m.head);

      const shortName = isProbe
        ? `${LONGITUDINAL_SHORT[longitudinal]} · Linear Probe (${lossName})`
        : isCf208
        ? `${LONGITUDINAL_SHORT[longitudinal]} · Gated MLP (#208)`
        : `${LONGITUDINAL_SHORT[longitudinal]} · ${fusionDetail}`;

      out.push({
        id: `study:10k:${m.model}`,
        rawId: m.model,
        shortName,
        encoder: 'meddinov3',
        backboneName: 'MedDINOv3',
        regime,
        longitudinal,
        longitudinalDetail,
        inputs: 'with_volume',
        inputsDetail: 'Clinical + Volume + MRI',
        useVolume: true,
        clinicalFusion,
        fusionDetail,
        mtl,
        headDetail,
        lossCode: isProbe ? m.head : null,
        probeFamily,
        nParams: m.n_params,
        nact_Uno: m.nact_Uno,
        nact_C: m.nact_C,
        nact_IBS: m.nact_IBS,
        nact_iAUC: null,
        cv_Uno: m.cv_Uno,
        cv_C: m.cv_C,
        cv_IBS: m.cv_IBS,
        cv_iAUC: null,
        cv_pcr_AUC: m.cv_pcr_AUC,
        train_C: m.train_C,
      });
    }
  }

  return out;
}

export function getPointMetric(p: ModelPoint, cohort: Cohort, metric: MetricKey): number | null {
  if (metric === 'pcr_AUC') return p.cv_pcr_AUC;
  if (metric === 'overfit_gap') {
    if (p.train_C == null) return null;
    const held = cohort === 'nact' ? p.nact_C : p.cv_C;
    return held == null ? null : p.train_C - held;
  }
  const key = `${cohort}_${metric}` as keyof ModelPoint;
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
