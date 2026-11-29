import { describe, expect, it } from "vitest";
import { isAsset, parseServerEvent } from "./validate";

const frame = {
  type: "frame",
  data: {
    version: 1,
    sessionId: "test",
    sequence: 1,
    timestamp: 1,
    mouth: 0.5,
    gestureId: 0,
    gesture: null,
    expressions: {},
    bones: { head: [0, 0, 0, 1] },
  },
};
describe("service message validation", () => {
  it("accepts valid frames and rejects non-finite or malformed motion", () => {
    expect(parseServerEvent(frame).type).toBe("frame");
    expect(() => parseServerEvent({ ...frame, data: { ...frame.data, mouth: NaN } })).toThrow();
    expect(() =>
      parseServerEvent({ ...frame, data: { ...frame.data, bones: { head: [0, 1] } } }),
    ).toThrow();
    expect(() => parseServerEvent({ type: "frame", data: null })).toThrow();
  });
  it("rejects remote resource URLs even when metadata is otherwise valid", () => {
    const asset = {
      id: "00000000-0000-0000-0000-000000000000.png",
      name: "background",
      kind: "background",
      mime: "image/png",
      width: 10,
      height: 10,
      author: null,
      license: null,
      url: "https://example.com/picture.png",
    };
    expect(isAsset(asset)).toBe(false);
    expect(isAsset({ ...asset, url: `/api/assets/${asset.id}` })).toBe(true);
  });
});
