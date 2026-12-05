import { useEffect, useState } from 'react';
import { Check, Code2, Link2, Moon, Sun } from 'lucide-react';
import type { Cohort, FilterState, Manifest, MetricKey, TabId, TwoStageCell } from './types';
import {
  defaultFilters,
  loadCells,
  loadManifest,
  readUrlState,
  writeUrlState,
} from './data/loader';
import { METRIC_INFO } from './theme';
import { PlotWorkbench } from './views/PlotWorkbench';
import { ClinicalView } from './views/ClinicalView';
import { SingleStageView } from './views/SingleStageView';
import { CurationView } from './views/CurationView';

export function App() {
  const initial = readUrlState();
  const [tab, setTab] = useState<TabId>(initial.tab ?? 'workbench');
  const [cohort, setCohort] = useState<Cohort>(initial.cohort ?? 'nact'); // External NACT-Pilot default!
  const [metric, setMetric] = useState<MetricKey>(initial.metric ?? 'Uno');
  const [filters, setFilters] = useState<FilterState>(initial.filters ?? defaultFilters());
  const [pinned, setPinned] = useState<string[]>(
    initial.pinned ?? [
      'S1-H-MR__first_ftv__concat__W37',
      'S1-P-MR__first_ftv__gated__W73',
      'ref:pca_lin',
      'ref:e2e',
    ]
  );
  const [showRawIds, setShowRawIds] = useState(false);
  const [dark, setDark] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [cells, setCells] = useState<TwoStageCell[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    Promise.all([loadManifest(), loadCells()])
      .then(([m, c]) => {
        setManifest(m);
        setCells(c);
      })
      .catch((err) => setError(String(err)));
  }, []);

  useEffect(() => {
    writeUrlState({ tab, cohort, metric, pinned, filters });
  }, [tab, cohort, metric, pinned, filters]);

  const togglePin = (id: string) => {
    setPinned((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.slice(-5), id]));
  };

  const copyShareUrl = () => {
    navigator.clipboard?.writeText(window.location.href);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  return (
    <div>
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <h1>MIDL Results Explorer</h1>
            <span className="brand-sub">Breast DCE-MRI · Longitudinal Survival</span>
          </div>

          <nav className="nav-tabs" aria-label="Explorer views">
            <button type="button" className={`nav-tab ${tab === 'workbench' ? 'active' : ''}`} onClick={() => setTab('workbench')}>
              Plot Workbench
            </button>
            <button type="button" className={`nav-tab ${tab === 'clinical' ? 'active' : ''}`} onClick={() => setTab('clinical')}>
              Clinical & Mechanism
            </button>
            <button type="button" className={`nav-tab ${tab === 'benchmarks' ? 'active' : ''}`} onClick={() => setTab('benchmarks')}>
              Single-Stage & Probes
            </button>
            <button type="button" className={`nav-tab ${tab === 'curation' ? 'active' : ''}`} onClick={() => setTab('curation')}>
              Paper Curation
              {pinned.length > 0 && <span className="tab-badge">{pinned.length}</span>}
            </button>
          </nav>

          <div className="header-actions">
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

            <button type="button" className="icon-btn" onClick={copyShareUrl} title="Copy shareable link with current filters & pinned models">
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

        {!manifest || !cells ? (
          <div className="loading-box">Loading manifest & 504-cell two-stage grid (~135 KB)…</div>
        ) : (
          <>
            {pinned.length > 0 && tab !== 'curation' && (
              <div className="pin-tray">
                <strong style={{ color: 'var(--ink2)' }}>Pinned ({pinned.length}):</strong>
                {pinned.map((id) => (
                  <span key={id} className="pin-pill">
                    <span>{id.replace(/^ref:/, '').replace(/^study:/, '')}</span>
                    <button type="button" onClick={() => togglePin(id)} aria-label={`Unpin ${id}`}>×</button>
                  </span>
                ))}
                <button
                  type="button"
                  className="icon-btn"
                  style={{ marginLeft: 'auto', padding: '0.2rem 0.55rem' }}
                  onClick={() => setTab('curation')}
                >
                  Open Spec Diff & Table →
                </button>
              </div>
            )}

            {tab === 'workbench' && (
              <PlotWorkbench
                manifest={manifest}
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
            )}

            {tab === 'clinical' && (
              <ClinicalView
                manifest={manifest}
                cohort={cohort}
                showRawIds={showRawIds}
                dark={dark}
              />
            )}

            {tab === 'benchmarks' && (
              <SingleStageView
                cells={cells}
                cohort={cohort}
                metric={metric}
                pinned={pinned}
                togglePin={togglePin}
                showRawIds={showRawIds}
                dark={dark}
              />
            )}

            {tab === 'curation' && (
              <CurationView
                manifest={manifest}
                cells={cells}
                cohort={cohort}
                pinned={pinned}
                setPinned={setPinned}
                togglePin={togglePin}
                showRawIds={showRawIds}
                dark={dark}
              />
            )}
          </>
        )}

        <footer className="footer-note">
          <span>
            25-fold outer CV on I-SPY 1 (n=200) · External evaluation on NACT-Pilot (n=64) · Static partitioned slices loaded on demand.
          </span>
          <span>
            Toggle <strong>IDs</strong> in the header to cross-reference exact cell keys; use <strong>Share</strong> to copy an exact filter URL.
          </span>
        </footer>
      </main>
    </div>
  );
}
