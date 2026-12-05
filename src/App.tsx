import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { Cohort, EncoderId, Manifest, StudyModel, TwoStageCell } from './types';
import { isEncoderId, loadCells, loadManifest, loadStudyModels } from './data/loader';
import { CompareView } from './views/CompareView';
import { DeepDiveView } from './views/DeepDiveView';
import { EncodersView } from './views/EncodersView';

type CleanTab = 'compare' | 'deepdive' | 'backbones';

function readCleanUrl(): { tab: CleanTab; cohort: Cohort; encoder: EncoderId } {
  const sp = new URLSearchParams(window.location.search);
  const t = sp.get('tab');
  const tab: CleanTab =
    t === 'deepdive' || t === 'clinical'
      ? 'deepdive'
      : t === 'backbones' || t === 'encoders'
      ? 'backbones'
      : 'compare';
  const cohort: Cohort = sp.get('cohort') === 'cv' ? 'cv' : 'nact';
  const enc = sp.get('enc');
  const encoder: EncoderId = isEncoderId(enc) ? enc : 'meddinov3';
  return { tab, cohort, encoder };
}

export function App() {
  const init = readCleanUrl();
  const [tab, setTab] = useState<CleanTab>(init.tab);
  const [cohort, setCohort] = useState<Cohort>(init.cohort);
  const [encoder, setEncoder] = useState<EncoderId>(init.encoder);
  const [dark, setDark] = useState(false);

  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [cellsByEnc, setCellsByEnc] = useState<Partial<Record<EncoderId, TwoStageCell[]>>>({});
  const [lastReadyEncoder, setLastReadyEncoder] = useState<EncoderId | null>(null);
  const [studyModels, setStudyModels] = useState<StudyModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    const sp = new URLSearchParams();
    sp.set('tab', tab);
    sp.set('cohort', cohort);
    if (encoder !== 'meddinov3') sp.set('enc', encoder);
    window.history.replaceState(null, '', `${window.location.pathname}?${sp.toString()}`);
  }, [tab, cohort, encoder]);

  useEffect(() => {
    loadManifest().then(setManifest).catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (tab !== 'compare') return;
    if (!cellsByEnc[encoder]) {
      loadCells(encoder)
        .then((rows) => setCellsByEnc((prev) => ({ ...prev, [encoder]: rows })))
        .catch((e) => setError(String(e)));
    }
    if (!studyModels) {
      loadStudyModels()
        .then(setStudyModels)
        .catch((e) => setError(String(e)));
    }
  }, [tab, encoder, cellsByEnc, studyModels]);

  useEffect(() => {
    if (cellsByEnc[encoder]) {
      setLastReadyEncoder(encoder);
    }
  }, [encoder, cellsByEnc]);

  const displayedEncoder = cellsByEnc[encoder] ? encoder : lastReadyEncoder;
  const activeCells = displayedEncoder ? cellsByEnc[displayedEncoder] ?? null : null;
  const loadingBackbone = Boolean(activeCells && !cellsByEnc[encoder]);

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <h1>MIDL Explorer</h1>
          </div>

          <nav className="tabs" aria-label="Views">
            <button type="button" className={`tab-btn ${tab === 'compare' ? 'active' : ''}`} onClick={() => setTab('compare')}>
              Compare
            </button>
            <button type="button" className={`tab-btn ${tab === 'deepdive' ? 'active' : ''}`} onClick={() => setTab('deepdive')}>
              Deep Dive
            </button>
            <button type="button" className={`tab-btn ${tab === 'backbones' ? 'active' : ''}`} onClick={() => setTab('backbones')}>
              Backbones
            </button>
          </nav>

          <div className="topbar-right">
            <div className="seg" role="group" aria-label="Cohort">
              <button type="button" className={cohort === 'nact' ? 'active' : ''} onClick={() => setCohort('nact')}>
                External NACT
              </button>
              <button type="button" className={cohort === 'cv' ? 'active' : ''} onClick={() => setCohort('cv')}>
                I-SPY 1 CV
              </button>
            </div>
            <button type="button" className="btn" onClick={() => setDark(!dark)} aria-label="Toggle theme">
              {dark ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </div>
      </header>

      <main className="page">
        {error && (
          <div className="panel" style={{ borderColor: 'var(--red)', color: 'var(--red)' }}>
            {error}
          </div>
        )}

        {!manifest ? (
          <div className="empty">Loading…</div>
        ) : tab === 'compare' ? (
          activeCells && studyModels && displayedEncoder ? (
            <CompareView
              manifest={manifest}
              encoder={encoder}
              dataEncoder={displayedEncoder}
              loadingBackbone={loadingBackbone}
              setEncoder={setEncoder}
              cells={activeCells}
              studyModels={studyModels}
              cohort={cohort}
              dark={dark}
            />
          ) : (
            <div className="empty">Loading model grid…</div>
          )
        ) : tab === 'deepdive' ? (
          <DeepDiveView
            manifest={manifest}
            encoder={encoder}
            setEncoder={setEncoder}
            cohort={cohort}
            dark={dark}
          />
        ) : (
          <EncodersView
            cohort={cohort}
            activeEncoder={encoder}
            onInspectEncoder={(enc) => {
              setEncoder(enc);
              setTab('compare');
            }}
            dark={dark}
          />
        )}
      </main>
    </div>
  );
}
