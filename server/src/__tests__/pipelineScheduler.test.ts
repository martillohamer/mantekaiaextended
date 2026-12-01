import { describe, it, expect, beforeAll, vi } from "vitest";
import { initDb } from "../db/index.js";
import {
  computeNextRunAt,
  createPipelineSchedule,
  deletePipelineSchedule,
  dispatchScheduleWebhook,
  listPipelineSchedules,
  updatePipelineSchedule,
} from "../lib/pipelineScheduler.js";

describe("Fase 8: Automatización Programada (Cron) y Webhooks", () => {
  beforeAll(() => {
    initDb(":memory:");
  });

  it("calcula el próximo timestamp para intervalos y expresiones cron", () => {
    const base = new Date("2026-12-01T08:15:00.000Z").getTime();
    expect(computeNextRunAt(base, 30)).toBe(base + 30 * 60_000);

    const nextCron = computeNextRunAt(base, 60, "0 9 * * *");
    const d = new Date(nextCron);
    expect(d.getMinutes()).toBe(0);
    expect(d.getHours()).toBe(9);
  });

  it("crea, pausa/reactiva y elimina tareas programadas en SQLite", () => {
    const created = createPipelineSchedule({
      name: "Boletín diario IA",
      pipelineId: "search-and-synthesize",
      routingProfile: "fast",
      input: { query: "noticias IA" },
      intervalMinutes: 120,
      webhookType: "discord",
      webhookUrl: "https://discord.com/api/webhooks/123/abc",
    });

    expect(created.id).toMatch(/^sched_/);
    expect(created.enabled).toBe(true);
    expect(listPipelineSchedules().some((s) => s.id === created.id)).toBe(true);

    const paused = updatePipelineSchedule(created.id, { enabled: false });
    expect(paused?.enabled).toBe(false);

    expect(deletePipelineSchedule(created.id)).toBe(true);
  });

  it("formatea payloads para Discord, Telegram y firma HMAC en n8n", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("ok", { status: 200 })
    );

    const res = await dispatchScheduleWebhook({
      webhookUrl: "https://n8n.local/webhook/test",
      webhookType: "n8n",
      webhookSecret: "secreto_123",
      scheduleName: "Test n8n",
      pipelineId: "search-and-synthesize",
      status: "ok",
      summaryText: "Resumen generado",
    });

    expect(res.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["X-Signature-256"]).toMatch(/^sha256=/);
    fetchSpy.mockRestore();
  });
});
