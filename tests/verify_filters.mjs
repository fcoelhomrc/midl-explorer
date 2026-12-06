import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME_BIN = process.env.CHROME_BIN || '/etc/profiles/per-user/felipe/bin/google-chrome';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const det = msg.params?.exceptionDetails;
        this.pageErrors.push(det?.exception?.description || det?.text || 'Uncaught exception');
      }
    });
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 1400,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitForCondition(cdp, jsExpr, label, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await cdp.eval(jsExpr);
    if (val) return val;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function snapshotState(cdp) {
  // Wait for ECharts bar-grow animation to settle (two identical frames)
  let prevUrl = null;
  let raw = null;
  const deadline = Date.now() + 1800;
  while (Date.now() < deadline) {
    await sleep(180);
    raw = await cdp.eval(`(() => {
      const stat = document.querySelector('.stat-strip')?.innerText?.replace(/\\s+/g, ' ').trim() || '';
      const canvas = document.querySelector('.chart-shell canvas');
      let canvasDataUrl = null;
      let canvasSize = null;
      if (canvas) {
        canvasSize = [canvas.width, canvas.height];
        try { canvasDataUrl = canvas.toDataURL('image/png'); } catch {}
      }
      const noticeEl = document.querySelector('.chart-notice');
      const noticeText = noticeEl ? noticeEl.innerText.replace(/\\s+/g, ' ').trim() : null;
      const resetBtn = noticeEl ? Boolean(noticeEl.querySelector('button')) : false;
      const panels = Array.from(document.querySelectorAll('.panel'));
      const summaryPanel = panels.find((p) => p.querySelector('.panel-title')?.textContent?.includes('Group Summary'));
      const summaryHeaders = summaryPanel
        ? Array.from(summaryPanel.querySelectorAll('table.tbl thead th')).map((th) => th.textContent.trim())
        : [];
      const summaryRows = summaryPanel
        ? Array.from(summaryPanel.querySelectorAll('table.tbl tbody tr')).map((tr) =>
            Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim())
          )
        : [];
      const updating = Boolean(document.querySelector('.updating-pill'));
      return { stat, hasCanvas: Boolean(canvas), canvasSize, canvasDataUrl, noticeText, resetBtn, summaryHeaders, summaryRows, updating };
    })()`);
    if (!raw.hasCanvas) break;
    if (prevUrl !== null && raw.canvasDataUrl === prevUrl) break;
    prevUrl = raw.canvasDataUrl;
  }
  const canvasHash = raw.canvasDataUrl
    ? crypto.createHash('sha256').update(raw.canvasDataUrl).digest('hex').slice(0, 12)
    : null;
  return { ...raw, canvasHash, canvasDataUrl: undefined };
}

async function clickButtonByText(cdp, text, scopeSelector = 'body') {
  const clicked = await cdp.eval(`(() => {
    const scope = document.querySelector(${JSON.stringify(scopeSelector)});
    if (!scope) return false;
    const btns = Array.from(scope.querySelectorAll('button'));
    const match = btns.find((b) => b.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(text)});
    if (!match) return false;
    match.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`Button not found: "${text}" in ${scopeSelector}`);
}

async function selectMetric(cdp, value) {
  const ok = await cdp.eval(`(() => {
    const sel = document.querySelector('select[aria-label="Metric"]');
    if (!sel) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, ${JSON.stringify(value)});
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`Metric select not found for value=${value}`);
}

async function run() {
  const previewPort = await getFreePort();
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'midl-explorer-cdp-'));

  const previewProc = spawn(
    path.join(ROOT, 'node_modules/.bin/vite'),
    ['preview', '--host', '127.0.0.1', '--port', String(previewPort), '--strictPort'],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const chromeProc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const failures = [];
  const check = (name, cond, detail) => {
    const status = cond ? 'PASS' : 'FAIL';
    console.log(`[${status}] ${name}${detail ? ` — ${detail}` : ''}`);
    if (!cond) failures.push(`${name}: ${detail}`);
  };

  let cdp;
  try {
    await waitForHttp(`http://127.0.0.1:${previewPort}/`);
    const listRes = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`);
    const targets = await listRes.json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    assert(pageTarget?.webSocketDebuggerUrl, 'No Chrome page target found');

    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${previewPort}/` });
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('.stat-strip') && document.querySelector('.chart-shell canvas'))`,
      'initial CompareView render'
    );

    // 1. Click Survival Losses and open Filters
    await clickButtonByText(cdp, 'Survival Losses');
    await clickButtonByText(cdp, 'Filters');
    const sDefault = await snapshotState(cdp);
    console.log('--- Scenario 1: Survival Losses default (MedDINOv3, With Volume, All, Uno, NACT) ---');
    console.log('  stat:', sDefault.stat);
    console.log('  canvas:', sDefault.hasCanvas, sDefault.canvasHash, 'notice:', sDefault.noticeText);
    console.log('  summaryRows:', sDefault.summaryRows.length, 'first 3:', JSON.stringify(sDefault.summaryRows.slice(0, 3)));

    const lossLabels = new Set(sDefault.summaryRows.map((r) => r[0]));
    check(
      'Default renders Survival Losses canvas without notice',
      sDefault.hasCanvas && !sDefault.noticeText,
      `hasCanvas=${sDefault.hasCanvas}, notice=${sDefault.noticeText}`
    );
    check(
      'Default stat-strip shows 153 survival-loss runs (9 losses × (16 contrastive + 1 CF-CTRL))',
      /\b153\b/.test(sDefault.stat),
      `stat="${sDefault.stat}"`
    );
    check(
      'Default Group Summary groups by Survival Loss (9 losses, 18 rows Contrastive + PCA-8)',
      sDefault.summaryRows.length === 18 &&
        sDefault.summaryHeaders[0] === 'Survival Loss' &&
        sDefault.summaryHeaders[1] === 'Branch' &&
        lossLabels.size === 9 &&
        lossLabels.has('Pairwise Ranking') &&
        lossLabels.has('MTLR') &&
        lossLabels.has('Bin Softmax (PMF)'),
      `rows=${sDefault.summaryRows.length}, headers=${JSON.stringify(sDefault.summaryHeaders.slice(0, 2))}, groups=${JSON.stringify([...lossLabels])}`
    );

    // 1b. Independent raw-CSV numerical fidelity check for all 18 rows (N, NACT Median, NACT Best, CV Median)
    const csvLines = fs.readFileSync(path.join(ROOT, 'public/data/study/models.csv'), 'utf8').trim().split('\n');
    const csvHdr = csvLines[0].split(',');
    const csvRows = csvLines.slice(1).map((line) => {
      const cols = line.split(',');
      return Object.fromEntries(csvHdr.map((h, idx) => [h, cols[idx]]));
    });
    const lossMap = {
      'S-PMF': 'Bin Softmax (PMF)',
      'S-DH': 'DeepHit',
      'S-MTLR': 'MTLR',
      'S-WEIB': 'Weibull',
      'S-DT': 'Discrete-Time Hazard',
      'S-RIDGE': 'Ridge Cox',
      'S-ENET': 'Elastic-Net Cox',
      'S-RANK': 'Pairwise Ranking',
      'S-GBM': 'Boosted Cox Trees',
    };
    const medianOf = (arr) => {
      const s = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };
    const renderedByKey = new Map(sDefault.summaryRows.map((r) => [`${r[0]}||${r[1]}`, r]));
    const mismatches = [];
    for (const [code, label] of Object.entries(lossMap)) {
      const cfRows = csvRows.filter(
        (r) => r.cap === '10k' && r.family === 'probe' && r.head === code && r.branch_family === 'Contrastive'
      );
      const ctrlRows = cfRows.filter((r) => r.model.includes('CF-CTRL'));
      const trainedRows = cfRows.filter((r) => !r.model.includes('CF-CTRL'));
      for (const [branchLbl, subset] of [
        ['PCA-8 (CF-CTRL)', ctrlRows],
        ['Contrastive', trainedRows],
      ]) {
        const rendered = renderedByKey.get(`${label}||${branchLbl}`);
        if (!rendered) {
          mismatches.push(`missing ${label}||${branchLbl}`);
          continue;
        }
        const nactVals = subset.map((r) => Number(r.nact_Uno));
        const cvVals = subset.map((r) => Number(r.cv_Uno));
        const expN = subset.length;
        const expNactMed = medianOf(nactVals).toFixed(3);
        const expNactBest = Math.max(...nactVals).toFixed(3);
        const expCvMed = medianOf(cvVals).toFixed(3);
        const gotN = Number(rendered[2]);
        const gotNactMed = rendered[3].split(' ')[0];
        const gotNactBest = rendered[4];
        const gotCvMed = rendered[6];
        if (gotN !== expN || gotNactMed !== expNactMed || gotNactBest !== expNactBest || gotCvMed !== expCvMed) {
          mismatches.push(
            `${label} ${branchLbl}: got(N=${gotN}, nactMed=${gotNactMed}, best=${gotNactBest}, cvMed=${gotCvMed}) vs exp(N=${expN}, nactMed=${expNactMed}, best=${expNactBest}, cvMed=${expCvMed})`
          );
        }
      }
    }
    check(
      'All 18 Survival Loss summary rows match raw study/models.csv recomputation (PCA-8 N=1 CF-CTRL, Contrastive N=16)',
      mismatches.length === 0,
      mismatches.length ? mismatches.join('; ') : '18/18 exact matches'
    );

    // 1c. Stage-1 Branch family selector on Survival Losses (First+Last 36, Recurrent 126, All 315)
    await clickButtonByText(cdp, 'First+Last (36)');
    const sGatedLoss = await snapshotState(cdp);
    check(
      'Survival Losses branch -> First+Last (36) updates canvas and shows 36 runs (18 summary rows)',
      sGatedLoss.hasCanvas &&
        sGatedLoss.canvasHash !== sDefault.canvasHash &&
        /\b36\b/.test(sGatedLoss.stat) &&
        sGatedLoss.summaryRows.length === 18,
      `stat="${sGatedLoss.stat}", rows=${sGatedLoss.summaryRows.length}, hash=${sGatedLoss.canvasHash}`
    );

    await clickButtonByText(cdp, 'Recurrent (126)');
    const sSeqLoss = await snapshotState(cdp);
    check(
      'Survival Losses branch -> Recurrent (126) updates canvas and shows 126 runs (18 summary rows)',
      sSeqLoss.hasCanvas &&
        sSeqLoss.canvasHash !== sGatedLoss.canvasHash &&
        /\b126\b/.test(sSeqLoss.stat) &&
        sSeqLoss.summaryRows.length === 18,
      `stat="${sSeqLoss.stat}", rows=${sSeqLoss.summaryRows.length}, hash=${sSeqLoss.canvasHash}`
    );

    await clickButtonByText(cdp, 'All Branches (315)');
    const sAllLoss = await snapshotState(cdp);
    check(
      'Survival Losses branch -> All Branches (315) updates canvas and shows all 315 runs (36 summary rows)',
      sAllLoss.hasCanvas &&
        sAllLoss.canvasHash !== sSeqLoss.canvasHash &&
        /\b315\b/.test(sAllLoss.stat) &&
        sAllLoss.summaryRows.length === 36,
      `stat="${sAllLoss.stat}", rows=${sAllLoss.summaryRows.length}, hash=${sAllLoss.canvasHash}`
    );

    await clickButtonByText(cdp, 'Contrastive (153)');
    const sBackContrastive = await snapshotState(cdp);
    check(
      'Survival Losses branch back to Contrastive (153) restores default canvas',
      sBackContrastive.hasCanvas && sBackContrastive.canvasHash === sDefault.canvasHash,
      `hash=${sBackContrastive.canvasHash}, expected=${sDefault.canvasHash}`
    );

    // 2. Cohort toggle (External NACT <-> I-SPY 1 CV)
    await clickButtonByText(cdp, 'I-SPY 1 CV', '.topbar');
    const sCv = await snapshotState(cdp);
    console.log('--- Scenario 2: Cohort toggle -> I-SPY 1 CV ---');
    console.log('  canvas:', sCv.hasCanvas, sCv.canvasHash, 'vs NACT:', sDefault.canvasHash);
    check(
      'Cohort toggle updates Survival Losses chart canvas',
      sCv.hasCanvas && sCv.canvasHash !== sDefault.canvasHash,
      `nact=${sDefault.canvasHash}, cv=${sCv.canvasHash}`
    );
    await clickButtonByText(cdp, 'External NACT', '.topbar');
    const sNactBack = await snapshotState(cdp);
    check(
      'Cohort toggle back to External NACT restores NACT chart',
      sNactBack.hasCanvas && sNactBack.canvasHash === sDefault.canvasHash,
      `nactBack=${sNactBack.canvasHash}, orig=${sDefault.canvasHash}`
    );

    // 3. Metric toggles (Uno -> Harrell's C -> IBS -> CV pCR AUC)
    await selectMetric(cdp, 'C');
    const sC = await snapshotState(cdp);
    await selectMetric(cdp, 'IBS');
    const sIbs = await snapshotState(cdp);
    console.log('--- Scenario 3: Metric toggles (Harrell C, IBS, CV pCR AUC) ---');
    console.log('  C hash:', sC.canvasHash, 'IBS hash:', sIbs.canvasHash);
    check(
      'Metric Uno -> Harrell C updates canvas',
      sC.hasCanvas && sC.canvasHash !== sDefault.canvasHash,
      `uno=${sDefault.canvasHash}, c=${sC.canvasHash}`
    );
    check(
      'Metric Harrell C -> IBS updates canvas',
      sIbs.hasCanvas && sIbs.canvasHash !== sC.canvasHash,
      `c=${sC.canvasHash}, ibs=${sIbs.canvasHash}`
    );

    await selectMetric(cdp, 'pcr_AUC');
    const sPcr = await snapshotState(cdp);
    console.log('  pcr_AUC:', { hasCanvas: sPcr.hasCanvas, notice: sPcr.noticeText, stat: sPcr.stat, summaryRows: sPcr.summaryRows.length });
    check(
      'Metric CV pCR AUC shows explicit inapplicable notice instead of empty canvas',
      !sPcr.hasCanvas && Boolean(sPcr.noticeText) && /pCR/i.test(sPcr.noticeText) && sPcr.resetBtn,
      `hasCanvas=${sPcr.hasCanvas}, notice=${sPcr.noticeText}`
    );

    // Click reset button to restore valid Survival Losses view
    if (sPcr.resetBtn) {
      await clickButtonByText(cdp, 'Show available 9-loss runs', '.chart-notice');
    } else {
      await selectMetric(cdp, 'Uno');
    }
    const sAfterPcrReset = await snapshotState(cdp);
    check(
      'Reset from CV pCR AUC restores 9-loss Uno chart',
      sAfterPcrReset.hasCanvas && sAfterPcrReset.canvasHash === sDefault.canvasHash,
      `hash=${sAfterPcrReset.canvasHash}, expected=${sDefault.canvasHash}`
    );

    // 4. Volume filter -> Without Volume
    await clickButtonByText(cdp, 'Without Volume', '.drawer');
    const sNoVol = await snapshotState(cdp);
    console.log('--- Scenario 4: Volume -> Without Volume ---');
    console.log('  noVol:', { hasCanvas: sNoVol.hasCanvas, canvasHash: sNoVol.canvasHash, notice: sNoVol.noticeText, stat: sNoVol.stat, summaryRows: sNoVol.summaryRows.length });
    check(
      'Without Volume shows explicit inapplicable notice and 0 summary rows',
      !sNoVol.hasCanvas && Boolean(sNoVol.noticeText) && /Without Volume/i.test(sNoVol.noticeText) && sNoVol.summaryRows.length === 0,
      `hasCanvas=${sNoVol.hasCanvas}, hashSameAsDefault=${sNoVol.canvasHash === sDefault.canvasHash}, notice=${sNoVol.noticeText}, rows=${sNoVol.summaryRows.length}`
    );
    if (sNoVol.resetBtn) {
      await clickButtonByText(cdp, 'Show available 9-loss runs', '.chart-notice');
    } else {
      await clickButtonByText(cdp, 'With Volume', '.drawer');
    }
    const sAfterVolReset = await snapshotState(cdp);
    check(
      'Reset button from Without Volume restores 9-loss chart',
      sAfterVolReset.hasCanvas && sAfterVolReset.canvasHash === sDefault.canvasHash && sAfterVolReset.summaryRows.length === 18,
      `hasCanvas=${sAfterVolReset.hasCanvas}, rows=${sAfterVolReset.summaryRows.length}`
    );

    // 5. Pipeline filter -> Two-Stage · MLP, Single-Stage, Two-Stage · Linear Probe
    await clickButtonByText(cdp, 'Two-Stage · MLP', '.drawer');
    const sMlp = await snapshotState(cdp);
    console.log('--- Scenario 5: Pipeline -> Two-Stage · MLP / Single-Stage / Two-Stage · Linear Probe ---');
    console.log('  MLP:', { hasCanvas: sMlp.hasCanvas, canvasHash: sMlp.canvasHash, notice: sMlp.noticeText, rows: sMlp.summaryRows.length });
    check(
      'Pipeline Two-Stage · MLP shows inapplicable notice (0 bars)',
      !sMlp.hasCanvas && Boolean(sMlp.noticeText) && /Two-Stage · MLP/.test(sMlp.noticeText) && sMlp.summaryRows.length === 0,
      `hasCanvas=${sMlp.hasCanvas}, hashSameAsDefault=${sMlp.canvasHash === sDefault.canvasHash}, notice=${sMlp.noticeText}`
    );

    await clickButtonByText(cdp, 'Single-Stage', '.drawer');
    const sSingle = await snapshotState(cdp);
    console.log('  Single-Stage:', { hasCanvas: sSingle.hasCanvas, canvasHash: sSingle.canvasHash, notice: sSingle.noticeText, rows: sSingle.summaryRows.length });
    check(
      'Pipeline Single-Stage shows inapplicable notice (0 bars)',
      !sSingle.hasCanvas && Boolean(sSingle.noticeText) && /Single-Stage/.test(sSingle.noticeText) && sSingle.summaryRows.length === 0,
      `hasCanvas=${sSingle.hasCanvas}, hashSameAsDefault=${sSingle.canvasHash === sDefault.canvasHash}, notice=${sSingle.noticeText}`
    );

    await clickButtonByText(cdp, 'Two-Stage · Linear Probe', '.drawer');
    const sDirect = await snapshotState(cdp);
    console.log('  Two-Stage · Linear Probe:', { hasCanvas: sDirect.hasCanvas, canvasHash: sDirect.canvasHash, rows: sDirect.summaryRows.length });
    check(
      'Pipeline Two-Stage · Linear Probe shows all 9 survival losses',
      sDirect.hasCanvas && sDirect.canvasHash === sDefault.canvasHash && sDirect.summaryRows.length === 18,
      `hasCanvas=${sDirect.hasCanvas}, hashMatch=${sDirect.canvasHash === sDefault.canvasHash}, rows=${sDirect.summaryRows.length}`
    );

    // Reset Pipeline to All for Backbone test
    await clickButtonByText(cdp, 'All', '.drawer');

    // 6. Backbone filter -> OmniRad-Base (on Survival Losses AND Longitudinal MRI)
    await clickButtonByText(cdp, 'OmniRad-Base', '.drawer');
    await waitForCondition(
      cdp,
      `!document.querySelector('.updating-pill') && document.querySelector('.stat-strip')?.innerText?.includes('OmniRad-Base')`,
      'OmniRad-Base load'
    );
    const sOmniLoss = await snapshotState(cdp);
    console.log('--- Scenario 6a: Backbone -> OmniRad-Base on Survival Losses ---');
    console.log('  OmniRad Survival Losses:', { hasCanvas: sOmniLoss.hasCanvas, canvasHash: sOmniLoss.canvasHash, notice: sOmniLoss.noticeText, stat: sOmniLoss.stat, rows: sOmniLoss.summaryRows.length });
    check(
      'Backbone OmniRad-Base on Survival Losses shows inapplicable notice (no MedDINOv3 leakage)',
      !sOmniLoss.hasCanvas && Boolean(sOmniLoss.noticeText) && /OmniRad-Base/.test(sOmniLoss.noticeText) && sOmniLoss.summaryRows.length === 0,
      `hasCanvas=${sOmniLoss.hasCanvas}, hashSameAsDefault=${sOmniLoss.canvasHash === sDefault.canvasHash}, notice=${sOmniLoss.noticeText}`
    );

    await clickButtonByText(cdp, 'Show available 9-loss runs', '.chart-notice');
    await waitForCondition(
      cdp,
      `!document.querySelector('.updating-pill') && document.querySelector('.stat-strip')?.innerText?.includes('MedDINOv3')`,
      'reset back to MedDINOv3'
    );
    const sBackToMed = await snapshotState(cdp);
    check(
      'Reset button from OmniRad-Base restores MedDINOv3 9-loss chart',
      sBackToMed.hasCanvas && sBackToMed.canvasHash === sDefault.canvasHash && sBackToMed.summaryRows.length === 18,
      `hasCanvas=${sBackToMed.hasCanvas}, hashMatch=${sBackToMed.canvasHash === sDefault.canvasHash}, rows=${sBackToMed.summaryRows.length}`
    );

    await clickButtonByText(cdp, 'OmniRad-Base', '.drawer');
    await waitForCondition(
      cdp,
      `!document.querySelector('.updating-pill') && document.querySelector('.stat-strip')?.innerText?.includes('OmniRad-Base')`,
      'OmniRad-Base reload'
    );
    await clickButtonByText(cdp, 'Longitudinal MRI');
    const sOmniLong = await snapshotState(cdp);
    const omniRegimes = new Set(sOmniLong.summaryRows.map((r) => r[1]));
    const omniGroups = new Set(sOmniLong.summaryRows.map((r) => r[0]));
    console.log('--- Scenario 6b: Backbone -> OmniRad-Base on Longitudinal MRI ---');
    console.log('  stat:', sOmniLong.stat, 'rows:', JSON.stringify(sOmniLong.summaryRows));
    check(
      'Backbone OmniRad-Base on Longitudinal MRI has 0 MedDINOv3 study-model leakage',
      sOmniLong.hasCanvas &&
        /\b252\b/.test(sOmniLong.stat) &&
        omniRegimes.size === 1 &&
        omniRegimes.has('Two-Stage · MLP') &&
        !omniGroups.has('First + Last Scan') &&
        !omniGroups.has('Recurrent'),
      `stat="${sOmniLong.stat}", regimes=${JSON.stringify([...omniRegimes])}, groups=${JSON.stringify([...omniGroups])}`
    );

    // 6c. Verify cf208 reclassification on MedDINOv3 Longitudinal MRI (Single-Stage has 0 Contrastive runs; 96 total)
    await clickButtonByText(cdp, 'MedDINOv3', '.drawer');
    await waitForCondition(
      cdp,
      `!document.querySelector('.updating-pill') && document.querySelector('.stat-strip')?.innerText?.includes('MedDINOv3')`,
      'MedDINOv3 reload'
    );
    await clickButtonByText(cdp, 'Single-Stage', '.drawer');
    const sMedSingle = await snapshotState(cdp);
    const singleGroups = new Set(sMedSingle.summaryRows.map((r) => r[0]));
    check(
      'cf208 reclassified out of Single-Stage: MedDINOv3 Single-Stage has 96 runs (First+Last & Recurrent only, 0 Contrastive)',
      sMedSingle.hasCanvas &&
        /\b96\b/.test(sMedSingle.stat) &&
        !singleGroups.has('Contrastive') &&
        !singleGroups.has('PCA-8') &&
        singleGroups.has('First + Last Scan') &&
        singleGroups.has('Recurrent'),
      `stat="${sMedSingle.stat}", groups=${JSON.stringify([...singleGroups])}`
    );

    // 6d. Verify Prediction Head + Two-Stage · Linear Probe explains why Survival + pCR (MTL) is N/A and offers 1-click switch
    await clickButtonByText(cdp, 'Prediction Head');
    await clickButtonByText(cdp, 'Two-Stage · Linear Probe', '.drawer');
    const sDirectHead = await snapshotState(cdp);
    const directBanner = await cdp.eval(`document.querySelector('.chart-banner')?.innerText?.replace(/\\s+/g, ' ').trim() || null`);
    check(
      'Prediction Head + Two-Stage · Linear Probe displays Survival-Only-by-design explanation banner',
      sDirectHead.hasCanvas &&
        /\b315\b/.test(sDirectHead.stat) &&
        Boolean(directBanner) &&
        /Survival-Only by design/i.test(directBanner),
      `stat="${sDirectHead.stat}", banner="${directBanner}"`
    );
    await clickButtonByText(cdp, 'Compare on Two-Stage · MLP', '.chart-banner');
    const sMlpHead = await snapshotState(cdp);
    const mlpHeadGroups = new Set(sMlpHead.summaryRows.map((r) => r[0]));
    check(
      'One-click switch from Two-Stage · Linear Probe to Two-Stage · MLP shows both Survival Only and Survival + pCR (MTL)',
      sMlpHead.hasCanvas && mlpHeadGroups.has('Survival Only') && mlpHeadGroups.has('Survival + pCR (MTL)'),
      `groups=${JSON.stringify([...mlpHeadGroups])}`
    );

    // 7. Zero console or page errors
    check(
      'Zero console errors and zero uncaught page errors',
      cdp.consoleErrors.length === 0 && cdp.pageErrors.length === 0,
      `consoleErrors=${JSON.stringify(cdp.consoleErrors)}, pageErrors=${JSON.stringify(cdp.pageErrors)}`
    );

    if (failures.length > 0) {
      console.error(`\nFAILED (${failures.length} checks):\n- ${failures.join('\n- ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nALL CHECKS PASSED.');
    }
  } finally {
    if (cdp) cdp.close();
    const waitExit = (proc) =>
      new Promise((resolve) => {
        if (proc.exitCode !== null || proc.killed) return resolve();
        proc.once('exit', resolve);
        proc.kill('SIGTERM');
        setTimeout(resolve, 1500);
      });
    await Promise.all([waitExit(chromeProc), waitExit(previewProc)]);
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
