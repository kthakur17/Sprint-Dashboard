import "dotenv/config";

const ORG = process.env.AZDO_ORG ?? "";
const PROJECT = process.env.AZDO_PROJECT ?? "";
const PAT = process.env.AZDO_PAT ?? "";
const DEVELOPER_NAME = process.env.DEVELOPER_NAME ?? "";
const POINTS_FIELD = process.env.POINTS_FIELD || "Microsoft.VSTS.Scheduling.StoryPoints";
const QA_POINTS_FIELD = process.env.QA_POINTS_FIELD || "Custom.QAPoints";
const STORY_TYPE = process.env.STORY_TYPE || "User Story";
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 5 * 60 * 1000);
const DELIVERED_STATES = (process.env.DELIVERED_STATES || "UAT,Development Done,Closed,Done")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const API = "api-version=7.1";
const BASE = `https://dev.azure.com/${ORG}`;
const PROJECT_BASE = `${BASE}/${encodeURIComponent(PROJECT)}`;

function authHeader() {
  return "Basic " + Buffer.from(":" + PAT).toString("base64");
}

async function azGet(url: string) {
  const res = await fetch(url, { headers: { Authorization: authHeader() } });
  if (!res.ok) throw new Error(`Azure GET ${res.status}: ${await res.text()}`);
  return res.json();
}

