/**
 * Token-bucket rate limiter to respect Byte City's 10 req/s per-run
 * and 10 req/s out-of-run document limits.
 */
export class TokenBucketRateLimiter {
  private readonly capacity: number;
  private readonly refillRatePerMs: number;
  private readonly buckets = new Map<string, { tokens: number; lastRefill: number }>();

  constructor(requestsPerSecond = 9) {
    this.capacity = requestsPerSecond;
    this.refillRatePerMs = requestsPerSecond / 1000;
  }

  async acquire(bucketKey: string): Promise<void> {
    while (true) {
      const now = Date.now();
      let bucket = this.buckets.get(bucketKey);
      if (!bucket) {
        bucket = { tokens: this.capacity, lastRefill: now };
        this.buckets.set(bucketKey, bucket);
      }

      const elapsed = Math.max(0, now - bucket.lastRefill);
      bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillRatePerMs);
      bucket.lastRefill = now;

      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return;
      }

      const waitMs = Math.ceil((1 - bucket.tokens) / this.refillRatePerMs);
      await sleep(Math.max(10, waitMs));
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
