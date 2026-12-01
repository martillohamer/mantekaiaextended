export interface SessionMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  pipelineId?: string;
}

export interface SessionRecord {
  sessionId: string;
  messages: SessionMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface SessionSummary {
  sessionId: string;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
  lastPreview: string;
}

class SessionMemoryStore {
  private sessions = new Map<string, SessionRecord>();
  private maxSessions = 200;
  private maxMessagesPerSession = 20;
  private ttlMs = 60 * 60 * 1000;

  private prune(now = Date.now()): void {
    for (const [id, rec] of this.sessions.entries()) {
      if (now - rec.updatedAt > this.ttlMs) {
        this.sessions.delete(id);
      }
    }
  }

  getMessages(sessionId: string, now = Date.now()): SessionMessage[] {
    this.prune(now);
    const rec = this.sessions.get(sessionId);
    if (!rec) return [];
    return [...rec.messages];
  }

  appendTurn(
    sessionId: string,
    userText: string,
    assistantText: string,
    pipelineId?: string,
    now = Date.now(),
  ): SessionRecord {
    this.prune(now);
    let rec = this.sessions.get(sessionId);
    if (!rec) {
      if (this.sessions.size >= this.maxSessions) {
        const oldestKey = this.sessions.keys().next().value;
        if (oldestKey !== undefined) this.sessions.delete(oldestKey);
      }
      rec = {
        sessionId,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
    }

    if (userText.trim()) {
      rec.messages.push({
        role: "user",
        content: userText.trim(),
        timestamp: now,
        pipelineId,
      });
    }
    if (assistantText.trim()) {
      rec.messages.push({
        role: "assistant",
        content: assistantText.trim(),
        timestamp: now,
        pipelineId,
      });
    }

    if (rec.messages.length > this.maxMessagesPerSession) {
      rec.messages = rec.messages.slice(-this.maxMessagesPerSession);
    }

    rec.updatedAt = now;
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, rec);
    return rec;
  }

  clear(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  listSummaries(now = Date.now()): SessionSummary[] {
    this.prune(now);
    const out: SessionSummary[] = [];
    for (const rec of this.sessions.values()) {
      const last = rec.messages[rec.messages.length - 1];
      out.push({
        sessionId: rec.sessionId,
        messageCount: rec.messages.length,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
        lastPreview: last ? last.content.slice(0, 120) : "",
      });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

export const sessionMemory = new SessionMemoryStore();
