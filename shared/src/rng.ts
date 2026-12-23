/**
 * SeededRNG - Xorshift32 deterministic random number generator
 * Used for reproducible ball simulation in the cricket simulator.
 */

export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    // Mix the seed using splitmix32 to avoid correlation for small seeds
    let z = (seed + 0x9e3779b9) >>> 0;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    z = (z ^ (z >>> 16)) >>> 0;
    this.state = z === 0 ? 0x9e3779b9 : z;
  }

  /**
   * Generate next random 32-bit unsigned integer using xorshift32
   */
  nextUint32(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }

  /**
   * Generate next random float in [0, 1)
   */
  nextFloat(): number {
    return this.nextUint32() / 0x100000000; // 2^32
  }

  /**
   * Generate next random integer in [min, max] inclusive
   */
  nextInt(min: number, max: number): number {
    if (min > max) throw new Error('min must be <= max');
    const range = max - min + 1;
    return min + Math.floor(this.nextFloat() * range);
  }

  /**
   * Get current seed/state for debugging
   */
  getState(): number {
    return this.state;
  }

  /**
   * Reset to a new seed
   */
  setSeed(seed: number): void {
    this.state = seed >>> 0;
    if (this.state === 0) {
      this.state = 0x9e3779b9;
    }
  }
}

/**
 * Create a seeded RNG from a string (useful for match-based seeding)
 */
export function createRngFromString(str: string): SeededRNG {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return new SeededRNG(hash >>> 0);
}