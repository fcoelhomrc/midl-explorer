import type {
  Cohort,
  EmbeddingBranchFull,
  EmbeddingSummary,
  EncoderId,
  EncodersBundle,
  FeatureImportanceRow,
  FilterState,
  KmDcaData,
  Manifest,
  MetricKey,
  ScaleTraceRow,
  StudyModel,
  TabId,
  TimeAucRow,
  TwoStageCell,
} from '../types';

export const ENCODER_IDS: readonly EncoderId[] = [
  'omnirad',
  'mricore',
  'curia2',
  'meddinov3',
  'dinov3',
] as const;

export function isEncoderId(v: string | null | undefined): v is EncoderId {
  return v != null && (ENCODER_IDS as readonly string[]).includes(v);
}

export function makeCellPin(encoder: EncoderId, cell: string): string {
  return `enc:${encoder}:${cell}`;
}

export function parseCellPin(
  id: string,
  defaultEncoder: EncoderId = 'meddinov3'
): { encoder: EncoderId; cell: string } | null {
  if (!id || id.startsWith('ref:') || id.startsWith('study:')) return null;
  if (id.startsWith('enc:')) {
    const rest = id.slice(4);
    const sep = rest.indexOf(':');
    if (sep > 0) {
      const enc = rest.slice(0, sep);
      const cell = rest.slice(sep + 1);
      if (isEncoderId(enc) && cell) return { encoder: enc, cell };
    }
    return null;
  }
  return { encoder: defaultEncoder, cell: id };
}

export function normalizePin(id: string, defaultEncoder: EncoderId = 'meddinov3'): string {
  if (id.startsWith('ref:') || id.startsWith('study:')) return id;
  const parsed = parseCellPin(id, defaultEncoder);
  return parsed ? makeCellPin(parsed.encoder, parsed.cell) : id;
}

const cache = new Map<string, Promise<unknown>>();

