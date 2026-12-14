export function SetupGuide() {
  return (
    <section id="setup" className="section section-spaced">
      <div className="card">
        <p className="section-title">Setup</p>
        <h2 className="section-heading">Get Real-Time Token Savings in 60 Seconds</h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: 15, marginBottom: 20 }}>
          Local-first. Zero cloud uploads. Works on Claude Code, Cursor, Antigravity, Codex, and Windsurf.
        </p>

        <div className="grid-2">
          <div>
            <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>1. Install &amp; Verify Locally</h3>
            <pre>{`git clone https://github.com/shubhransh-gupta/toknt.git
cd toknt && npm install && npm run build
npm link -w toknt
toknt verify`}</pre>
          </div>

          <div>
            <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>2. Connect Agents &amp; Index Repo</h3>
            <pre>{`toknt install all
cd /path/to/your-project
toknt index .
toknt audit .`}</pre>
          </div>

          <div>
            <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>3. Route LLM Traffic via Proxy</h3>
            <pre>{`# Wrap Claude Code or Codex directly:
toknt wrap -- claude

# Or run persistent proxy:
toknt proxy --port 8787
export ANTHROPIC_BASE_URL=http://127.0.0.1:8787`}</pre>
          </div>

          <div>
            <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>4. Inspect Live Savings &amp; Replay</h3>
            <pre>{`toknt stats
toknt tui
toknt replay --last
toknt dashboard`}</pre>
          </div>
        </div>
      </div>
    </section>
  );
}
