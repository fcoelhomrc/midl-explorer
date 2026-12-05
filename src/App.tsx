import { useEffect, useState } from 'react';
import { Check, Code2, Link2, Moon, Sun } from 'lucide-react';
import type {
  Cohort,
  EncoderId,
  FilterState,
  Manifest,
  MetricKey,
  TabId,
  TwoStageCell,
} from './types';
import {
  defaultFilters,
  loadCells,
  loadManifest,
  makeCellPin,
  parseCellPin,
  readUrlState,
  writeUrlState,
} from './data/loader';
import { METRIC_INFO } from './theme';
import { PlotWorkbench } from './views/PlotWorkbench';
import { EncoderAblationView } from './views/EncoderAblationView';
import { ClinicalView } from './views/ClinicalView';
import { SingleStageView } from './views/SingleStageView';
import { CurationView } from './views/CurationView';

const HEADER_ENCODER_OPTIONS: { id: EncoderId; label: string }[] = [
  { id: 'meddinov3', label: 'MedDINOv3' },
  { id: 'omnirad', label: 'OmniRad-Base' },
  { id: 'mricore', label: 'MRI-CORE' },
  { id: 'curia2', label: 'Curia-2' },
  { id: 'dinov3', label: 'DINOv3' },
];

export function App() {
  const initial = readUrlState();
  const [tab, setTab] = useState<TabId>(initial.tab ?? 'workbench');
  const [encoder, setEncoder] = useState<EncoderId>(initial.encoder ?? 'meddinov3');
  const [cohort, setCohort] = useState<Cohort>(initial.cohort ?? 'nact'); // External NACT-Pilot default
  const [metric, setMetric] = useState<MetricKey>(initial.metric ?? 'Uno');
  const [filters, setFilters] = useState<FilterState>(initial.filters ?? defaultFilters());
  const [pinned, setPinned] = useState<string[]>(
    initial.pinned ?? [
      makeCellPin('meddinov3', 'S1-H-MR__first_ftv__concat__W37'),
      makeCellPin('meddinov3', 'S1-P-MR__first_ftv__gated__W73'),
      makeCellPin('omnirad', 'S1-H-MR__first_ftv__concat__DWA'),
      'ref:pca_lin',
      'ref:e2e',
    ]
  );
  const [showRawIds, setShowRawIds] = useState(false);
  const [dark, setDark] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [cellsByEncoder, setCellsByEncoder] = useState<Partial<Record<EncoderId, TwoStageCell[]>>>({});
  const [error, setError] = useState<string | null>(null);

  const cells = cellsByEncoder[encoder] ?? null;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    loadManifest()
      .then(setManifest)
      .catch((err) => setError(String(err)));
  }, []);

  // Load active encoder's 504-cell slice lazily when needed (cached in loader.ts + memory)
  useEffect(() => {
    if (tab === 'encoders' || tab === 'clinical') return;
    if (cellsByEncoder[encoder]) return;
    let active = true;
    loadCells(encoder)
      .then((loaded) => {
        if (active) {
          setCellsByEncoder((prev) => ({ ...prev, [encoder]: loaded }));
        }
      })
      .catch((err) => {
        if (active) setError(String(err));
      });
    return () => {
      active = false;
    };
  }, [encoder, tab, cellsByEncoder]);

  useEffect(() => {
    writeUrlState({ tab, encoder, cohort, metric, pinned, filters });
  }, [tab, encoder, cohort, metric, pinned, filters]);

  const togglePin = (id: string) => {
    setPinned((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.slice(-7), id]));
  };

  const handleSelectEncoder = (enc: EncoderId, openWorkbench = false) => {
    setEncoder(enc);
    if (openWorkbench) setTab('workbench');
  };

  const copyShareUrl = () => {
    navigator.clipboard?.writeText(window.location.href);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const formatPinPill = (id: string) => {
    if (id.startsWith('ref:') || id.startsWith('study:')) {
      return { color: null as string | null, text: id.replace(/^ref:/, '').replace(/^study:/, '') };
    }
    const parsed = parseCellPin(id, manifest?.default_encoder ?? 'meddinov3');
    if (!parsed) return { color: null as string | null, text: id };
    const spec = manifest?.encoders.specs[parsed.encoder];
    return {
      color: spec?.color ?? null,
      text: `${spec?.name ?? parsed.encoder} · ${parsed.cell}`,
    };
  };

  const activeSpec = manifest?.encoders.specs[encoder];

  return (
    <div>
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <h1>MIDL Results Explorer</h1>
            <span className="brand-sub">Breast DCE-MRI · 5-Backbone Survival Study</span>
          </div>

          <nav className="nav-tabs" aria-label="Explorer views">
            <button type="button" className={`nav-tab ${tab === 'workbench' ? 'active' : ''}`} onClick={() => setTab('workbench')}>
              Plot Workbench
            </button>
            <button type="button" className={`nav-tab ${tab === 'encoders' ? 'active' : ''}`} onClick={() => setTab('encoders')}>
              Encoders (5×)
            </button>
            <button type="button" className={`nav-tab ${tab === 'clinical' ? 'active' : ''}`} onClick={() => setTab('clinical')}>
              Clinical &amp; Mechanism
            </button>
            <button type="button" className={`nav-tab ${tab === 'benchmarks' ? 'active' : ''}`} onClick={() => setTab('benchmarks')}>
              Single-Stage &amp; Probes
            </button>
            <button type="button" className={`nav-tab ${tab === 'curation' ? 'active' : ''}`} onClick={() => setTab('curation')}>
              Paper Curation
              {pinned.length > 0 && <span className="tab-badge">{pinned.length}</span>}
            </button>
          </nav>

          <div className="header-actions">
            <div className="control-group" title={activeSpec ? `${activeSpec.domain} · ${activeSpec.arch}` : 'Frozen MRI backbone encoder'}>
              {activeSpec && (
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: activeSpec.color,
                    display: 'inline-block',
                    flexShrink: 0,
                  }}
                />
              )}
              <select
                aria-label="Backbone encoder"
                value={encoder}
                onChange={(e) => setEncoder(e.target.value as EncoderId)}
              >
                {HEADER_ENCODER_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="seg-group" title="Default split: External NACT-Pilot">
              <button type="button" className={`seg-btn ${cohort === 'nact' ? 'active' : ''}`} onClick={() => setCohort('nact')}>
                External NACT
              </button>
              <button type="button" className={`seg-btn ${cohort === 'cv' ? 'active' : ''}`} onClick={() => setCohort('cv')}>
                Internal I-SPY 1 CV
              </button>
            </div>

            <select
              aria-label="Primary metric"
              value={metric}
              onChange={(e) => setMetric(e.target.value as MetricKey)}
              title={METRIC_INFO[metric].desc}
            >
              <option value="Uno">Uno's C (5y)</option>
              <option value="C">Harrell's C</option>
              <option value="iAUC">iAUC (1–5y)</option>
              <option value="IBS">IBS (lower=better)</option>
              <option value="pcr_AUC">CV pCR AUC</option>
              <option value="overfit_gap">Train–Test Gap</option>
            </select>

            <button
              type="button"
              className={`icon-btn ${showRawIds ? 'active' : ''}`}
              onClick={() => setShowRawIds(!showRawIds)}
              title="Toggle exact raw cell/model IDs alongside plain-English names"
            >
              <Code2 size={14} />
              <span>IDs</span>
            </button>

            <button type="button" className="icon-btn" onClick={copyShareUrl} title="Copy shareable link with current encoder, filters & pinned models">
              {copiedUrl ? <Check size={14} /> : <Link2 size={14} />}
              <span>{copiedUrl ? 'Copied' : 'Share'}</span>
            </button>

            <button type="button" className="icon-btn" onClick={() => setDark(!dark)} title="Toggle dark mode">
              {dark ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </div>
      </header>

      <main className="app-main">
        {error && (
          <div className="verdict-box" style={{ borderLeftColor: 'var(--red)' }}>
            <strong>Failed to load data:</strong> {error}
          </div>
        )}

        {!manifest ? (
          <div className="loading-box">Loading explorer manifest…</div>
        ) : (
          <>
            {pinned.length > 0 && tab !== 'curation' && (
              <div className="pin-tray">
                <strong style={{ color: 'var(--ink2)' }}>Pinned ({pinned.length}):</strong>
                {pinned.map((id) => {
                  const pill = formatPinPill(id);
                  return (
                    <span key={id} className="pin-pill">
                      {pill.color && (
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: pill.color,
                            display: 'inline-block',
                            flexShrink: 0,
                          }}
                        />
                      )}
                      <span>{pill.text}</span>
                      <button type="button" onClick={() => togglePin(id)} aria-label={`Unpin ${id}`}>×</button>
                    </span>
                  );
                })}
                <button
                  type="button"
                  className="icon-btn"
                  style={{ marginLeft: 'auto', padding: '0.2rem 0.55rem' }}
                  onClick={() => setTab('curation')}
                >
                  Open Spec Diff &amp; Table →
                </button>
              </div>
            )}

            {tab === 'encoders' && (
              <EncoderAblationView
                manifest={manifest}
                cohort={cohort}
                activeEncoder={encoder}
                onSelectEncoder={handleSelectEncoder}
                pinned={pinned}
                togglePin={togglePin}
                showRawIds={showRawIds}
                dark={dark}
              />
            )}

            {tab === 'workbench' &&
              (cells ? (
                <PlotWorkbench
                  manifest={manifest}
                  encoder={encoder}
                  cells={cells}
                  cohort={cohort}
                  metric={metric}
                  filters={filters}
                  setFilters={setFilters}
                  pinned={pinned}
                  togglePin={togglePin}
                  showRawIds={showRawIds}
                  dark={dark}
                />
              ) : (
                <div className="loading-box">
                  Loading {activeSpec?.name ?? encoder} 504-cell two-stage grid…
                </div>
              ))}

            {tab === 'clinical' && (
              <ClinicalView
                manifest={manifest}
                encoder={encoder}
                cohort={cohort}
                showRawIds={showRawIds}
                dark={dark}
              />
            )}

            {tab === 'benchmarks' &&
              (cells ? (
                <SingleStageView
                  manifest={manifest}
                  encoder={encoder}
                  cells={cells}
                  cohort={cohort}
                  metric={metric}
                  pinned={pinned}
                  togglePin={togglePin}
                  showRawIds={showRawIds}
                  dark={dark}
                />
              ) : (
                <div className="loading-box">
                  Loading {activeSpec?.name ?? encoder} two-stage grid…
                </div>
              ))}

            {tab === 'curation' &&
              (cells ? (
                <CurationView
                  manifest={manifest}
                  encoder={encoder}
                  cells={cells}
                  cohort={cohort}
                  pinned={pinned}
                  setPinned={setPinned}
                  togglePin={togglePin}
                  showRawIds={showRawIds}
                  dark={dark}
                />
              ) : (
                <div className="loading-box">
                  Loading {activeSpec?.name ?? encoder} two-stage grid…
                </div>
              ))}
          </>
        )}

        <footer className="footer-note">
          <span>
            5 frozen encoders × 504 Stage-2 configs (2,520 total) · 25-fold outer CV on I-SPY 1 (n=200) · External NACT-Pilot (n=64).
          </span>
          <span>
            Toggle <strong>IDs</strong> in the header to cross-reference exact cell keys; use <strong>Share</strong> to copy an exact encoder &amp; filter URL.
          </span>
        </footer>
      </main>
    </div>
  );
}
