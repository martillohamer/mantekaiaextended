export type FlightEventType =
  | "ttft_race"
  | "stream_stall"
  | "mid_stream_error"
  | "cooldown_block"
  | "error";

export interface FlightEvent {
  id: number;
  ts: string;
  requestId?: string;
  type: FlightEventType;
  platform: string;
  modelId: string;
  latencyMs?: number;
  winner?: "primary" | "secondary";
  savedMs?: number;
  detail?: string;
}

export interface FlightRecorderStats {
  totalRecorded: number;
  buffered: number;
  maxSize: number;
  lastEventAt: string | null;
}

const MAX_EVENTS = Math.max(20, Number(process.env.FLIGHT_RECORDER_MAX ?? 100) || 100);
const MAX_DETAIL_LEN = 240;
const _events: FlightEvent[] = [];
let _seq = 0;
let _lastEventAt: string | null = null;

export function sanitizeDetail(raw?: string): string | undefined {
  if (raw == null) return undefined;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(sk|gsk|pk|rk)-[A-Za-z0-9_-]{10,}\b/g, "$1-[REDACTED]")
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED]")
    .replace(/(api[_-]?key|x-admin-key|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > MAX_DETAIL_LEN ? `${cleaned.slice(0, MAX_DETAIL_LEN)}...` : cleaned;
}

export function recordFlightEvent(event: Omit<FlightEvent, "id" | "ts">): FlightEvent {
  _seq += 1;
  const detail = sanitizeDetail(event.detail);
  const entry: FlightEvent = {
    id: _seq,
    ts: new Date().toISOString(),
    ...event,
    ...(detail !== undefined ? { detail } : {}),
  };
  if (detail === undefined) {
    delete entry.detail;
  }
  _events.push(entry);
  if (_events.length > MAX_EVENTS) {
    _events.shift();
  }
  _lastEventAt = entry.ts;
  return entry;
}

export function getFlightEvents(limit = 50): FlightEvent[] {
  const safeLimit = Math.max(1, Math.min(MAX_EVENTS, Math.floor(limit)));
  return _events.slice(-safeLimit).reverse();
}

export function getFlightRecorderStats(): FlightRecorderStats {
  return {
    totalRecorded: _seq,
    buffered: _events.length,
    maxSize: MAX_EVENTS,
    lastEventAt: _lastEventAt,
  };
}
