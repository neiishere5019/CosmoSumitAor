// Typed RPC client for the standalone build.
//
// Every server action is exposed as POST /api/<actionName> with a JSON body;
// the session token (localStorage) is injected into every call, matching the
// original hosted version. Types come straight from server/src/actions.ts.

import type { Actions } from "../../server/src/actions";
import type { z } from "zod";

const TOKEN_KEY = "cosmo-sim-token";

export function getToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable; session simply won't persist
  }
}

type ActionsMap = typeof Actions;

type ActionClient = {
  [K in keyof ActionsMap]: (
    args: z.input<ActionsMap[K]["request"]>,
  ) => Promise<z.infer<ActionsMap[K]["response"]>>;
};

async function callAction(name: string, args: Record<string, unknown>) {
  const token = getToken();
  const res = await fetch(`/api/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...args, ...(token ? { token } : {}) }),
  });
  const data = (await res.json().catch(() => null)) as
    | { error?: string }
    | Record<string, unknown>
    | null;
  if (!res.ok) {
    throw new Error(
      (data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : null) ?? `请求失败（HTTP ${res.status}），稍后再试`,
    );
  }
  return data;
}

export const api = new Proxy({} as ActionClient, {
  get(_target, prop) {
    if (typeof prop !== "string") return undefined;
    return (args: Record<string, unknown> = {}) => callAction(prop, args);
  },
});

export type ApiResponse<T, K extends keyof T> = Awaited<
  ReturnType<Extract<T[K], (...args: never[]) => unknown>>
>;
export type ApiRequest<T, K extends keyof T> = Parameters<
  Extract<T[K], (...args: never[]) => unknown>
>[0];
