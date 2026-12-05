import { useEffect, useRef } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts/core';
import { echarts } from '../theme';
import { Download } from 'lucide-react';

interface EChartProps {
  option: EChartsCoreOption;
  height?: number;
  dark?: boolean;
  onPointClick?: (params: unknown) => void;
  exportName?: string;
}

export function EChart({ option, height = 380, dark = false, onPointClick, exportName }: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = instance;

    const ro = new ResizeObserver(() => {
      instance.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, { notMerge: true, lazyUpdate: false });
  }, [option, dark]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !onPointClick) return;
    const handler = (params: unknown) => onPointClick(params);
    chart.on('click', handler);
    return () => {
      chart.off('click', handler);
    };
  }, [onPointClick]);

  const handleExport = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const url = chart.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: dark ? '#1d1d1b' : '#ffffff',
    });
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exportName ?? 'midl-figure'}.png`;
    a.click();
  };

  return (
    <div className="chart-shell">
      {exportName && (
        <button
          type="button"
          className="chart-export-btn"
          onClick={handleExport}
          title="Download 2× PNG for paper / slides"
        >
          <Download size={13} />
          <span>PNG</span>
        </button>
      )}
      <div ref={containerRef} style={{ width: '100%', height }} />
    </div>
  );
}
