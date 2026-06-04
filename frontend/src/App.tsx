import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, type AppConfig, type Bug, type Iteration, type SprintReport, type Summary } from "./api";

type Tab = "sprint" | "all";

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [iterations, setIterations] = useState<Iteration[]>([]);
  const [tab, setTab] = useState<Tab>("sprint");

  useEffect(() => {
    api.config().then(setConfig).catch((e) => setConfigError(e.message));
    api.iterations().then(setIterations).catch(() => {});
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>Sprint Dashboard</h1>
          <p className="subtitle">
            {config ? (
              <>
                {config.developer} · {config.project}
              </>
            ) : (
              "Connecting to Azure DevOps…"
            )}
          </p>
        </div>
        <nav className="tabs">
          <button className={tab === "sprint" ? "active" : ""} onClick={() => setTab("sprint")}>
            By Sprint
          </button>
          <button className={tab === "all" ? "active" : ""} onClick={() => setTab("all")}>
            All-Time
          </button>
        </nav>
      </header>

      {configError && (
        <div className="banner error">
          Couldn't reach the API: {configError}. Is the backend running on :4000 and is your PAT set?
        </div>
      )}
      {config && !config.hasPat && (
        <div className="banner warn">No PAT configured — set <code>AZDO_PAT</code> in backend/.env.</div>
      )}

      <main>
        {tab === "sprint" ? (
          <SprintView iterations={iterations} config={config} />
        ) : (
          <AllTimeView config={config} />
        )}
      </main>
    </div>
  );
}

function StatCards({
  stories,
  devPoints,
  qaPoints,
  bugs,
  onBugsClick,
}: {
  stories: number;
  devPoints: number;
  qaPoints: number;
  bugs: number;
  onBugsClick?: () => void;
}) {
  const bugsPerStory = stories ? bugs / stories : 0;
  const bugsPerPoint = devPoints ? bugs / devPoints : 0;
  const avgPoints = stories ? devPoints / stories : 0;
  return (
    <>
      <div className="cards cards-4">
        <StatCard label="Stories Delivered" value={stories} accent="blue" />
        <StatCard label="Dev Points" value={devPoints} accent="green" />
        <StatCard label="QA Points" value={qaPoints} accent="purple" />
        <StatCard
          label="Linked Bugs"
          value={bugs}
          accent="amber"
          onClick={bugs > 0 ? onBugsClick : undefined}
          hint={bugs > 0 ? "View all" : undefined}
        />
      </div>
      <div className="quality-strip">
        <span>
          <b>{bugsPerStory.toFixed(2)}</b> bugs / story
        </span>
        <span>
          <b>{bugsPerPoint.toFixed(2)}</b> bugs / dev point
        </span>
        <span>
          <b>{avgPoints.toFixed(1)}</b> avg dev points / story
        </span>
      </div>
    </>
  );
}

function StatCard({
  label,
  value,
  accent,
  onClick,
  hint,
}: {
  label: string;
  value: number;
  accent: string;
  onClick?: () => void;
  hint?: string;
}) {
  const clickable = Boolean(onClick);
  return (
    <div
      className={`card accent-${accent}${clickable ? " clickable" : ""}`}
      onClick={onClick}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick!();
              }
            }
          : undefined
      }
    >
      <div className="card-value">{value}</div>
      <div className="card-label">
        {label}
        {hint && <span className="card-hint">{hint} →</span>}
      </div>
    </div>
  );
}

function workItemUrl(config: AppConfig | null, id: number) {
  if (!config) return undefined;
  return `https://dev.azure.com/${config.org}/${encodeURIComponent(config.project)}/_workitems/edit/${id}`;
}

function shortSprint(path: string) {
  const parts = path.split("\\");
  return parts.slice(1).join(" / ") || path;
}

