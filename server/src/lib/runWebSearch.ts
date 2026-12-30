import net from "node:net";
import { z } from "zod";
import { responseCache, DEFAULT_SEARCH_CACHE_TTL_MS } from "./responseCache.js";
import {
  MemoryRedactionVault,
  buildZeroLeakReceipt,
  type ZeroLeakReceipt,
} from "./redact.js";

export const webSearchSchema = z.object({
  query: z.string().min(1, "La consulta de busqueda (query) no puede estar vacia"),
  maxResults: z.number().int().min(1).max(15).optional().default(6),
  categories: z.string().optional(),
  language: z.string().optional(),
  timeRange: z.enum(["day", "week", "month", "year"]).optional(),
  bypassCache: z.boolean().optional(),
  cacheTtlMs: z.number().int().min(1000).max(86_400_000).optional(),
  strictPrivateSearch: z.boolean().optional(),
});

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  engine: string;
}

export interface WebSearchRunResult {
  query: string;
  results: SearchHit[];
  text: string;
  routedPlatform: string;
  routedModel: string;
  latencyMs: number;
  cached?: boolean;
  privacyReceipt: ZeroLeakReceipt;
}

const DEFAULT_TOR_SOCKS_HOST = process.env.SEARVGA_TOR_HOST || "searvga_tor";
const DEFAULT_TOR_SOCKS_PORT = Number(process.env.SEARVGA_TOR_PORT || 9150) || 9150;

function isStrictPrivateSearchEnabled(explicit?: boolean): boolean {
  if (typeof explicit === "boolean") return explicit;
  const raw = String(process.env.SEARVGA_STRICT_PRIVATE_SEARCH || "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

async function checkTcpReachable(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

export async function runWebSearch(rawInput: unknown): Promise<WebSearchRunResult> {
  const parsed = webSearchSchema.parse(rawInput);
  const start = Date.now();
  const vault = new MemoryRedactionVault();
  const strictPrivateSearch = isStrictPrivateSearchEnabled(parsed.strictPrivateSearch);
  const torPort = DEFAULT_TOR_SOCKS_PORT;

  try {
    const rawQuery = parsed.query.trim();
    const redactedQuery = vault.redact(rawQuery);

    const cacheKey = responseCache.buildKey("search", {
      q: redactedQuery.toLowerCase(),
      maxResults: parsed.maxResults,
      categories: parsed.categories ?? null,
      language: parsed.language ?? null,
      timeRange: parsed.timeRange ?? null,
      strictPrivateSearch,
    });

    const torSocksReachable = await checkTcpReachable(DEFAULT_TOR_SOCKS_HOST, torPort);

    if (strictPrivateSearch && !torSocksReachable) {
      const receipt = buildZeroLeakReceipt({
        vault,
        strictPrivateSearch: true,
        searvgaUsed: false,
        coreReachable: false,
        torSocksReachable: false,
        torSocksPort: torPort,
        blockedByPolicy: true,
      });
      throw Object.assign(
        new Error("Busqueda bloqueada por politica Zero-Leak: searvga_tor no disponible"),
        {
          status: 503,
          routedPlatform: "searxng",
          routedModel: "searvga-core",
          privacyReceipt: receipt,
        },
      );
    }

    if (!parsed.bypassCache) {
      const hit = responseCache.get<Omit<WebSearchRunResult, "latencyMs" | "cached">>(cacheKey);
      if (hit) {
        return {
          ...hit,
          latencyMs: Math.max(1, Date.now() - start),
          cached: true,
          privacyReceipt: {
            ...hit.privacyReceipt,
            generatedAt: new Date().toISOString(),
            vaultDisposed: true,
          },
        };
      }
    }

    const baseUrl = (process.env.SEARXNG_URL || "http://127.0.0.1:8889").replace(/\/+$/, "");

    const url = new URL(`${baseUrl}/search`);
    url.searchParams.set("q", redactedQuery);
    url.searchParams.set("format", "json");
    if (parsed.categories) url.searchParams.set("categories", parsed.categories);
    if (parsed.language) url.searchParams.set("language", parsed.language);
    if (parsed.timeRange) url.searchParams.set("time_range", parsed.timeRange);

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const receipt = buildZeroLeakReceipt({
        vault,
        strictPrivateSearch,
        searvgaUsed: false,
        coreReachable: false,
        torSocksReachable,
        torSocksPort: torPort,
        blockedByPolicy: false,
      });
      throw Object.assign(
        new Error(`Error de conexion con SearXNG (${baseUrl}): ${msg}`),
        {
          routedPlatform: "searxng",
          routedModel: "searvga-core",
          privacyReceipt: receipt,
        },
      );
    }

    if (!res.ok) {
      const receipt = buildZeroLeakReceipt({
        vault,
        strictPrivateSearch,
        searvgaUsed: false,
        coreReachable: true,
        torSocksReachable,
        torSocksPort: torPort,
        blockedByPolicy: false,
      });
      throw Object.assign(new Error(`SearXNG devolvio HTTP ${res.status}`), {
        status: res.status >= 500 ? 502 : res.status,
        routedPlatform: "searxng",
        routedModel: "searvga-core",
        privacyReceipt: receipt,
      });
    }

    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string; engine?: string }>;
    };

    const hits: SearchHit[] = (Array.isArray(data.results) ? data.results : [])
      .slice(0, parsed.maxResults)
      .map((item) => ({
        title: String(item.title || "Sin titulo").trim(),
        url: String(item.url || "").trim(),
        snippet: String(item.content || "").trim(),
        engine: String(item.engine || "searxng").trim(),
      }));

    const formattedLines =
      hits.length > 0
        ? hits.map((h, i) => `[${i + 1}] ${h.title} (${h.url})\n${h.snippet}`).join("\n\n")
        : "No se encontraron resultados web relevantes.";

    const text = `Resultados de busqueda web (SearXNG) para "${redactedQuery}":\n\n${formattedLines}`;

    const privacyReceipt = buildZeroLeakReceipt({
      vault,
      strictPrivateSearch,
      searvgaUsed: true,
      coreReachable: true,
      torSocksReachable,
      torSocksPort: torPort,
      blockedByPolicy: false,
    });

    const payload: Omit<WebSearchRunResult, "latencyMs" | "cached"> = {
      query: redactedQuery,
      results: hits,
      text,
      routedPlatform: "searxng",
      routedModel: "searvga-core",
      privacyReceipt,
    };

    responseCache.set("search", cacheKey, payload, parsed.cacheTtlMs ?? DEFAULT_SEARCH_CACHE_TTL_MS);

    vault.dispose();
    return {
      ...payload,
      privacyReceipt: { ...privacyReceipt, vaultDisposed: true },
      latencyMs: Date.now() - start,
      cached: false,
    };
  } finally {
    if (!vault.isDisposed()) vault.dispose();
  }
}
