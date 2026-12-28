// Minimal local action SDK for the standalone (self-hosted) build.
//
// The original hosted version ran on a proprietary runtime that provided
// defineAction / ctx.db / ctx.blobs / ctx.inference. This file defines the
// same surface on top of public packages so the simulator can run anywhere
// with plain Node.js:
//
//   - ctx.db()          -> Drizzle ORM over a local SQLite file (libSQL)
//   - ctx.blobs         -> files under <DATA_DIR>/blobs, served at /blobs/*
//   - ctx.inference     -> any OpenAI-compatible chat API (optional, see
//                          .env.example); only used for Pass / fansign chat
//   - ctx.invalidateQueries() -> no-op on the server; the client refetches
//                          through React Query after mutations
//
// The concrete implementations live in server/src/index.ts.

import { z } from "zod";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

export { z };

export interface BlobStore {
  put(
    key: string,
    bytes: ArrayBuffer | Uint8Array,
    opts?: { contentType?: string },
  ): Promise<void>;
  getUrl(key: string): Promise<string>;
  head(key: string): Promise<{ contentType: string | null; size: number } | null>;
}

export interface Inference {
  complete<T>(
    prompt: string,
    opts: {
      schema: z.ZodType<T>;
      system?: string;
      timeout_secs?: number;
    },
  ): Promise<T>;
}

export interface Ctx {
  db<TSchema extends Record<string, unknown> = Record<string, never>>(): LibSQLDatabase<TSchema>;
  blobs: BlobStore;
  inference: Inference;
  invalidateQueries(): void;
}

export interface ActionDef<
  ReqSchema extends z.ZodTypeAny = z.ZodTypeAny,
  ResSchema extends z.ZodTypeAny = z.ZodTypeAny,
> {
  description?: string;
  request: ReqSchema;
  response: ResSchema;
  handler: (ctx: Ctx, args: z.infer<ReqSchema>) => Promise<z.infer<ResSchema>>;
}

export function defineAction<
  ReqSchema extends z.ZodTypeAny,
  ResSchema extends z.ZodTypeAny,
>(def: ActionDef<ReqSchema, ResSchema>): ActionDef<ReqSchema, ResSchema> {
  return def;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ActionsModule = Record<string, ActionDef<any, any>>;
