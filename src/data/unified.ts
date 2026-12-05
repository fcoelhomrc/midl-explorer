import type { Cohort, EncoderId, Manifest, MetricKey, StudyModel, TwoStageCell } from '../types';
import { makeCellPin } from './loader';

/** Axis 1: How longitudinal MRI scans are aggregated. */
export type LongitudinalGroup = 'contrastive' | 'pca' | 'gated' | 'sequence';

/** Axis 2: How MRI is combined with clinical variables and read out in Stage 2. */
export type ClinicalFusionGroup = 'convex' | 'concat_mlp' | 'gated_mlp' | 'e2e_neural';

/** Axis 3: Multi-task learning with pCR vs survival-only. */
export type MtlGroup = 'surv' | 'pcr_mtl';

/** High-level pipeline family so Stage-2 convex vs MLP vs Single-Stage never blur together. */
export type Regime = 'two_stage_convex' | 'two_stage_mlp' | 'single_stage';

export interface ModelPoint {
  id: string;
  rawId: string;
  title: string;
  encoder: EncoderId;
  encoderName: string;
  regime: Regime;
  longitudinal: LongitudinalGroup;
  clinicalFusion: ClinicalFusionGroup;
  mtl: MtlGroup;
  useFtv: boolean;
  stage1Label: string;
  stage2Label: string;
  mriFeatures: string;
  objectiveLabel: string;
  lossCode: string | null;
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
  contrastive: 'Contrastive\n(Two-Stage)',
  pca: 'PCA-8 Control\n(Two-Stage)',
  gated: 'Two-Visit Gated\n(Single-Stage)',
  sequence: 'Recurrent Seq\n(Single-Stage)',
};

export const LONGITUDINAL_SHORT: Record<LongitudinalGroup, string> = {
  contrastive: 'Contrastive (Two-Stage)',
  pca: 'PCA-8 Control (Two-Stage)',
  gated: 'Two-Visit Gated (Single-Stage)',
  sequence: 'Recurrent Sequence (Single-Stage)',
};

export const FUSION_LABELS: Record<ClinicalFusionGroup, string> = {
  convex: 'Convex Readout\n(Linear / MTLR / PMF)',
  concat_mlp: 'Two-Stage\nConcat MLP',
  gated_mlp: 'Two-Stage\nGated MLP',
  e2e_neural: 'End-to-End\nNeural Fusion',
};

export const FUSION_SHORT: Record<ClinicalFusionGroup, string> = {
  convex: 'Convex Readout (Linear / Discrete-Time)',
  concat_mlp: 'Two-Stage Concat MLP',
  gated_mlp: 'Two-Stage Gated MLP',
  e2e_neural: 'End-to-End Neural Fusion',
};

export const MTL_LABELS: Record<MtlGroup, string> = {
  surv: 'Survival Only',
  pcr_mtl: 'Survival + pCR MTL',
};

export const REGIME_LABELS: Record<Regime, string> = {
  two_stage_convex: 'Two-Stage Convex (#200/#211)',
  two_stage_mlp: 'Two-Stage Neural MLP (504 grid)',
  single_stage: 'Single-Stage Neural',
};

export function buildUnifiedPoints(
  cells: TwoStageCell[],
  studyModels: StudyModel[],
  manifest: Manifest,
  encoder: EncoderId,
  includeStudy: boolean
): ModelPoint[] {
  const out: ModelPoint[] = [];
  const encName = manifest.encoders.specs[encoder]?.name ?? encoder;

  // 1. Two-Stage Neural MLP 504-cell grid (for the active encoder)
  for (const c of cells) {
    const isPca = c.branch === 'S1-PCA';
    const bShort = manifest.axes.branch[c.branch]?.short ?? c.branch;
    const alShort = manifest.axes.aligned[c.aligned]?.short ?? c.aligned;
    const fuName = manifest.axes.fusion[c.fusion]?.name ?? c.fusion;
    const mtlName = manifest.axes.mtl[c.mtl]?.name ?? c.mtl;

    out.push({
      id: makeCellPin(encoder, c.cell),
      rawId: c.cell,
      title: `${encName} · ${bShort} · ${alShort}${c.use_ftv ? '+FTV' : ''} · ${c.fusion} · ${c.mtl}`,
      encoder,
      encoderName: encName,
      regime: 'two_stage_mlp',
      longitudinal: isPca ? 'pca' : 'contrastive',
      clinicalFusion: c.fusion === 'concat' ? 'concat_mlp' : 'gated_mlp',
      mtl: c.mtl === 'SURV' ? 'surv' : 'pcr_mtl',
      useFtv: c.use_ftv,
      stage1Label: manifest.axes.branch[c.branch]?.name ?? c.branch,
      stage2Label: `${fuName} MLP (${c.scale})`,
      mriFeatures: `${alShort}${c.use_ftv ? ' + FTV' : ' (no FTV)'}`,
      objectiveLabel: mtlName,
      lossCode: null,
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

  // 2. Earlier study models (MedDINOv3 <= 10k pass: Single-Stage Gated/Seq, #208 E2E Contrastive, #200/#211 Convex)
  if (includeStudy) {
    for (const m of studyModels) {
      if (m.cap !== '10k' || m.family === 'reference') continue;
      // Avoid duplicating #200 S-RIDGE which already exists in `probe` with identical numbers
      if (m.family === 'cf') continue;

      const isProbe = m.family === 'probe';
      const isCtrl = m.model.includes('CTRL');

      let longitudinal: LongitudinalGroup;
      if (isCtrl) longitudinal = 'pca';
      else if (m.branch_family === 'Contrastive') longitudinal = 'contrastive';
      else if (m.branch_family === 'Gated fusion') longitudinal = 'gated';
      else longitudinal = 'sequence';

      const regime: Regime = isProbe ? 'two_stage_convex' : 'single_stage';
      const clinicalFusion: ClinicalFusionGroup = isProbe ? 'convex' : 'e2e_neural';
      const mtl: MtlGroup = !isProbe && m.head !== 'SURV' ? 'pcr_mtl' : 'surv';

      out.push({
        id: `study:10k:${m.model}`,
        rawId: m.model,
        title: m.label,
        encoder: 'meddinov3',
        encoderName: 'MedDINOv3',
        regime,
        longitudinal,
        clinicalFusion,
        mtl,
        useFtv: true, // all #177/#189/#200/#208/#211 models use 9D clinical + FTV
        stage1Label: isCtrl
          ? 'Untrained PCA-8 (Control)'
          : `${m.branch_family} (${m.model.split(':')[1]?.split('__')[0] ?? m.family})`,
        stage2Label: isProbe ? `Convex ${m.head}` : 'End-to-End Neural Head',
        mriFeatures: 'MRI + FTV + Clin (9D)',
        objectiveLabel: isProbe ? `Survival only (${m.head})` : m.head === 'SURV' ? 'Survival only (Cox)' : `Joint Survival + pCR (${m.head})`,
        lossCode: isProbe ? m.head : null,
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