async function azPost(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Azure POST ${res.status}: ${await res.text()}`);
  return res.json();
}

// SQL-string escape for WIQL literals.
function q(value: string) {
  return value.replace(/'/g, "''");
}

export interface FieldInfo {
  name: string;
  referenceName: string;
}

export async function listFields(filter?: string): Promise<FieldInfo[]> {
  const data = await azGet(`${BASE}/_apis/wit/fields?${API}`);
  let fields: FieldInfo[] = (data.value ?? []).map((f: any) => ({
    name: f.name,
    referenceName: f.referenceName,
  }));
  if (filter) {
    const f = filter.toLowerCase();
    fields = fields.filter(
      (x) => x.name.toLowerCase().includes(f) || x.referenceName.toLowerCase().includes(f),
    );
  }
  return fields;
}

let cachedDeveloperField: string | null = null;
export async function resolveDeveloperField(): Promise<string> {
  if (process.env.DEVELOPER_FIELD) return process.env.DEVELOPER_FIELD;
  if (cachedDeveloperField) return cachedDeveloperField;
  const fields = await listFields();
  // Prefer an exact "Developer" display name, else the first field containing "developer".
  const exact = fields.find((f) => f.name.toLowerCase() === "developer");
  const fuzzy = fields.find((f) => f.name.toLowerCase().includes("developer"));
  const chosen = exact ?? fuzzy;
  if (!chosen) {
    throw new Error(
      "Could not auto-detect a 'Developer' field. Inspect /api/fields?q=dev and set DEVELOPER_FIELD in .env.",
    );
  }
  cachedDeveloperField = chosen.referenceName;
  return chosen.referenceName;
}

export interface IterationNode {
  name: string;
  path: string; // WIQL-ready iteration path, e.g. "Workpulse Agile\R2-2026\Sprint 1"
  depth: number;
  isLeaf: boolean;
  startDate: string | null;
  finishDate: string | null;
}

let iterationsCache: { at: number; nodes: IterationNode[] } | null = null;

export async function getIterations(refresh = false): Promise<IterationNode[]> {
  if (!refresh && iterationsCache && Date.now() - iterationsCache.at < CACHE_TTL_MS) {
    return iterationsCache.nodes;
  }
  const data = await azGet(
    `${PROJECT_BASE}/_apis/wit/classificationnodes/iterations?$depth=10&${API}`,
  );
  const out: IterationNode[] = [];
  const walk = (node: any, names: string[]) => {
    const path = names.join("\\");
    if (names.length > 1) {
      // skip the root project node itself
      out.push({
        name: node.name,
        path,
        depth: names.length - 1,
        isLeaf: !node.hasChildren,
        startDate: node.attributes?.startDate ?? null,
        finishDate: node.attributes?.finishDate ?? null,
      });
    }
    for (const child of node.children ?? []) walk(child, [...names, child.name]);
  };
  walk(data, [data.name]);
  iterationsCache = { at: Date.now(), nodes: out };
  return out;
}

export interface StoryItem {
  id: number;
  title: string;
  state: string;
  iterationPath: string;
  points: number;
  qaPoints: number;
  bugCount: number;
}

export interface BugItem {
  id: number;
  title: string;
  state: string;
  parentStoryId: number;
  parentStoryTitle: string;
}

async function wiqlIds(query: string): Promise<number[]> {
  const data = await azPost(`${PROJECT_BASE}/_apis/wit/wiql?${API}`, { query });
  return (data.workItems ?? []).map((w: any) => w.id);
}

async function batchFields(ids: number[], fields: string[]): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const data = await azPost(`${BASE}/_apis/wit/workitemsbatch?${API}`, {
      ids: chunk,
      fields,
    });
    out.push(...(data.value ?? []));
  }
  return out;
}

async function linkedBugs(
  storyIds: number[],
): Promise<{ counts: Map<number, number>; bugs: BugItem[] }> {
  const counts = new Map<number, number>();
  if (storyIds.length === 0) return { counts, bugs: [] };
  const idList = storyIds.join(",");
  const query = `SELECT [System.Id] FROM WorkItemLinks
    WHERE ([Source].[System.Id] IN (${idList}))
    AND ([Target].[System.WorkItemType] = 'Bug')
    MODE (MustContain)`;
  const data = await azPost(`${PROJECT_BASE}/_apis/wit/wiql?${API}`, { query });

  const pairs: { storyId: number; bugId: number }[] = [];
  for (const rel of data.workItemRelations ?? []) {
    if (rel.source?.id && rel.target?.id && rel.rel) {
      counts.set(rel.source.id, (counts.get(rel.source.id) ?? 0) + 1);
      pairs.push({ storyId: rel.source.id, bugId: rel.target.id });
    }
  }

  const bugIds = [...new Set(pairs.map((p) => p.bugId))];
  const rows = await batchFields(bugIds, ["System.Id", "System.Title", "System.State"]);
  const byId = new Map<number, any>(rows.map((r: any) => [r.id, r]));

  const bugs: BugItem[] = pairs.map((p) => ({
    id: p.bugId,
    title: byId.get(p.bugId)?.fields["System.Title"] ?? "",
    state: byId.get(p.bugId)?.fields["System.State"] ?? "",
    parentStoryId: p.storyId,
    parentStoryTitle: "",
  }));
  return { counts, bugs };
}

async function fetchStories(
  iterationPath?: string,
): Promise<{ stories: StoryItem[]; bugs: BugItem[] }> {
  const devField = await resolveDeveloperField();
  const states = DELIVERED_STATES.map((s) => `'${q(s)}'`).join(", ");
  let where = `[System.TeamProject] = '${q(PROJECT)}'
    AND [System.WorkItemType] = '${q(STORY_TYPE)}'
    AND [${devField}] = '${q(DEVELOPER_NAME)}'
    AND [System.State] IN (${states})`;
  if (iterationPath) {
    where += `\n    AND [System.IterationPath] UNDER '${q(iterationPath)}'`;
  }
  const query = `SELECT [System.Id] FROM WorkItems WHERE ${where} ORDER BY [System.ChangedDate] DESC`;

  const ids = await wiqlIds(query);
  if (ids.length === 0) return { stories: [], bugs: [] };

  const rows = await batchFields(ids, [
    "System.Id",
    "System.Title",
    "System.State",
    "System.IterationPath",
    POINTS_FIELD,
    QA_POINTS_FIELD,
  ]);
  const { counts, bugs } = await linkedBugs(ids);

  const stories = rows.map((r: any) => ({
    id: r.id,
    title: r.fields["System.Title"] ?? "",
    state: r.fields["System.State"] ?? "",
    iterationPath: r.fields["System.IterationPath"] ?? "",
    points: Number(r.fields[POINTS_FIELD] ?? 0) || 0,
    qaPoints: Number(r.fields[QA_POINTS_FIELD] ?? 0) || 0,
    bugCount: counts.get(r.id) ?? 0,
  }));

  const titleById = new Map(stories.map((s) => [s.id, s.title]));
  for (const b of bugs) b.parentStoryTitle = titleById.get(b.parentStoryId) ?? "";

  return { stories, bugs };
}

interface CacheEntry {
  at: number;
  stories: StoryItem[];
  bugs: BugItem[];
}
const storyCache = new Map<string, CacheEntry>();

async function fetchStoriesCached(
  iterationPath: string | undefined,
  refresh: boolean,
): Promise<{ stories: StoryItem[]; bugs: BugItem[]; cachedAt: number }> {
  const key = iterationPath ?? "__all__";
  const hit = storyCache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return { stories: hit.stories, bugs: hit.bugs, cachedAt: hit.at };
  }
  const { stories, bugs } = await fetchStories(iterationPath);
  const at = Date.now();
  storyCache.set(key, { at, stories, bugs });
  return { stories, bugs, cachedAt: at };
}

// Map a work-item IterationPath to its sprint start date, for chronological ordering.
async function iterationDateMap(refresh = false): Promise<Map<string, string | null>> {
  const nodes = await getIterations(refresh);
  return new Map(nodes.map((n) => [n.path, n.startDate]));
}

export interface SprintReport {
  iterationPath: string | null;
  storyCount: number;
  totalPoints: number;
  totalQaPoints: number;
  totalBugs: number;
  stories: StoryItem[];
  bugs: BugItem[];
  cachedAt: number;
}

export async function getSprintReport(
  iterationPath?: string,
  refresh = false,
): Promise<SprintReport> {
  const { stories, bugs, cachedAt } = await fetchStoriesCached(iterationPath, refresh);
  return {
    iterationPath: iterationPath ?? null,
    storyCount: stories.length,
    totalPoints: stories.reduce((s, x) => s + x.points, 0),
    totalQaPoints: stories.reduce((s, x) => s + x.qaPoints, 0),
    totalBugs: stories.reduce((s, x) => s + x.bugCount, 0),
    stories,
    bugs,
    cachedAt,
  };
}

export interface SummaryBucket {
  iterationPath: string;
  storyCount: number;
  totalPoints: number;
  totalQaPoints: number;
  totalBugs: number;
  startDate: string | null;
}

export interface Summary {
  totals: { storyCount: number; totalPoints: number; totalQaPoints: number; totalBugs: number };
  bySprint: SummaryBucket[];
  bugs: BugItem[];
  cachedAt: number;
}

// All-time: pull every delivered story (no iteration filter) and group by sprint.
export async function getSummary(refresh = false): Promise<Summary> {
  const { stories, bugs, cachedAt } = await fetchStoriesCached(undefined, refresh);
  const dates = await iterationDateMap(refresh);
  const map = new Map<string, SummaryBucket>();
  for (const s of stories) {
    const key = s.iterationPath || "(no sprint)";
    const b =
      map.get(key) ??
      ({
        iterationPath: key,
        storyCount: 0,
        totalPoints: 0,
        totalQaPoints: 0,
        totalBugs: 0,
        startDate: dates.get(key) ?? null,
      } as SummaryBucket);
    b.storyCount += 1;
    b.totalPoints += s.points;
    b.totalQaPoints += s.qaPoints;
    b.totalBugs += s.bugCount;
    map.set(key, b);
  }
  const bySprint = [...map.values()].sort((a, b) => {
    if (a.startDate && b.startDate) return a.startDate.localeCompare(b.startDate);
    if (a.startDate) return -1;
    if (b.startDate) return 1;
    return a.iterationPath.localeCompare(b.iterationPath);
  });
  return {
    totals: {
      storyCount: stories.length,
      totalPoints: stories.reduce((s, x) => s + x.points, 0),
      totalQaPoints: stories.reduce((s, x) => s + x.qaPoints, 0),
      totalBugs: stories.reduce((s, x) => s + x.bugCount, 0),
    },
    bySprint,
    bugs,
    cachedAt,
  };
}

export const config = {
  org: ORG,
  project: PROJECT,
  developer: DEVELOPER_NAME,
  storyType: STORY_TYPE,
  pointsField: POINTS_FIELD,
  qaPointsField: QA_POINTS_FIELD,
  deliveredStates: DELIVERED_STATES,
  hasPat: Boolean(PAT),
};
