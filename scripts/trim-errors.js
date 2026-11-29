export class TrimCancelledError extends Error {
  constructor() { super("Trim cancelled."); this.name = "TrimCancelledError"; }
}

/** Thrown when the fast engine can't build a valid conversion, so the caller can fall back. */
export class TrimUnsupportedError extends Error {
  constructor(message) { super(message); this.name = "TrimUnsupportedError"; }
}
