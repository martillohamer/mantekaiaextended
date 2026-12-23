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
const _events: FlightEvent[] = [];
let _seq = 0;
let _lastEventAt: string | null = null;

export function recordFlightEvent(event: Omit<FlightEvent, "id" | "ts">): FlightEvent {
  _seq += 1;
  const entry: FlightEvent = {
    id: _seq,
    ts: new Date().toISOString(),
    ...event,
  };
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
