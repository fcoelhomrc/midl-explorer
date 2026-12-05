interface BoxSpec {
  head: string;
  sub: string;
  tint: 'neutral' | 'orange' | 'blue' | 'green';
}

interface FlowDiagramProps {
  title: string;
  accent: string;
  boxes: BoxSpec[];
  dark: boolean;
}

export function FlowDiagram({ title, accent, boxes, dark }: FlowDiagramProps) {
  const bw = 172;
  const bh = 62;
  const gap = 24;
  const pad = 12;
  const n = boxes.length;
  const w = pad * 2 + n * bw + (n - 1) * gap;
  const h = bh + 44;
  const y0 = 26;
  const markerId = `arr-${title.replace(/[^a-zA-Z0-9]/g, '').slice(0, 14)}`;

  const fills: Record<BoxSpec['tint'], string> = dark
    ? {
        neutral: '#242421',
        orange: '#36231a',
        blue: '#1c2838',
        green: '#1a2f26',
      }
    : {
        neutral: '#f7f6f2',
        orange: '#fff1eb',
        blue: '#eef5fc',
        green: '#eaf7f1',
      };

  const ink = dark ? '#f0efec' : '#0b0b0b';
  const ink2 = dark ? '#c3c2b7' : '#52514e';
  const axis = dark ? '#4d4c46' : '#c3c2b7';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${w} ${h}`}
      style={{
        maxWidth: '100%',
        height: 'auto',
        display: 'block',
        margin: '0.45rem 0',
        fontFamily: 'Inter, system-ui, sans-serif',
      }}
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0,1 L9,5 L0,9 z" fill={ink2} />
        </marker>
      </defs>
      <text x={pad} y={16} fontSize={11.5} fontWeight={600} fill={ink}>
        {title}
      </text>
      {boxes.map((b, i) => {
        const x = pad + i * (bw + gap);
        const stroke = i === 1 || i === n - 1 ? accent : axis;
        const lines = b.sub.split('\n');
        return (
          <g key={b.head + i}>
            <rect
              x={x}
              y={y0}
              width={bw}
              height={bh}
              rx={7}
              fill={fills[b.tint]}
              stroke={stroke}
              strokeWidth={1.3}
            />
            <text
              x={x + bw / 2}
              y={y0 + 23}
              textAnchor="middle"
              fontSize={11}
              fontWeight={600}
              fill={ink}
            >
              {b.head}
            </text>
            {lines.map((line, li) => (
              <text
                key={li}
                x={x + bw / 2}
                y={y0 + 39 + li * 13}
                textAnchor="middle"
                fontSize={9.4}
                fill={ink2}
              >
                {line}
              </text>
            ))}
            {i < n - 1 && (
              <line
                x1={x + bw + 2}
                y1={y0 + bh / 2}
                x2={x + bw + gap - 3}
                y2={y0 + bh / 2}
                stroke={ink2}
                strokeWidth={1.35}
                markerEnd={`url(#${markerId})`}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}
