import * as echarts from 'echarts/core';
import {
  ScatterChart,
  BarChart,
  LineChart,
  CustomChart,
  HeatmapChart,
} from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  MarkLineComponent,
  MarkPointComponent,
  MarkAreaComponent,
  VisualMapComponent,
  DataZoomComponent,
  ToolboxComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  ScatterChart,
  BarChart,
  LineChart,
  CustomChart,
  HeatmapChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  MarkLineComponent,
  MarkPointComponent,
  MarkAreaComponent,
  VisualMapComponent,
  DataZoomComponent,
  ToolboxComponent,
  CanvasRenderer,
]);

export { echarts };

export interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  ink: string;
  ink2: string;
  muted: string;
  grid: string;
  axis: string;
  blue: string;
  green: string;
  orange: string;
  orangeDark: string;
  red: string;
  purple: string;
  teal: string;
  series: string[];
}

export const LIGHT_PALETTE: Palette = {
  bg: '#ffffff',
  surface: '#ffffff',
  surfaceAlt: '#f7f6f2',
  ink: '#0b0b0b',
  ink2: '#52514e',
  muted: '#898781',
  grid: '#e7e6df',
  axis: '#c3c2b7',
  blue: '#2a78d6',
  green: '#1baf7a',
  orange: '#eb6834',
  orangeDark: '#a63c09',
  red: '#be212a',
  purple: '#7c5cbf',
  teal: '#148f9c',
  series: ['#eb6834', '#2a78d6', '#1baf7a', '#a63c09', '#7c5cbf', '#148f9c', '#898781'],
};

export const DARK_PALETTE: Palette = {
  bg: '#161615',
  surface: '#1d1d1b',
  surfaceAlt: '#242421',
  ink: '#f0efec',
  ink2: '#c3c2b7',
  muted: '#8f8d86',
  grid: '#2d2d29',
  axis: '#4d4c46',
  blue: '#4d97f0',
  green: '#2cc48e',
  orange: '#f07c4e',
  orangeDark: '#fda483',
  red: '#ff635f',
  purple: '#a68be0',
  teal: '#3ab8c4',
  series: ['#f07c4e', '#4d97f0', '#2cc48e', '#fda483', '#a68be0', '#3ab8c4', '#8f8d86'],
};

export function getPalette(dark: boolean): Palette {
  return dark ? DARK_PALETTE : LIGHT_PALETTE;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export const METRIC_INFO: Record<
  string,
  { label: string; short: string; higherIsBetter: boolean; fmt: (v: number | null) => string; desc: string }
> = {
  Uno: {
    label: "Uno's IPCW C-index (5y)",
    short: "Uno's C",
    higherIsBetter: true,
    fmt: (v) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(3)),
    desc: 'Censoring-adjusted concordance index at 5-year horizon (higher is better; 0.50 = chance).',
  },
  C: {
    label: "Harrell's C-index",
    short: "Harrell's C",
    higherIsBetter: true,
    fmt: (v) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(3)),
    desc: 'Standard rank concordance across comparable patient pairs (higher is better).',
  },
  iAUC: {
    label: 'Integrated Time-Dependent AUC (1–5y)',
    short: 'iAUC (1–5y)',
    higherIsBetter: true,
    fmt: (v) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(3)),
    desc: 'Mean cumulative/dynamic ROC-AUC averaged over years 1, 2, 3, 4, and 5 (higher is better).',
  },
  IBS: {
    label: 'Integrated Brier Score',
    short: 'IBS',
    higherIsBetter: false,
    fmt: (v) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(4)),
    desc: 'Overall calibration & discrimination error over 0–5y (lower is better).',
  },
  pcr_AUC: {
    label: 'Auxiliary pCR AUC (I-SPY 1 CV)',
    short: 'CV pCR AUC',
    higherIsBetter: true,
    fmt: (v) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(3)),
    desc: 'Pathological complete response ROC-AUC on I-SPY 1 out-of-fold CV (only for MTL models).',
  },
  overfit_gap: {
    label: 'Train − Held-out C Gap',
    short: 'Train–Test Gap',
    higherIsBetter: false,
    fmt: (v) => (v == null || Number.isNaN(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(3)}`),
    desc: 'Difference between training concordance and held-out concordance (lower = less overfitting).',
  },
};

export function fmtP(p: number): string {
  if (p < 1e-4) return 'p < 0.0001';
  if (p < 0.001) return `p = ${p.toFixed(4)}`;
  return `p = ${p.toFixed(3)}`;
}

export function fmtParams(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 1 : 2)}k`;
  return String(Math.round(n));
}
