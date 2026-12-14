export function EcosystemMatrix() {
  const rows = [
    {
      capability: 'Top-of-LLM HTTP Proxy (Anthropic & OpenAI)',
      toknt: '✓ Built-in (toknt proxy / wrap)',
      headroom: '✓ Yes',
      graphify: '✗ No',
      ponytail: '✗ No',
    },
    {
      capability: 'Multi-Turn Sliding-Window & Cache-Prefix Safe Compaction',
      toknt: '✓ Built-in',
      headroom: '✓ Yes',
      graphify: '✗ No',
      ponytail: '✗ No',
    },
    {
      capability: 'Local AST-lite Codebase Knowledge Graph (MCP)',
      toknt: '✓ Built-in (toknt index / toknt_map)',
      headroom: '✗ No',
      graphify: '✓ Yes',
      ponytail: '✗ No',
    },
    {
      capability: 'Anti-Bloat YAGNI Rules & Repo Bloat Audit',
      toknt: '✓ Built-in (toknt audit + SessionStart)',
      headroom: '✗ No',
      graphify: '✗ No',
      ponytail: '✓ Yes',
    },
    {
      capability: 'Iterative Task-Completion Loop with Compressed Logs',
      toknt: '✓ Built-in (toknt loop)',
      headroom: '✗ No',
      graphify: '✗ No',
      ponytail: '✗ No',
    },
    {
      capability: '100% Local Lossless Recall (toknt:// URIs)',
      toknt: '✓ Built-in',
      headroom: 'Partial',
      graphify: '✗ No',
      ponytail: '✗ No',
    },
  ];

  return (
    <section id="ecosystem" className="section section-spaced">
      <div className="card">
        <p className="section-title">Unified Architecture</p>
        <h2 className="section-heading">Why Tokn&apos;t v2 Unifies Proxy, Graph &amp; Minimalism</h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: 15, marginBottom: 20 }}>
          Instead of choosing between an HTTP proxy, a codebase graph, or anti-bloat rules, Tokn&apos;t v2 runs all
          three locally with verifiable upstream token telemetry.
        </p>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ fontSize: 13 }}>
            <thead>
              <tr>
                <th>Capability</th>
                <th style={{ color: 'var(--accent)' }}>Tokn&apos;t v2</th>
                <th>Headroom</th>
                <th>Graphify</th>
                <th>Ponytail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.capability}>
                  <td style={{ fontWeight: 500 }}>{r.capability}</td>
                  <td style={{ color: 'var(--accent)', fontWeight: 600 }}>{r.toknt}</td>
                  <td style={{ color: 'var(--text-secondary)' }}>{r.headroom}</td>
                  <td style={{ color: 'var(--text-secondary)' }}>{r.graphify}</td>
                  <td style={{ color: 'var(--text-secondary)' }}>{r.ponytail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
