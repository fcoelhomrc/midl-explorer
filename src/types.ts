export type Cohort = 'nact' | 'cv';

export type EncoderId = 'omnirad' | 'mricore' | 'curia2' | 'meddinov3' | 'dinov3';

export type MetricKey =
  | 'Uno'
  | 'C'
  | 'iAUC'
  | 'IBS'
  | 'pcr_AUC'
  | 'overfit_gap';

export type AxisKey = 'branch' | 'aligned' | 'use_ftv' | 'fusion' | 'mtl' | 'scale';

export interface EncoderSpotlightItem {
  cell: string;
  label: string;
  km_key: string;
  cv_Uno: number;
  nact_Uno: number;
  n_params: number;
}

export interface EncoderSpotlight {
  top_cv: EncoderSpotlightItem;
  lead: EncoderSpotlightItem;
  peak: EncoderSpotlightItem;
  no_ftv: EncoderSpotlightItem;
}

export interface EncoderSpec {
  name: string;
  short: string;
  domain: string;
  arch: string;
  ref: string;
  audit: string;
  color: string;
  dash: 'solid' | 'dashed';
  medical: boolean;
  spotlight: EncoderSpotlight;
}

export interface DistStats {
  n: number;
  mean: number;
  median: number;
  q25: number;
  q75: number;
  max: number;
  min: number;
}

export interface MetricDistStats {
  Uno: DistStats;
  C: DistStats;
  iAUC: DistStats;
  IBS: DistStats;
}

export interface EncoderCohortSummary {
  ftv_all: MetricDistStats;
  noftv_trained: MetricDistStats;
  noftv_pca: MetricDistStats;
  ftv_pca: { Uno: DistStats };
  peak_cell: string;
  peak_Uno: number;
  peak_iAUC: number;
  peak_IBS: number;
  peak_auc_curve: number[];
  noftv_peak_cell: string;
  noftv_peak_Uno: number;
  noftv_peak_iAUC: number;
  noftv_auc_curve: number[];
  cv_selected_cell: string;
  cv_selected_Uno: number;
  cv_selected_iAUC: number;
  cv_selected_IBS: number;
  cv_selected_auc_curve: number[];
  cv_selected_hr: number;
  cv_selected_logrank_p: number;
  lead_hr: number;
  lead_logrank_p: number;
  best_nb25: number;
  fi_cell: string;
  fi_blocks: {
    contrastive_mri: number;
    ftv: number;
    clinical: number;
  };
  stage1_shrinkage_r_trained: number;
  stage1_shrinkage_r_pca: number;
  stage1_subtype_delta_cos: number;
}

export interface EncoderSummary {
  id: EncoderId;
  name: string;
  short: string;
  domain: string;
  arch: string;
  ref: string;
  audit: string;
  color: string;
  dash: 'solid' | 'dashed';
  medical: boolean;
  n_cells: number;
  cohorts: {
    nact: EncoderCohortSummary;
    cv: EncoderCohortSummary;
  };
}

export interface EncodersBundle {
  order: EncoderId[];
  encoders: EncoderSummary[];
}

export interface AxisOptionMeta {
  name: string;
  short: string;
  geom?: string;
  loss?: string;
  trained?: boolean;
  dim?: number;
  has_pcr?: boolean;
  order?: number;
}

export interface ReferenceModel {
  id: string;
  raw_key: string;
  label: string;
  n_params?: number;
  nact_Uno?: number;
  nact_Uno_sd?: number;
  nact_C?: number;
  nact_C_sd?: number;
  nact_IBS?: number;
  nact_IBS_sd?: number;
  nact_iAUC?: number;
  ispy1_cv_Uno?: number;
  ispy1_cv_Uno_sd?: number;
  ispy1_cv_C?: number;
  ispy1_cv_C_sd?: number;
  ispy1_cv_IBS?: number;
  ispy1_cv_IBS_sd?: number;
  ispy1_cv_iAUC?: number;
}

export interface Manifest {
  schema_version: number;
  default_encoder: EncoderId;
  two_stage_cells: number;
  total_encoder_cells: number;
  study_models_10k: number;
  study_models_1k: number;
  repro: Record<string, unknown>;
  km_ref: {
    ispy1_cv_ibs_mean: number;
    ispy1_cv_ibs_sd: number;
    nact_ibs_mean: number;
    nact_ibs_sd: number;
  };
  references: ReferenceModel[];
  encoders: {
    order: EncoderId[];
    specs: Record<EncoderId, EncoderSpec>;
  };
  spotlight: EncoderSpotlight;
  axes: {
    branch: Record<string, AxisOptionMeta>;
    aligned: Record<string, AxisOptionMeta>;
    fusion: Record<string, AxisOptionMeta>;
    mtl: Record<string, AxisOptionMeta>;
    scale: Record<string, AxisOptionMeta>;
  };
}

