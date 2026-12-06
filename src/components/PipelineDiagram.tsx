import { Fragment } from 'react';

export type PipelineBlockId = 'backbone' | 'longitudinal' | 'inputs' | 'fusion' | 'head';

interface PipelineDiagramProps {
  activeBlock: PipelineBlockId | null;
  backboneName: string;
  onSelectBlock: (block: PipelineBlockId) => void;
}

interface BlockSpec {
  id: PipelineBlockId;
  step: string;
  title: string;
  sub: string;
  meta: string;
}

export function PipelineDiagram({ activeBlock, backboneName, onSelectBlock }: PipelineDiagramProps) {
  const blocks: BlockSpec[] = [
    {
      id: 'backbone',
      step: '1',
      title: 'Backbone',
      sub: 'Frozen ViT',
      meta: `${backboneName} · 5 models`,
    },
    {
      id: 'longitudinal',
      step: '2',
      title: 'Longitudinal MRI',
      sub: 'Aggregates visits',
      meta: 'Contrastive · PCA-8 · First+Last · Recurrent',
    },
    {
      id: 'inputs',
      step: '3',
      title: 'Inputs',
      sub: 'To fusion',
      meta: 'Clinical · Volume · MRI dim',
    },
    {
      id: 'fusion',
      step: '4',
      title: 'Multimodal Fusion',
      sub: 'Combines modalities',
      meta: 'Linear Probe · Concat MLP · Gated MLP · Joint',
    },
    {
      id: 'head',
      step: '5',
      title: 'Prediction Head',
      sub: 'Objective',
      meta: 'Survival · +pCR MTL · Loss',
    },
  ];

  return (
    <section className="arch-strip" aria-label="Pipeline architecture">
      <div className="arch-flow">
        {blocks.map((b, idx) => (
          <Fragment key={b.id}>
            <button
              type="button"
              className={`arch-node ${activeBlock === b.id ? 'active' : ''}`}
              aria-pressed={activeBlock === b.id}
              onClick={() => onSelectBlock(b.id)}
            >
              <div className="arch-node-head">
                <span className="arch-step">{b.step}</span>
                <span className="arch-title">{b.title}</span>
              </div>
              <span className="arch-sub">{b.sub}</span>
              <span className="arch-meta">{b.meta}</span>
            </button>
            {idx < blocks.length - 1 && (
              <span className="arch-arrow" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path
                    d="M2.5 7h8.5m0 0L7.5 3.5M11 7l-3.5 3.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            )}
          </Fragment>
        ))}
      </div>

      <div className="arch-split">
        <span className="arch-split-item">
          <span className="dot" style={{ background: 'var(--teal)', marginRight: 0 }} />
          <strong>Two-Stage · Linear Probe:</strong>
          <span>freeze blocks 1–2, fit classical linear/tree survival probe on [Clinical + MRI] (no MLP, survival only)</span>
        </span>
        <span className="arch-split-item">
          <span className="dot" style={{ background: 'var(--orange)', marginRight: 0 }} />
          <strong>Two-Stage · MLP:</strong>
          <span>freeze blocks 1–2, train MLP fusion + Cox/pCR head (blocks 4–5)</span>
        </span>
        <span className="arch-split-item">
          <span className="dot" style={{ background: 'var(--blue)', marginRight: 0 }} />
          <strong>Single-Stage:</strong>
          <span>train blocks 2, 4, and 5 jointly end-to-end</span>
        </span>
      </div>
    </section>
  );
}
