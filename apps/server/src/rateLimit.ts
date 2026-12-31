export interface RateLimitRule {
  windowMs: number;
  max: number;
}

export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();

  allow(key: string, rule: RateLimitRule, now = Date.now()): boolean {
    const cutoff = now - rule.windowMs;
    const list = this.buckets.get(key) ?? [];
    const recent = list.filter((ts) => ts > cutoff);
    if (recent.length >= rule.max) {
      this.buckets.set(key, recent);
      return false;
    }
    recent.push(now);
    this.buckets.set(key, recent);
    return true;
  }

  prune(now = Date.now(), maxWindowMs = 60_000): void {
    const cutoff = now - maxWindowMs;
    for (const [key, list] of this.buckets.entries()) {
      const recent = list.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, recent);
      }
    }
  }
}

export const RATE_LIMITS = {
  createRoom: { windowMs: 60_000, max: 12 },
  previewRoom: { windowMs: 60_000, max: 60 },
  joinRoom: { windowMs: 60_000, max: 30 },
  wsMessage: { windowMs: 10_000, max: 60 },
} as const satisfies Record<string, RateLimitRule>;
