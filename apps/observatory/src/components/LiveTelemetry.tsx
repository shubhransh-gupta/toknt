import { useEffect, useState } from 'react';

interface LiveStats {
  originalTokens: number;
  optimizedTokens: number;
  savedTokens: number;
  reductionPercent: number;
  compressedOutputs: number;
  recalledOutputs: number;
  toolCallsTracked: number;
  tokensScanned: number;
  updatedAt: string;
}

interface ActivityEvent {
  at: string;
  tool: string;
  delivered: boolean;
  originalTokens: number;
  optimizedTokens: number;
  savedTokens: number;
  strategy?: string;
}

interface ProxySessionEvent {
  at: string;
  provider: string;
  path: string;
  model?: string;
  savedTokens: number;
  compressedItems: number;
  upstreamInputTokens?: number;
  latencyMs: number;
}

interface LivePayload {
  live: boolean;
  baseDir: string;
  mode: string;
  stats: LiveStats;
  recentActivity: ActivityEvent[];
  proxySessions: ProxySessionEvent[];
}

export function LiveTelemetry() {
  const [data, setData] = useState<LivePayload | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;

    async function poll() {
      try {
        const res = await fetch('/api/live', { cache: 'no-store' });
        if (!res.ok) throw new Error('not live');
        const json = (await res.json()) as LivePayload;
        if (active && json.live) {
          setData(json);
          setOffline(false);
        }
      } catch {
        if (active) setOffline(true);
      }
    }

    poll();
    const timer = setInterval(poll, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (offline && !data) {
    return (
      <section className="section section-spaced" id="live-telemetry">
        <div className="card" style={{ padding: 20, border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <strong>Local Real-Time Telemetry</strong>
              <p style={{ margin: '4px 0 0', opacity: 0.75, fontSize: 13 }}>
                Static preview mode. Run <code>npx toknt dashboard</code> locally to stream live proxy &amp; hook savings from <code>~/.toknt/</code>.
              </p>
            </div>
            <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 999, border: '1px solid var(--border)' }}>
              Offline Preview
            </span>
          </div>
        </div>
      </section>
    );
  }

  if (!data) return null;

  const { stats, recentActivity, proxySessions, mode, baseDir } = data;

  return (
    <section className="section section-spaced" id="live-telemetry">
      <div className="card" style={{ padding: 24, border: '1px solid #22c55e55' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>Live Local Telemetry</h2>
            <p style={{ margin: '4px 0 0', opacity: 0.75, fontSize: 13 }}>
              Mode: <code>{mode}</code> · Source: <code>{baseDir}</code>
            </p>
          </div>
          <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 999, background: '#22c55e22', color: '#22c55e', fontWeight: 600 }}>
            ● LIVE
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 20 }}>
          <div className="card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Tokens Saved</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#22c55e' }}>{stats.savedTokens.toLocaleString()}</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Reduction</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.reductionPercent.toFixed(1)}%</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Compressed Outputs</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.compressedOutputs.toLocaleString()}</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Tool Calls Tracked</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.toolCallsTracked.toLocaleString()}</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Recalls</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.recalledOutputs.toLocaleString()}</div>
          </div>
        </div>

        {proxySessions.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>Recent Proxy Requests (Verified Upstream)</h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', opacity: 0.7, borderBottom: '1px solid var(--border)' }}>
                    <th style={{ padding: '6px 8px' }}>Provider</th>
                    <th style={{ padding: '6px 8px' }}>Model</th>
                    <th style={{ padding: '6px 8px' }}>Items</th>
                    <th style={{ padding: '6px 8px' }}>Saved</th>
                    <th style={{ padding: '6px 8px' }}>Upstream In</th>
                    <th style={{ padding: '6px 8px' }}>Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {proxySessions.slice(0, 8).map((ev, idx) => (
                    <tr key={`${ev.at}-${idx}`} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '6px 8px' }}>{ev.provider}</td>
                      <td style={{ padding: '6px 8px' }}>{ev.model ?? '—'}</td>
                      <td style={{ padding: '6px 8px' }}>{ev.compressedItems}</td>
                      <td style={{ padding: '6px 8px', color: '#22c55e' }}>{ev.savedTokens.toLocaleString()}</td>
                      <td style={{ padding: '6px 8px' }}>{ev.upstreamInputTokens?.toLocaleString() ?? '—'}</td>
                      <td style={{ padding: '6px 8px' }}>{ev.latencyMs}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {recentActivity.length > 0 && (
          <div>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>Recent Optimization Activity</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
              {recentActivity.slice(0, 6).map((ev, idx) => (
                <div key={`${ev.at}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', opacity: 0.85 }}>
                  <span>
                    <code>{ev.tool}</code> {ev.strategy ? `(${ev.strategy})` : ''}
                  </span>
                  <span>
                    {ev.originalTokens} → {ev.optimizedTokens} tok ({ev.delivered ? 'delivered' : 'observed'})
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
