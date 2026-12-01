import { z } from 'zod';

export const webSearchSchema = z.object({
  query: z.string().min(1, 'La consulta de busqueda (query) no puede estar vacia'),
  maxResults: z.number().int().min(1).max(15).optional().default(6),
  categories: z.string().optional(),
  language: z.string().optional(),
  timeRange: z.enum(['day', 'week', 'month', 'year']).optional(),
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
}

export async function runWebSearch(rawInput: unknown): Promise<WebSearchRunResult> {
  const parsed = webSearchSchema.parse(rawInput);
  const start = Date.now();
  const baseUrl = (process.env.SEARXNG_URL || 'http://127.0.0.1:8889').replace(/\/+$/, '');

  const url = new URL(`${baseUrl}/search`);
  url.searchParams.set('q', parsed.query);
  url.searchParams.set('format', 'json');
  if (parsed.categories) url.searchParams.set('categories', parsed.categories);
  if (parsed.language) url.searchParams.set('language', parsed.language);
  if (parsed.timeRange) url.searchParams.set('time_range', parsed.timeRange);

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw Object.assign(new Error(`Error de conexion con SearXNG (${baseUrl}): ${msg}`), {
      routedPlatform: 'searxng',
      routedModel: 'searvga-core',
    });
  }

  if (!res.ok) {
    throw Object.assign(new Error(`SearXNG devolvio HTTP ${res.status}`), {
      status: res.status >= 500 ? 502 : res.status,
      routedPlatform: 'searxng',
      routedModel: 'searvga-core',
    });
  }

  const data = (await res.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string; engine?: string }>;
  };

  const hits: SearchHit[] = (Array.isArray(data.results) ? data.results : [])
    .slice(0, parsed.maxResults)
    .map((item) => ({
      title: String(item.title || 'Sin titulo').trim(),
      url: String(item.url || '').trim(),
      snippet: String(item.content || '').trim(),
      engine: String(item.engine || 'searxng').trim(),
    }));

  const formattedLines =
    hits.length > 0
      ? hits.map((h, i) => `[${i + 1}] ${h.title} (${h.url})\n${h.snippet}`).join('\n\n')
      : 'No se encontraron resultados web relevantes.';

  const text = `Resultados de busqueda web (SearXNG) para "${parsed.query}":\n\n${formattedLines}`;

  return {
    query: parsed.query,
    results: hits,
    text,
    routedPlatform: 'searxng',
    routedModel: 'searvga-core',
    latencyMs: Date.now() - start,
  };
}
