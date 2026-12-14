import { formatTokens } from '../data/demo';
import { MEASURED_BY_MODE } from '../data/measured';

interface HeroProps {
  onRunBenchmark: () => void;
  onExplore: () => void;
}

export function Hero({ onRunBenchmark, onExplore }: HeroProps) {
  const balanced = MEASURED_BY_MODE.balanced;

  return (
    <section
      style={{
        padding: '64px 24px 48px',
        textAlign: 'center',
        maxWidth: 960,
        margin: '0 auto',
      }}
    >
      <div style={{ display: 'inline-flex', gap: 8, marginBottom: 20, flexWrap: 'wrap', justifyContent: 'center' }}>
        <span className="badge badge-blue">LOCAL-FIRST LLM CONTEXT LAYER</span>
        <span className="badge badge-success">PROXY + GRAPH + RULES + HOOKS</span>
      </div>

      <h1
        style={{
          fontSize: 'clamp(2.4rem, 5.5vw, 3.8rem)',
          fontWeight: 800,
          lineHeight: 1.08,
          letterSpacing: '-0.04em',
          marginBottom: 18,
          color: 'var(--text-primary)',
        }}
      >
        Cut the token waste.
        <br />
        <span style={{ color: 'var(--blue)' }}>Keep the intelligence.</span>
      </h1>

      <p
        style={{
          color: 'var(--text-secondary)',
          fontSize: 18,
          maxWidth: 660,
          margin: '0 auto 32px',
          lineHeight: 1.6,
        }}
      >
        An open-source, zero-cloud optimization layer at the top of your LLM. Combines an{' '}
        <strong>Anthropic &amp; OpenAI HTTP Proxy</strong>, an <strong>AST-lite Codebase Graph</strong>,{' '}
        <strong>Minimalism Rules</strong>, and <strong>Native Hooks</strong> for Claude Code, Cursor, Antigravity,
        Codex &amp; Windsurf.
      </p>

      <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginBottom: 40, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={onExplore}>
          Quick Start CLI
        </button>
        <button className="btn btn-secondary" onClick={onRunBenchmark}>
          View Audit Metrics
        </button>
      </div>

      <div
        className="card"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
          marginBottom: 24,
          textAlign: 'left',
          padding: '18px 22px',
        }}
      >
        <div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--blue)', fontWeight: 700 }}>
            01 · INTERCEPT
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>Top-of-LLM Proxy</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Compresses multi-turn history &amp; tool outputs while preserving cache_control
          </div>
        </div>
        <div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--blue)', fontWeight: 700 }}>
            02 · MAP
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>AST-lite Graph</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Query symbols &amp; dependents via toknt_map before reading raw files
          </div>
        </div>
        <div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--blue)', fontWeight: 700 }}>
            03 · MINIMIZE
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>Anti-Bloat Rules</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            YAGNI decision ladder &amp; bloat audit cut output verbosity
          </div>
        </div>
        <div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700 }}>
            04 · VERIFY
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>Recall &amp; Upstream Stats</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            100% lossless local recall via toknt:// URIs + real input_tokens tracking
          </div>
        </div>
      </div>

      <div
        className="card card-accent"
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          gap: 28,
          alignItems: 'center',
          maxWidth: 600,
          margin: '0 auto',
          padding: '24px 32px',
        }}
      >
        <div>
          <p className="section-title" style={{ marginBottom: 6, fontSize: 11 }}>
            Before
          </p>
          <p className="mono stat-value" style={{ fontSize: 30 }}>
            {formatTokens(balanced.tiktokenOriginal)}
          </p>
          <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>tokens (tiktoken)</p>
        </div>

        <div style={{ textAlign: 'center' }}>
          <p className="mono" style={{ color: 'var(--accent)', fontSize: 22, fontWeight: 700 }}>
            −{balanced.reductionPercent}%
          </p>
          <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>balanced audit</p>
        </div>

        <div>
          <p className="section-title" style={{ marginBottom: 6, fontSize: 11 }}>
            After
          </p>
          <p className="mono stat-value" style={{ fontSize: 30 }}>
            {formatTokens(balanced.tiktokenOptimized)}
          </p>
          <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>tokens (tiktoken)</p>
        </div>
      </div>
    </section>
  );
}
