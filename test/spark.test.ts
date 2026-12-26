import { describe, expect, it } from "vite-plus/test";
import { sparkChange } from "../src/features/economy/display";

describe("sparkChange", () => {
  it("measures the same points the sparkline draws", () => {
    // Eight points: only the last seven are on the sparkline, so the first is ignored.
    const points = [100, 200, 300, 400, 500, 600, 700, 770].map((price) => ({
      epoch: 0,
      price,
      volume: 1000,
    }));
    expect(sparkChange(points)).toBeCloseTo(285);
  });

  it("hides a move whose ends traded too thinly", () => {
    const points = [
      { epoch: 0, price: 1, volume: 4 },
      { epoch: 1, price: 100, volume: 2000 },
    ];
    expect(sparkChange(points)).toBeUndefined();
  });

  it("is undefined without a first price to divide by", () => {
    expect(sparkChange([])).toBeUndefined();
    expect(sparkChange([{ epoch: 0, price: 0, volume: 1000 }])).toBeUndefined();
  });
});
