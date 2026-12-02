// clock.ts — injectable time source (design §Clock).
// Pure: no Date.now() scattered through engine code; every time-reading
// function accepts a Clock (or an explicit asOf: Date) as its last parameter.
// Tests inject fixed clocks; hosts inject systemClock. No side effects here.

/**
 * A monotonic-ish time source abstraction. `now()` returns a fresh Date each
 * call; the engine never constructs `new Date()` internally except via an
 * injected Clock.
 */
export type Clock = {
  now: () => Date;
};

/** The real-time clock, used by hosts (CLI daemon, Edge Functions, DemoPort). */
export const systemClock: Clock = {
  now: () => new Date(),
};
