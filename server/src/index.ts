// Standalone server for the Cosmo simulator (self-hosted build).
//
//   npm run dev    -> this server on :3000 + Vite client on :5173 (proxied)
//   npm run build  -> client/dist + server/dist/index.js
//   npm start      -> this server serves the API, cached card images and
//                     the built client on PORT (default 3000)
//
// All state is local: a SQLite file and cached card images under DATA_DIR
// (default ./data). No account data, secrets or card catalog are bundled in
// the repo — the catalog is fetched from the public Objekt.top API on first
// use (see the syncCatalog action), and card images are cached on demand.

import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import express from "express";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Actions } from "./actions";
import * as schema from "./schema";
import type { BlobStore, Ctx, Inference } from "./sdk";
import { z } from "./sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
// server/src (dev, via tsx) and server/dist (built) are both two levels
// below the repo root.
const repoRoot = path.resolve(here, "..", "..");
// Optional .env next to package.json (see .env.example); real environment
// variables always win.
try {
  process.loadEnvFile(path.join(repoRoot, ".env"));
} catch {
  // no .env file — fine
}
const PORT = Number(process.env.PORT ?? 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(repoRoot, "data"));
const BLOB_DIR = path.join(DATA_DIR, "blobs");
const DB_PATH = path.join(DATA_DIR, "app.db");

// ---------------------------------------------------------------- database
await mkdir(BLOB_DIR, { recursive: true });
const client = createClient({ url: `file:${DB_PATH}` });
const db = drizzle(client, { schema });

async function runMigrations() {
  await client.execute(
    "CREATE TABLE IF NOT EXISTS _cosmo_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const applied = new Set(
    (await client.execute("SELECT name FROM _cosmo_migrations")).rows.map(
      (r) => String(r.name),
    ),
  );
  const dir = path.join(repoRoot, "drizzle");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    // `-->` statement-breakpoint markers are plain SQL comments, so the
    // whole file can run as one multi-statement batch.
    await client.executeMultiple(sql);
    await client.execute({
      sql: "INSERT INTO _cosmo_migrations (name, applied_at) VALUES (?, ?)",
      args: [file, Date.now()],
    });
    console.log(`[db] applied migration ${file}`);
  }
}
await runMigrations();

// ------------------------------------------------------------------- blobs
// Card images / avatars as plain files: <DATA_DIR>/blobs/<key>, with a
// "<key>.content-type" sidecar when the key has no usable extension.
function blobPath(key: string): string {
  const resolved = path.resolve(BLOB_DIR, key);
  if (!resolved.startsWith(BLOB_DIR + path.sep)) {
    throw new Error(`invalid blob key: ${key}`);
  }
  return resolved;
}

const blobs: BlobStore = {
  async put(key, bytes, opts) {
    const file = blobPath(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    if (opts?.contentType) {
      await writeFile(`${file}.content-type`, opts.contentType, "utf8");
    }
  },
  async getUrl(key) {
    return `/blobs/${key.split("/").map(encodeURIComponent).join("/")}`;
  },
  async head(key) {
    try {
      const s = await stat(blobPath(key));
      if (!s.isFile()) return null;
      const contentType = await readFile(`${blobPath(key)}.content-type`, "utf8")
        .then((v) => v.trim())
        .catch(() => null);
      return { contentType, size: s.size };
    } catch {
      return null;
    }
  },
};

// --------------------------------------------------------------- inference
// Pass / fansign member chat needs a language model. Point it at any
// OpenAI-compatible endpoint (OpenAI, DeepSeek, Moonshot, Ollama, ...):
//   AI_API_KEY=... AI_BASE_URL=https://api.openai.com/v1 AI_MODEL=gpt-4o-mini
// Without it, everything else works; only member chat replies fail.
const AI_API_KEY = process.env.AI_API_KEY ?? process.env.OPENAI_API_KEY ?? "";
const AI_BASE_URL = (
  process.env.AI_BASE_URL ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"
).replace(/\/$/, "");
const AI_MODEL = process.env.AI_MODEL ?? process.env.OPENAI_MODEL ?? "gpt-4o-mini";

const inference: Inference = {
  async complete<T>(
    prompt: string,
    opts: { schema: z.ZodType<T>; system?: string; timeout_secs?: number },
  ): Promise<T> {
    if (!AI_API_KEY && !process.env.AI_BASE_URL && !process.env.OPENAI_BASE_URL) {
      throw new Error(
        "成员聊天未配置 AI：在 .env 里设置 AI_API_KEY / AI_BASE_URL / AI_MODEL（见 .env.example）",
      );
    }
    const res = await fetch(`${AI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(AI_API_KEY ? { authorization: `Bearer ${AI_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: AI_MODEL,
        messages: [
          ...(opts.system ? [{ role: "system", content: opts.system }] : []),
          { role: "user", content: prompt },
        ],
      }),
      signal: AbortSignal.timeout((opts.timeout_secs ?? 45) * 1000),
    });
    if (!res.ok) {
      throw new Error(`AI 接口请求失败（HTTP ${res.status}）`);
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const text = data.choices?.[0]?.message?.content ?? "";
    if (opts.schema instanceof z.ZodString) {
      return opts.schema.parse(text) as T;
    }
    return opts.schema.parse(JSON.parse(text)) as T;
  },
};

const ctx: Ctx = {
  // The single local database backs every action.
  db: () => db as never,
  blobs,
  inference,
  invalidateQueries: () => {},
};

// -------------------------------------------------------------------- http
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "8mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "cosmo-simulator" });
});

app.post("/api/:action", async (req, res) => {
  const name = req.params.action ?? "";
  const action = (Actions as Record<string, (typeof Actions)[keyof typeof Actions] | undefined>)[name];
  if (!action) {
    res.status(404).json({ error: `未知接口：${name}` });
    return;
  }
  try {
    const args = action.request.parse(req.body ?? {});
    const result = await action.handler(ctx, args as never);
    res.json(action.response.parse(result));
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? "参数不正确" });
      return;
    }
    const message = err instanceof Error ? err.message : "服务暂时不可用，稍后再试";
    res.status(400).json({ error: message });
  }
});

const CONTENT_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
};

app.get("/blobs/*splat", async (req, res) => {
  const key = (req.params as { splat?: string | string[] }).splat;
  const rel = Array.isArray(key) ? key.join("/") : (key ?? "");
  let file: string;
  try {
    file = blobPath(decodeURIComponent(rel));
  } catch {
    res.status(400).end();
    return;
  }
  if (!existsSync(file)) {
    res.status(404).end();
    return;
  }
  const sidecar = await readFile(`${file}.content-type`, "utf8")
    .then((v) => v.trim())
    .catch(() => null);
  res.setHeader(
    "content-type",
    sidecar ?? CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
  );
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("content-security-policy", "sandbox");
  res.setHeader("cache-control", "public, max-age=31536000, immutable");
  res.sendFile(file);
});

// Built client (production). In dev, Vite serves the client and proxies
// /api + /blobs here, so this block simply finds nothing.
const clientDist = path.join(repoRoot, "client", "dist");
if (existsSync(path.join(clientDist, "index.html"))) {
  app.use(express.static(clientDist));
  app.get(/^\/(?!api\/|blobs\/).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

app.listen(PORT, () => {
  console.log(`[cosmo-simulator] listening on http://localhost:${PORT}`);
  console.log(`[cosmo-simulator] data dir: ${DATA_DIR}`);
  if (!AI_API_KEY && !process.env.AI_BASE_URL) {
    console.log("[cosmo-simulator] AI chat not configured (optional, see .env.example)");
  }
});
