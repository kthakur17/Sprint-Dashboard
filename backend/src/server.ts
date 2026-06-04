import "dotenv/config";
import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  config,
  listFields,
  resolveDeveloperField,
  getIterations,
  getSprintReport,
  getSummary,
} from "./azure.js";

const app = express();
app.use(cors());
app.use(express.json());

// Optional Basic Auth — active only when DASHBOARD_PASSWORD is set (production).
// Left unset in local dev so the app stays open on localhost.
const DASH_USER = (process.env.DASHBOARD_USER || "admin").trim();
const DASH_PASS = (process.env.DASHBOARD_PASSWORD || "").trim();
if (DASH_PASS) {
  app.use((req, res, next) => {
    const [scheme, encoded] = (req.headers.authorization || "").split(" ");
    if (scheme === "Basic" && encoded) {
      const decoded = Buffer.from(encoded, "base64").toString();
      const idx = decoded.indexOf(":");
      const user = decoded.slice(0, idx);
      const pass = decoded.slice(idx + 1); // split on FIRST colon only — passwords may contain ':'
      if (user === DASH_USER && pass === DASH_PASS) return next();
    }
    res.set("WWW-Authenticate", 'Basic realm="Sprint Dashboard"');
    res.status(401).send("Authentication required");
  });
}

const wrap =
  (fn: (req: express.Request, res: express.Response) => Promise<unknown>) =>
  async (req: express.Request, res: express.Response) => {
    try {
      res.json(await fn(req, res));
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: err?.message ?? "Unknown error" });
    }
  };

app.get("/api/config", wrap(async () => {
  let developerField: string | null = null;
  try {
    developerField = await resolveDeveloperField();
  } catch {
    /* surfaced via /api/fields */
  }
  return { ...config, developerField };
}));

app.get("/api/fields", wrap(async (req) => listFields(String(req.query.q ?? "") || undefined)));

app.get("/api/iterations", wrap(async () => getIterations()));

app.get("/api/sprint", wrap(async (req) => {
  const path = req.query.path ? String(req.query.path) : undefined;
  const refresh = req.query.refresh === "1" || req.query.refresh === "true";
  return getSprintReport(path, refresh);
}));

app.get("/api/summary", wrap(async (req) => {
  const refresh = req.query.refresh === "1" || req.query.refresh === "true";
  return getSummary(refresh);
}));

// In production, serve the built frontend from the same origin (single Render service).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDist = path.resolve(__dirname, "../../frontend/dist");
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api")) return next();
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

const PORT = Number(process.env.PORT || 4000);
app.listen(PORT, () => {
  console.log(`Sprint Dashboard on http://localhost:${PORT}`);
  if (!config.hasPat) console.warn("WARNING: AZDO_PAT is empty — set it in backend/.env");
  if (fs.existsSync(frontendDist)) console.log("Serving built frontend from", frontendDist);
});
