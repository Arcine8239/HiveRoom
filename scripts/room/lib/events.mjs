// Agent room: the event line. A session prints one `ROOM_EVENT {json}` line when something happens (it read the map, sent a message,
// changed state, deployed); the chief of staff and the Room View pick those lines out of session output. `file_read` records a direct read of a file that `room read` named.
// Plain Node 22, no dependencies.

// `skill` = a skill was loaded (detail: its name); `ruflo` = what Ruflo holds in the sender's checkout (detail: JSON counts). The gate and the audit read both.
export const EVENT_KINDS = ["map_read", "file_read", "message", "state", "deploy", "skill", "ruflo"];

const PREFIX = "ROOM_EVENT ";

/** One event as one line: the exact prefix `ROOM_EVENT `, then the event as JSON. */
export function formatEvent({ agent, kind, detail, at }) {
  return PREFIX + JSON.stringify({ agent, kind, detail, at });
}

/** Every well-formed event line in `text`, in order. Other lines, and lines whose JSON is broken or is not an object, are skipped. */
export function parseEvents(text) {
  const events = [];
  for (const line of String(text ?? "").split("\n")) {
    const l = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (!l.startsWith(PREFIX)) continue;
    try {
      const event = JSON.parse(l.slice(PREFIX.length));
      if (event && typeof event === "object" && !Array.isArray(event)) events.push(event);
    } catch {
      // a half-written line: skip it
    }
  }
  return events;
}
