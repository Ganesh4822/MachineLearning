import { describe, expect, it } from "vitest";
import { findChirps } from "./chirps.ts";

const RATE = 8000;
const PLAYED = [0, 1, 2, 3, 4, 5];

/** The same chirp as in the app, written down separately: from 900 to 3000 Hz in a twentieth of a second. */
const chirpAt = (time: number) => (time < 0 || time > 0.05 ? 0 : Math.sin(2 * Math.PI * (900 * time + 21000 * time ** 2)) * Math.sin(20 * Math.PI * time) ** 2);

let seed = 3;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 1073741824 - 1;

/** What a microphone hears of the chirps. `delays` has one for each, or null if it was lost. */
function recording(delays: (number | null)[], { loud = 0.1, noise = 0.001, other = (_: number): number => 0 } = {}) {
  return Float32Array.from({ length: RATE * 7 }, (_, i) => {
    const time = i / RATE;
    return delays.reduce((sum: number, delay, n) => sum + (delay === null ? 0 : loud * chirpAt(time - PLAYED[n]! - delay)), 0) + noise * random() + other(time);
  });
}

describe("finding chirps in a recording", () => {
  for (const delay of [0.012, 0.18, 0.437])
    it(`measures a delay of ${delay * 1000} ms`, () => {
      const found = findChirps(recording(Array(6).fill(delay)), PLAYED)!;
      expect(Math.abs(found.delay - delay)).toBeLessThan(0.001);
      expect(found.loud).toBeCloseTo(0.1, 2);
    });

  it("finds them when they are fainter than the noise around them", () => {
    const found = findChirps(recording(Array(6).fill(0.2), { loud: 0.004, noise: 0.01 }), PLAYED)!;
    expect(Math.abs(found.delay - 0.2)).toBeLessThan(0.002);
  });

  it("copes with the first one being lost, and with a little unsteadiness, as with Bluetooth", () => {
    const found = findChirps(recording([null, 0.243, 0.25, 0.247, 0.252, 0.25]), PLAYED)!;
    expect(Math.abs(found.delay - 0.25)).toBeLessThan(0.005);
  });

  it("isn't fooled by someone humming or by a bang", () => {
    const hum = (time: number) => 0.05 * [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].reduce((sum, h) => sum + Math.sin(2 * Math.PI * 220 * h * time) / h, 0);
    const bang = (time: number) => (time > 2.3 ? 0.9 * Math.exp((2.3 - time) * 60) * random() : 0);
    const found = findChirps(recording(Array(6).fill(0.15), { loud: 0.03, other: (t) => hum(t) + bang(t) }), PLAYED)!;
    expect(Math.abs(found.delay - 0.15)).toBeLessThan(0.002);
    expect(findChirps(recording(Array(6).fill(null), { other: (t) => hum(t) + bang(t) }), PLAYED)).toBeNull();
  });

  it("says so when there is nothing to hear", () => {
    for (let i = 0; i < 20; i++) expect(findChirps(recording(Array(6).fill(null), { noise: 0.01 }), PLAYED)).toBeNull();
    expect(findChirps(recording(Array(6).fill(null), { noise: 0 }), PLAYED)).toBeNull();
  });
});
