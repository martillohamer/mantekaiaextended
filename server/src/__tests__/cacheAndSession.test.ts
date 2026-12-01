import { describe, it, expect, beforeEach } from "vitest";
import { responseCache } from "../lib/responseCache.js";
import { sessionMemory } from "../lib/sessionMemory.js";

describe("Fase 5: Caché TTL y Memoria de Sesión", () => {
  beforeEach(() => {
    responseCache.clear();
  });

  it("almacena y recupera entradas en caché antes de expirar el TTL", () => {
    const key = responseCache.buildKey("search", { q: "linux kernel", maxResults: 5 });
    expect(responseCache.get(key, 1000)).toBeNull();

    responseCache.set("search", key, { hits: ["a", "b"] }, 10_000, 1000);
    const hit = responseCache.get<{ hits: string[] }>(key, 5000);
    expect(hit).toEqual({ hits: ["a", "b"] });

    // Expirado tras TTL
    expect(responseCache.get(key, 12_000)).toBeNull();
  });

  it("mantiene ventana deslizante de mensajes por sessionId y permite limpiar", () => {
    const sid = "ses_test_phase5";
    sessionMemory.clear(sid);

    sessionMemory.appendTurn(sid, "Hola, analiza Docker", "Docker usa contenedores ligeros.", "search-and-synthesize");
    sessionMemory.appendTurn(sid, "¿Y qué hay de SearXNG?", "SearXNG es un metabuscador privado.", "search-and-synthesize");

    const msgs = sessionMemory.getMessages(sid);
    expect(msgs).toHaveLength(4);
    expect(msgs[0].role).toBe("user");
    expect(msgs[3].content).toContain("SearXNG");

    expect(sessionMemory.clear(sid)).toBe(true);
    expect(sessionMemory.getMessages(sid)).toHaveLength(0);
  });
});
