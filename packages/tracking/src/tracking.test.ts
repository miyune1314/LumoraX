import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { mouthFromRms, smooth } from "./audio";
import { directionRotation, Retargeter } from "./retarget";

describe("audio", () => {
  it("closes below the gate and saturates at one", () => {
    expect(mouthFromRms(0.01, 0.02, 8)).toBe(0);
    expect(mouthFromRms(1, 0.02, 8)).toBe(1);
  });
  it("uses elapsed time rather than frame count", () => {
    let x = 0;
    for (let i = 0; i < 60; i++) x = smooth(x, 1, 1 / 60, 0.1);
    expect(x).toBeCloseTo(smooth(0, 1, 1, 0.1), 10);
  });
});
describe("retargeting", () => {
  it("rotates a rest direction to the observed direction", () => {
    const q = directionRotation(new Vector3(1, 0, 0), new Vector3(0, 1, 0));
    const p = new Vector3(1, 0, 0).applyQuaternion(q);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(1);
  });
  it("emits no stale bones when detection is lost", () => {
    const result = new Retargeter().map({ face: [], blendshapes: {}, pose: [], hands: [] }, false);
    expect(result.bones).toEqual({});
    expect(result.mouth).toBe(0);
    expect(result.face).toBe(false);
  });
});