function formatTime(epoch: number) {
  if (!epoch) return "";
  return new Date(epoch).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers, ...rows].map((r) => r.map(esc).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function ViewActions({
  cachedAt,
  refreshing,
  onRefresh,
  onExport,
}: {
  cachedAt: number;
  refreshing: boolean;
  onRefresh: () => void;
  onExport: () => void;
}) {
  return (
    <div className="view-actions">
      {cachedAt > 0 && <span className="updated">Updated {formatTime(cachedAt)}</span>}
      <button className="btn" onClick={onExport}>
        Export CSV
      </button>
      <button className="btn" onClick={onRefresh} disabled={refreshing}>
        {refreshing ? "Refreshing…" : "↻ Refresh"}
      </button>
    </div>
  );
}

function SprintView({ iterations, config }: { iterations: Iteration[]; config: AppConfig | null }) {
  const [selected, setSelected] = useState<string>("");
  const [report, setReport] = useState<SprintReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBugs, setShowBugs] = useState(false);

  const load = useCallback(
    (refresh = false) => {
      if (refresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      api
        .sprint(selected || undefined, refresh)
        .then(setReport)
        .catch((e) => setError(e.message))
        .finally(() => {
          setLoading(false);
          setRefreshing(false);
        });
    },
    [selected],
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const exportCsv = () => {
    if (!report) return;
    const tag = selected ? shortSprint(selected).replace(/\W+/g, "_") : "all-sprints";
    downloadCsv(
      `stories-${tag}.csv`,
      ["ID", "Title", "State", "Sprint", "Dev Points", "QA Points", "Bugs"],
      report.stories.map((s) => [
        s.id,
        s.title,
        s.state,
        shortSprint(s.iterationPath),
        s.points,
        s.qaPoints,
        s.bugCount,
      ]),
    );
  };

  return (
    <section>
      <div className="toolbar">
        <div className="toolbar-left">
        <label>Sprint</label>
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">All sprints</option>
          {iterations.map((it) => (
            <option key={it.path} value={it.path}>
              {" ".repeat((it.depth - 1) * 3)}
              {it.name}
            </option>
          ))}
        </select>
        </div>
        <ViewActions
          cachedAt={report?.cachedAt ?? 0}
          refreshing={refreshing}
          onRefresh={() => load(true)}
          onExport={exportCsv}
        />
      </div>

      {error && <div className="banner error">{error}</div>}
      {loading ? (
        <Skeleton />
      ) : report ? (
        <>
          <StatCards
            stories={report.storyCount}
            devPoints={report.totalPoints}
            qaPoints={report.totalQaPoints}
            bugs={report.totalBugs}
            onBugsClick={() => setShowBugs(true)}
          />
          <StoryTable stories={report.stories} config={config} />
        </>
      ) : null}

      {showBugs && report && (
        <BugModal bugs={report.bugs} config={config} onClose={() => setShowBugs(false)} />
      )}
    </section>
  );
}

function StoryTable({
  stories,
  config,
}: {
  stories: SprintReport["stories"];
  config: AppConfig | null;
}) {
  if (stories.length === 0) return <div className="empty">No delivered stories found.</div>;
  return (
    <table className="grid">
      <thead>
        <tr>
          <th>ID</th>
          <th>Title</th>
          <th>State</th>
          <th>Sprint</th>
          <th className="num">Dev Points</th>
          <th className="num">QA Points</th>
          <th className="num">Bugs</th>
        </tr>
      </thead>
      <tbody>
        {stories.map((s) => (
          <tr key={s.id}>
            <td className="muted bug-id">
              <a href={workItemUrl(config, s.id)} target="_blank" rel="noreferrer">
                {s.id}
              </a>
            </td>
            <td>{s.title}</td>
            <td>
              <span className="state-pill">{s.state}</span>
            </td>
            <td className="muted">{shortSprint(s.iterationPath)}</td>
            <td className="num">{s.points}</td>
            <td className="num">{s.qaPoints}</td>
            <td className="num">
              {s.bugCount > 0 ? <span className="bug-pill">{s.bugCount}</span> : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AllTimeView({ config }: { config: AppConfig | null }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBugs, setShowBugs] = useState(false);

  const load = useCallback((refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    api
      .summary(refresh)
      .then(setSummary)
      .catch((e) => setError(e.message))
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
      });
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

  const chartData = useMemo(() => {
    let runningPoints = 0;
    let runningStories = 0;
    return (summary?.bySprint ?? []).map((b) => {
      runningPoints += b.totalPoints;
      runningStories += b.storyCount;
      return {
        name: shortSprint(b.iterationPath),
        points: b.totalPoints,
        qaPoints: b.totalQaPoints,
        stories: b.storyCount,
        bugs: b.totalBugs,
        cumulativePoints: runningPoints,
        cumulativeStories: runningStories,
      };
    });
  }, [summary]);

  const exportCsv = () => {
    if (!summary) return;
    downloadCsv(
      "all-time-by-sprint.csv",
      ["Sprint", "Stories", "Dev Points", "QA Points", "Bugs"],
      summary.bySprint.map((b) => [
        shortSprint(b.iterationPath),
        b.storyCount,
        b.totalPoints,
        b.totalQaPoints,
        b.totalBugs,
      ]),
    );
  };

  if (loading) return <Skeleton />;
  if (error) return <div className="banner error">{error}</div>;
  if (!summary) return null;

  return (
    <section>
      <div className="toolbar">
        <div className="toolbar-left" />
        <ViewActions
          cachedAt={summary.cachedAt}
          refreshing={refreshing}
          onRefresh={() => load(true)}
          onExport={exportCsv}
        />
      </div>

      <StatCards
        stories={summary.totals.storyCount}
        devPoints={summary.totals.totalPoints}
        qaPoints={summary.totals.totalQaPoints}
        bugs={summary.totals.totalBugs}
        onBugsClick={() => setShowBugs(true)}
      />

      <div className="panel">
        <h2>Dev Points by Sprint</h2>
        <ResponsiveContainer width="100%" height={320}>
          <BarChart data={chartData} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#26314a" vertical={false} />
            <XAxis dataKey="name" tick={{ fill: "#9aa7bd", fontSize: 12 }} interval={0} angle={-20} textAnchor="end" height={70} />
            <YAxis tick={{ fill: "#9aa7bd", fontSize: 12 }} allowDecimals={false} />
            <Tooltip
              contentStyle={{ background: "#161e2e", border: "1px solid #26314a", borderRadius: 8, color: "#e7ecf3" }}
              cursor={{ fill: "rgba(255,255,255,0.04)" }}
            />
            <Bar dataKey="points" name="Dev Points" radius={[6, 6, 0, 0]}>
              {chartData.map((_, i) => (
                <Cell key={i} fill="#4f8cff" />
              ))}
            </Bar>
            <Bar dataKey="qaPoints" name="QA Points" radius={[6, 6, 0, 0]} fill="#a87cff" />
            <Legend wrapperStyle={{ color: "#9aa7bd", fontSize: 12 }} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="panel">
        <h2>Cumulative Delivered</h2>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={chartData} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#26314a" vertical={false} />
            <XAxis dataKey="name" tick={{ fill: "#9aa7bd", fontSize: 12 }} interval={0} angle={-20} textAnchor="end" height={70} />
            <YAxis tick={{ fill: "#9aa7bd", fontSize: 12 }} allowDecimals={false} />
            <Tooltip
              contentStyle={{ background: "#161e2e", border: "1px solid #26314a", borderRadius: 8, color: "#e7ecf3" }}
            />
            <Legend wrapperStyle={{ color: "#9aa7bd", fontSize: 12 }} />
            <Line type="monotone" dataKey="cumulativePoints" name="Cumulative Dev Points" stroke="#2dd4a7" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="cumulativeStories" name="Cumulative Stories" stroke="#4f8cff" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <table className="grid">
        <thead>
          <tr>
            <th>Sprint</th>
            <th className="num">Stories</th>
            <th className="num">Dev Points</th>
            <th className="num">QA Points</th>
            <th className="num">Bugs</th>
          </tr>
        </thead>
        <tbody>
          {summary.bySprint.map((b) => (
            <tr key={b.iterationPath}>
              <td>{shortSprint(b.iterationPath)}</td>
              <td className="num">{b.storyCount}</td>
              <td className="num">{b.totalPoints}</td>
              <td className="num">{b.totalQaPoints}</td>
              <td className="num">{b.totalBugs > 0 ? b.totalBugs : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {showBugs && (
        <BugModal bugs={summary.bugs} config={config} onClose={() => setShowBugs(false)} />
      )}
    </section>
  );
}

function BugModal({
  bugs,
  config,
  onClose,
}: {
  bugs: Bug[];
  config: AppConfig | null;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = useMemo(() => {
    const m = new Map<number, { title: string; bugs: Bug[] }>();
    for (const b of bugs) {
      const g = m.get(b.parentStoryId) ?? { title: b.parentStoryTitle, bugs: [] };
      g.bugs.push(b);
      m.set(b.parentStoryId, g);
    }
    return [...m.entries()];
  }, [bugs]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Linked Bugs ({bugs.length})</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="modal-body">
          {groups.length === 0 ? (
            <div className="empty">No linked bugs.</div>
          ) : (
            groups.map(([storyId, g]) => (
              <div key={storyId} className="bug-group">
                <div className="bug-group-head">
                  <a href={workItemUrl(config, storyId)} target="_blank" rel="noreferrer">
                    #{storyId}
                  </a>
                  <span className="bug-group-title">{g.title}</span>
                  <span className="bug-group-count">{g.bugs.length}</span>
                </div>
                <table className="grid">
                  <tbody>
                    {g.bugs.map((b) => (
                      <tr key={`${storyId}-${b.id}`}>
                        <td className="muted bug-id">
                          <a href={workItemUrl(config, b.id)} target="_blank" rel="noreferrer">
                            {b.id}
                          </a>
                        </td>
                        <td>{b.title}</td>
                        <td className="bug-state">
                          <span className="state-pill">{b.state}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="skeleton">
      <div className="cards">
        <div className="card sk" />
        <div className="card sk" />
        <div className="card sk" />
      </div>
      <div className="sk-row" />
      <div className="sk-row" />
      <div className="sk-row" />
    </div>
  );
}