export interface TwoStageCell {
  cell: string;
  branch: string;
  feature: string;
  aligned: string;
  use_ftv: boolean;
  fusion: string;
  mtl: string;
  n_params: number;
  scale: string;
  phase1_best_scale: string;
  search_score: number;
  nact_Uno: number;
  nact_Uno_sd: number;
  cv_Uno: number;
  cv_Uno_sd: number;
  nact_C: number;
  nact_C_sd: number;
  cv_C: number;
  cv_C_sd: number;
  nact_iAUC: number;
  cv_iAUC: number;
  nact_IBS: number;
  nact_IBS_sd: number;
  cv_IBS: number;
  cv_IBS_sd: number;
  cv_pcr_AUC: number | null;
  cv_pcr_AUC_sd: number | null;
  train_C: number;
  val_C: number;
  overfit_gap_cv: number;
  overfit_gap_nact: number;
  gate_mod: number | null;
  median_best_epoch: number;
  d: number;
  clin_layers: number;
  head_layers: number;
  lr: number;
  wd: number;
  ridge_lambda: number;
  loss_norm: string;
}

export interface TimeAucRow {
  cell: string;
  cohort: 'nact' | 'ispy1_cv';
  AUC_1y: number | null;
  AUC_2y: number | null;
  AUC_3y: number | null;
  AUC_4y: number | null;
  AUC_5y: number | null;
}

export interface ScaleTraceRow {
  cell: string;
  branch: string;
  feature: string;
  use_ftv: boolean;
  fusion: string;
  mtl: string;
  scale: string;
  n_trials: number;
  best_score: number;
  mean_score: number;
  best_val_c: number;
  best_train_c: number;
  best_n_params: number;
}

export interface KmCurve {
  years: number[];
  surv: number[];
  ci_lo: number[];
  ci_hi: number[];
  n: number;
  events: number;
  at_risk: Record<string, number>;
}

export interface KmDcaCohort {
  km_low: KmCurve;
  km_high: KmCurve;
  logrank: { chi2: number; p: number };
  hr_high_vs_low: { hr: number; ci_lo: number; ci_hi: number; p?: number };
  hr_per_sd?: { hr: number; ci_lo: number; ci_hi: number };
  dca_3y: {
    thresholds: number[];
    net_benefit: number[];
    treat_all: number[];
    event_rate_km: number;
  };
}

export interface KmDcaModel {
  label: string;
  cell_id?: string | null;
  cohorts: {
    nact: KmDcaCohort;
    ispy1_cv: KmDcaCohort;
  };
}

export type KmDcaData = Record<string, KmDcaModel>;

export interface FeatureImportanceRow {
  cell: string;
  cohort: 'nact' | 'ispy1_cv';
  feature: string;
  domain: 'Block' | 'Clinical' | 'MRI volume' | 'MRI contrastive';
  drop_uno_mean: number;
  drop_uno_sd: number;
  drop_auc3_mean: number;
  drop_auc3_sd: number;
  drop_c_mean: number;
  drop_c_sd: number;
}

export interface EmbeddingCohortStats {
  n: number;
  subtype_clustering: {
    delta_cos: number;
    p_perm: number;
    silhouette: number;
    within_cos?: number;
    between_cos?: number;
  };
  trait_probes: Record<string, { lin_auc: number | null; knn_auc?: number | null; p_perm?: number | null }>;
  continuous_corrs: Record<string, { speed_r: number; speed_p: number; rho1_r: number; rho1_p: number }>;
  pca_var_exp: [number, number];
}

export interface EmbeddingSummary {
  branches: Record<string, { label: string; cohorts: { ispy1_oof: EmbeddingCohortStats; nact: EmbeddingCohortStats } }>;
}

export interface EmbeddingBranchFull {
  label: string;
  cohorts: {
    ispy1_oof: EmbeddingCohortStats & {
      points: {
        id: string[];
        subtype: string[];
        event: number[];
        pcr: (number | null)[];
        d_ftv: (number | null)[];
        pc1: number[];
        pc2: number[];
        tsne1: number[];
        tsne2: number[];
      };
    };
    nact: EmbeddingCohortStats & {
      points: {
        id: string[];
        subtype: string[];
        event: number[];
        pcr: (number | null)[];
        d_ftv: (number | null)[];
        pc1: number[];
        pc2: number[];
        tsne1: number[];
        tsne2: number[];
      };
    };
  };
}

export interface StudyModel {
  family: string;
  model: string;
  cap: '10k' | '1k';
  nact_C: number | null;
  nact_C_sd: number | null;
  nact_Uno: number | null;
  nact_IBS: number | null;
  cv_C: number | null;
  cv_C_sd: number | null;
  cv_Uno: number | null;
  cv_IBS: number | null;
  cv_pcr_AUC: number | null;
  n_params: number | null;
  train_C: number | null;
  test_C: number | null;
  branch_family: string;
  readout: string;
  head: string;
  label: string;
}

export interface FilterState {
  branch: string[];
  aligned: string[];
  use_ftv: ('true' | 'false')[];
  fusion: string[];
  mtl: string[];
  scale: string[];
}

export type TabId = 'workbench' | 'encoders' | 'clinical' | 'benchmarks' | 'curation';
