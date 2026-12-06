const MAX_PENDING_BYTES = 512 * 1024;
const MAX_PENDING_EVENTS = 256;
const STALL_MS = 60000;
const CLOSE_GRACE_MS = 2000;

export function eventFrame(type, value) {
  const data = JSON.stringify(value);
  const wire = `event: ${type}\ndata: ${data}\n\n`;
  return { wire, bytes: Buffer.byteLength(wire), data };
}

const resync = eventFrame('resync', {});

export class EventClient {
  constructor(response, remove, now = () => performance.now()) {
    this.response = response;
    this.now = now;
    this.connectedAt = now();
    this.blockedAt = null;
    this.pending = [];
    this.latest = new Map();
    this.bytes = 0;
    this.heartbeat = null;
    this.needsSync = false;
    this.closed = new Promise(resolve => {
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearTimeout(this.closeTimer); this.clear(); remove(); resolve();
      };
      response.once('close', cleanup);
      response.once('error', () => { cleanup(); response.destroy(); });
    });
    response.on('drain', () => this.drain());
  }

  clear() {
    this.pending.length = 0;
    this.latest.clear();
    this.heartbeat = null;
    this.bytes = 0;
  }

  write(frame) {
    if (!this.response.write(frame.wire)) this.blockedAt = this.now();
  }

  send(frame, { key, heartbeat = false } = {}) {
    if (this.response.destroyed || this.response.writableEnded) return;
    if (this.blockedAt === null && !this.needsSync) { this.write(frame); return; }
    if (heartbeat) {
      if (this.now() - this.blockedAt >= STALL_MS) {
        console.warn(`[pelican-bench] SSE close: stalled; queued=${this.pending.length + this.latest.size} queuedBytes=${this.bytes} writableBytes=${this.response.writableLength} connectedMs=${Math.round(this.now() - this.connectedAt)}`);
        this.end();
      } else this.heartbeat = frame;
      return;
    }
    if (this.needsSync) return;
    if (key) {
      this.bytes -= this.latest.get(key)?.bytes || 0;
      this.latest.delete(key);
      if (this.fits(frame)) { this.latest.set(key, frame); this.bytes += frame.bytes; }
      return;
    }
    while (!this.fits(frame) && this.latest.size) {
      const oldest = this.latest.keys().next().value;
      this.bytes -= this.latest.get(oldest).bytes;
      this.latest.delete(oldest);
    }
    if (this.fits(frame)) { this.pending.push(frame); this.bytes += frame.bytes; }
    else {
      this.clear();
      this.needsSync = true;
    }
  }

  fits(frame) {
    return this.pending.length + this.latest.size < MAX_PENDING_EVENTS && this.bytes + frame.bytes <= MAX_PENDING_BYTES;
  }

  drain() {
    if (this.response.destroyed || this.response.writableEnded) return;
    this.blockedAt = null;
    if (this.heartbeat) {
      const frame = this.heartbeat;
      this.heartbeat = null;
      this.write(frame);
    }
    if (this.blockedAt === null && this.needsSync) {
      this.needsSync = false;
      this.write(resync);
    }
    while (this.blockedAt === null && (this.pending.length || this.latest.size)) {
      const key = this.pending.length ? null : this.latest.keys().next().value;
      const frame = key === null ? this.pending.shift() : this.latest.get(key);
      if (key !== null) this.latest.delete(key);
      this.bytes -= frame.bytes;
      this.write(frame);
    }
  }

  end(frame) {
    if (this.response.destroyed || this.response.writableEnded) return this.closed;
    this.clear();
    this.closeTimer = setTimeout(() => this.response.destroy(), CLOSE_GRACE_MS);
    this.closeTimer.unref?.();
    this.response.end(frame?.wire);
    return this.closed;
  }
}
