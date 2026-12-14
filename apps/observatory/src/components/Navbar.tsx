export function Navbar() {
  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 40,
        background: 'rgba(255, 255, 255, 0.86)',
        backdropFilter: 'blur(16px)',
        borderBottom: '1px solid var(--border)',
      }}
    >
      <div
        className="section"
        style={{
          height: 64,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            className="mono"
            style={{
              fontWeight: 800,
              fontSize: 17,
              letterSpacing: '-0.04em',
              color: 'var(--text-primary)',
            }}
          >
            TOKN&apos;T
          </span>
          <span className="badge badge-blue">v2.0</span>
        </div>

        <nav style={{ display: 'flex', alignItems: 'center', gap: 20, fontSize: 14, flexWrap: 'wrap' }}>
          <a href="#ecosystem" style={{ color: 'var(--text-secondary)', textDecoration: 'none', fontWeight: 500 }}>
            Architecture
          </a>
          <a href="#live-telemetry" style={{ color: 'var(--text-secondary)', textDecoration: 'none', fontWeight: 500 }}>
            Live Telemetry
          </a>
          <a href="#setup" style={{ color: 'var(--text-secondary)', textDecoration: 'none', fontWeight: 500 }}>
            Setup
          </a>
          <a
            href="https://github.com/shubhransh-gupta/toknt"
            target="_blank"
            rel="noreferrer"
            className="btn btn-primary"
            style={{ padding: '7px 14px', fontSize: 13 }}
          >
            GitHub
          </a>
        </nav>
      </div>
    </header>
  );
}
