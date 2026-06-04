export interface AppConfig {
  org: string;
  project: string;
  developer: string;
  storyType: string;
  pointsField: string;
  qaPointsField: string;
  deliveredStates: string[];
  hasPat: boolean;
  developerField: string | null;
}

export interface Iteration {
  name: string;
  path: string;
  depth: number;
  isLeaf: boolean;
  startDate: string | null;
  finishDate: string | null;
}

export interface Story {
  id: number;
  title: string;
  state: string;
  iterationPath: string;
  points: number;
  qaPoints: number;
  bugCount: number;
}

export interface Bug {
  id: number;
  title: string;
  state: string;
  parentStoryId: number;
  parentStoryTitle: string;
}

export interface SprintReport {
  iterationPath: string | null;
  storyCount: number;
  totalPoints: number;
  totalQaPoints: number;
  totalBugs: number;
  stories: Story[];
  bugs: Bug[];
  cachedAt: number;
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
  bugs: Bug[];
  cachedAt: number;
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `Request failed: ${res.status}`);
  return data as T;
}

export const api = {
  config: () => get<AppConfig>("/api/config"),
  iterations: () => get<Iteration[]>("/api/iterations"),
  sprint: (path?: string, refresh = false) => {
    const params = new URLSearchParams();
    if (path) params.set("path", path);
    if (refresh) params.set("refresh", "1");
    const qs = params.toString();
    return get<SprintReport>(`/api/sprint${qs ? `?${qs}` : ""}`);
  },
  summary: (refresh = false) => get<Summary>(`/api/summary${refresh ? "?refresh=1" : ""}`),
};