function fetchCached<T>(url: string, parse: (res: Response) => Promise<T>): Promise<T> {
  if (!cache.has(url)) {
    cache.set(
      url,
      fetch(url).then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`);
        return parse(res);
      })
    );
  }
  return cache.get(url) as Promise<T>;
}

/** Fast RFC-4180 CSV parser (handles quoted commas). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length < 2) return [];
  const header = rows[0];
  const out: Record<string, string>[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const obj: Record<string, string> = {};
    for (let j = 0; j < header.length; j++) {
      obj[header[j]] = r[j] ?? '';
    }
    out.push(obj);
  }
  return out;
}

const num = (s: string): number => (s === '' ? Number.NaN : Number(s));
const numOrNull = (s: string): number | null => (s === '' ? null : Number(s));
const bool = (s: string): boolean => s === 'True' || s === 'true' || s === '1';

export function loadManifest(): Promise<Manifest> {
  return fetchCached('./data/manifest.json', (r) => r.json());
}

export function loadEncodersSummary(): Promise<EncodersBundle> {
  return fetchCached('./data/encoders/summary.json', (r) => r.json());
}

export function loadCells(encoder: EncoderId): Promise<TwoStageCell[]> {
  return fetchCached(`./data/two_stage/${encoder}/cells.csv`, async (r) => {
    const raw = parseCsv(await r.text());
    return raw.map((d) => ({
      cell: d.cell,
      branch: d.branch,
      feature: d.feature,
      aligned: d.aligned,
      use_ftv: bool(d.use_ftv),
      fusion: d.fusion,
      mtl: d.mtl,
      n_params: num(d.n_params),
      scale: d.scale,
      phase1_best_scale: d.phase1_best_scale,
      search_score: num(d.search_score),
      nact_Uno: num(d.nact_Uno),
      nact_Uno_sd: num(d.nact_Uno_sd),
      cv_Uno: num(d.cv_Uno),
      cv_Uno_sd: num(d.cv_Uno_sd),
      nact_C: num(d.nact_C),
      nact_C_sd: num(d.nact_C_sd),
      cv_C: num(d.cv_C),
      cv_C_sd: num(d.cv_C_sd),
      nact_iAUC: num(d.nact_iAUC),
      cv_iAUC: num(d.cv_iAUC),
      nact_IBS: num(d.nact_IBS),
      nact_IBS_sd: num(d.nact_IBS_sd),
      cv_IBS: num(d.cv_IBS),
      cv_IBS_sd: num(d.cv_IBS_sd),
      cv_pcr_AUC: numOrNull(d.cv_pcr_AUC),
      cv_pcr_AUC_sd: numOrNull(d.cv_pcr_AUC_sd),
      train_C: num(d.train_C),
      val_C: num(d.val_C),
      overfit_gap_cv: num(d.overfit_gap_cv),
      overfit_gap_nact: num(d.overfit_gap_nact),
      gate_mod: numOrNull(d.gate_mod),
      median_best_epoch: num(d.median_best_epoch),
      d: num(d.d),
      clin_layers: num(d.clin_layers),
      head_layers: num(d.head_layers),
      lr: num(d.lr),
      wd: num(d.wd),
      ridge_lambda: num(d.ridge_lambda),
      loss_norm: d.loss_norm,
    }));
  });
}

export async function loadAllEncoderCells(order: EncoderId[]): Promise<Record<EncoderId, TwoStageCell[]>> {
  const entries = await Promise.all(order.map(async (enc) => [enc, await loadCells(enc)] as const));
  return Object.fromEntries(entries) as Record<EncoderId, TwoStageCell[]>;
}

export function loadTimeAuc(encoder: EncoderId): Promise<TimeAucRow[]> {
  return fetchCached(`./data/two_stage/${encoder}/time_auc.csv`, async (r) => {
    const raw = parseCsv(await r.text());
    return raw.map((d) => ({
      cell: d.cell,
      cohort: d.cohort as 'nact' | 'ispy1_cv',
      AUC_1y: numOrNull(d.AUC_1y),
      AUC_2y: numOrNull(d.AUC_2y),
      AUC_3y: numOrNull(d.AUC_3y),
      AUC_4y: numOrNull(d.AUC_4y),
      AUC_5y: numOrNull(d.AUC_5y),
    }));
  });
}

export function loadScaleTrace(encoder: EncoderId): Promise<ScaleTraceRow[]> {
  return fetchCached(`./data/two_stage/${encoder}/scale_trace.csv`, async (r) => {
    const raw = parseCsv(await r.text());
    return raw.map((d) => ({
      cell: d.cell,
      branch: d.branch,
      feature: d.feature,
      use_ftv: bool(d.use_ftv),
      fusion: d.fusion,
      mtl: d.mtl,
      scale: d.scale,
      n_trials: num(d.n_trials),
      best_score: num(d.best_score),
      mean_score: num(d.mean_score),
      best_val_c: num(d.best_val_c),
      best_train_c: num(d.best_train_c),
      best_n_params: num(d.best_n_params),
    }));
  });
}

export function loadKmDca(encoder: EncoderId): Promise<KmDcaData> {
  return fetchCached(`./data/two_stage/${encoder}/km_dca.json`, (r) => r.json());
}

export function loadFeatureImportance(encoder: EncoderId): Promise<FeatureImportanceRow[]> {
  return fetchCached(`./data/two_stage/${encoder}/feature_importance.csv`, async (r) => {
    const raw = parseCsv(await r.text());
    return raw.map((d) => ({
      cell: d.cell,
      cohort: d.cohort as 'nact' | 'ispy1_cv',
      feature: d.feature,
      domain: d.domain as FeatureImportanceRow['domain'],
      drop_uno_mean: num(d.drop_uno_mean),
      drop_uno_sd: num(d.drop_uno_sd),
      drop_auc3_mean: num(d.drop_auc3_mean),
      drop_auc3_sd: num(d.drop_auc3_sd),
      drop_c_mean: num(d.drop_c_mean),
      drop_c_sd: num(d.drop_c_sd),
    }));
  });
}

export function loadEmbeddingSummary(encoder: EncoderId): Promise<EmbeddingSummary> {
  return fetchCached(`./data/two_stage/${encoder}/embeddings_summary.json`, (r) => r.json());
}

export function loadEmbeddingBranch(encoder: EncoderId, branch: string): Promise<EmbeddingBranchFull> {
  return fetchCached(`./data/two_stage/${encoder}/embeddings/${branch}.json`, (r) => r.json());
}

export function loadStudyModels(): Promise<StudyModel[]> {
  return fetchCached('./data/study/models.csv', async (r) => {
    const raw = parseCsv(await r.text());
    return raw.map((d) => ({
      family: d.family,
      model: d.model,
      cap: d.cap as '10k' | '1k',
      nact_C: numOrNull(d.nact_C),
      nact_C_sd: numOrNull(d.nact_C_sd),
      nact_Uno: numOrNull(d.nact_Uno),
      nact_IBS: numOrNull(d.nact_IBS),
      cv_C: numOrNull(d.cv_C),
      cv_C_sd: numOrNull(d.cv_C_sd),
      cv_Uno: numOrNull(d.cv_Uno),
      cv_IBS: numOrNull(d.cv_IBS),
      cv_pcr_AUC: numOrNull(d.cv_pcr_AUC),
      n_params: numOrNull(d.n_params),
      train_C: numOrNull(d.train_C),
      test_C: numOrNull(d.test_C),
      branch_family: d.branch_family,
      readout: d.readout,
      head: d.head,
      label: d.label,
    }));
  });
}

/** Metric getter for TwoStageCell given cohort & metric key. */
export function getCellMetric(c: TwoStageCell, cohort: Cohort, metric: MetricKey): number | null {
  if (metric === 'pcr_AUC') return c.cv_pcr_AUC;
  if (metric === 'overfit_gap') return cohort === 'nact' ? c.overfit_gap_nact : c.overfit_gap_cv;
  const key = `${cohort}_${metric}` as keyof TwoStageCell;
  const val = c[key];
  return typeof val === 'number' && !Number.isNaN(val) ? val : null;
}

export function getCellMetricSd(c: TwoStageCell, cohort: Cohort, metric: MetricKey): number | null {
  if (metric === 'pcr_AUC') return c.cv_pcr_AUC_sd;
  if (metric === 'iAUC' || metric === 'overfit_gap') return null;
  const key = `${cohort}_${metric}_sd` as keyof TwoStageCell;
  const val = c[key];
  return typeof val === 'number' && !Number.isNaN(val) ? val : null;
}

export function defaultFilters(): FilterState {
  return {
    branch: ['S1-H-MR', 'S1-H-RNC', 'S1-L-MR', 'S1-L-RNC', 'S1-P-MR', 'S1-P-RNC', 'S1-PCA'],
    aligned: ['speed', 'first', 'dir'],
    use_ftv: ['true', 'false'],
    fusion: ['concat', 'gated'],
    mtl: ['SURV', 'EQ', 'W73', 'W37', 'UW', 'DWA'],
    scale: ['tiny', 'small', 'medium', 'large', 'huge'],
  };
}

export function applyFilters(cells: TwoStageCell[], f: FilterState): TwoStageCell[] {
  const bSet = new Set(f.branch);
  const aSet = new Set(f.aligned);
  const vSet = new Set(f.use_ftv);
  const uSet = new Set(f.fusion);
  const mSet = new Set(f.mtl);
  const sSet = new Set(f.scale);
  return cells.filter(
    (c) =>
      bSet.has(c.branch) &&
      aSet.has(c.aligned) &&
      vSet.has(c.use_ftv ? 'true' : 'false') &&
      uSet.has(c.fusion) &&
      mSet.has(c.mtl) &&
      sSet.has(c.scale)
  );
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function statsOf(vals: number[]): { n: number; mean: number; median: number; q25: number; q75: number; min: number; max: number } {
  const clean = vals.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) {
    return { n: 0, mean: NaN, median: NaN, q25: NaN, q75: NaN, min: NaN, max: NaN };
  }
  const mean = clean.reduce((a, b) => a + b, 0) / clean.length;
  return {
    n: clean.length,
    mean,
    median: quantile(clean, 0.5),
    q25: quantile(clean, 0.25),
    q75: quantile(clean, 0.75),
    min: clean[0],
    max: clean[clean.length - 1],
  };
}

export interface UrlAppState {
  tab: TabId;
  encoder: EncoderId;
  cohort: Cohort;
  metric: MetricKey;
  pinned: string[];
  filters: FilterState;
}

export function readUrlState(): Partial<UrlAppState> {
  const sp = new URLSearchParams(window.location.search);
  const out: Partial<UrlAppState> = {};
  const tab = sp.get('tab');
  if (
    tab === 'workbench' ||
    tab === 'encoders' ||
    tab === 'clinical' ||
    tab === 'benchmarks' ||
    tab === 'curation'
  ) {
    out.tab = tab;
  }
  const enc = sp.get('enc');
  if (isEncoderId(enc)) out.encoder = enc;
  const cohort = sp.get('cohort');
  if (cohort === 'nact' || cohort === 'cv') out.cohort = cohort;
  const metric = sp.get('metric');
  if (metric && ['Uno', 'C', 'iAUC', 'IBS', 'pcr_AUC', 'overfit_gap'].includes(metric)) {
    out.metric = metric as MetricKey;
  }
  const pinned = sp.get('pin');
  if (pinned) {
    out.pinned = Array.from(
      new Set(
        pinned
          .split(',')
          .filter(Boolean)
          .map((id) => normalizePin(id))
      )
    );
  }

  const def = defaultFilters();
  const f: FilterState = { ...def };
  let hasFilter = false;
  for (const k of ['branch', 'aligned', 'use_ftv', 'fusion', 'mtl', 'scale'] as const) {
    const v = sp.get(k);
    if (v) {
      const parts = v.split(',').filter(Boolean);
      if (k === 'use_ftv') f.use_ftv = parts.filter((x): x is 'true' | 'false' => x === 'true' || x === 'false');
      else f[k] = parts;
      hasFilter = true;
    }
  }
  if (hasFilter) out.filters = f;
  return out;
}

export function writeUrlState(state: UrlAppState): void {
  const sp = new URLSearchParams();
  sp.set('tab', state.tab);
  sp.set('enc', state.encoder);
  sp.set('cohort', state.cohort);
  sp.set('metric', state.metric);
  if (state.pinned.length > 0) sp.set('pin', state.pinned.join(','));
  const def = defaultFilters();
  for (const k of ['branch', 'aligned', 'use_ftv', 'fusion', 'mtl', 'scale'] as const) {
    if (state.filters[k].length !== def[k].length) {
      sp.set(k, state.filters[k].join(','));
    }
  }
  const qs = sp.toString();
  const next = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
  window.history.replaceState(null, '', next);
}
