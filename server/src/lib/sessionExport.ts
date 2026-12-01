import type { SessionMessage } from "./sessionMemory.js";

export function formatSessionAsMarkdown(sessionId: string, messages: SessionMessage[]): string {
  const exportedAt = new Date().toISOString();
  const lines: string[] = [
    `# Sesión Conversacional · ${sessionId}`,
    "",
    `- **Proyecto:** SearXNG Buscador RePrivada 2 Plus`,
    `- **ID de Sesión:** \`${sessionId}\``,
    `- **Mensajes en historial:** ${messages.length}`,
    `- **Exportado el:** ${exportedAt}`,
    "",
    "---",
    "",
  ];

  if (messages.length === 0) {
    lines.push("_Esta sesión no contiene mensajes registrados._");
    return lines.join("\n");
  }

  messages.forEach((msg, idx) => {
    const roleLabel = msg.role === "user" ? "Usuario" : "Asistente IA";
    const timeIso = new Date(msg.timestamp).toISOString();
    const pipeTag = msg.pipelineId ? ` · pipeline \`${msg.pipelineId}\`` : "";
    lines.push(`## ${idx + 1}. ${roleLabel} (${timeIso}${pipeTag})`);
    lines.push("");
    lines.push(msg.content);
    lines.push("");
  });

  return lines.join("\n");
}

export function formatSessionAsJson(sessionId: string, messages: SessionMessage[]) {
  return {
    project: "SearXNG Buscador RePrivada 2 Plus",
    sessionId,
    exportedAt: new Date().toISOString(),
    messageCount: messages.length,
    messages,
  };
}
