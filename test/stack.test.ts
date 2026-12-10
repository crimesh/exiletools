import { describe, expect, it } from "vite-plus/test";
import { shortAmount, unitPrice } from "../src/lib/trade";

describe("unitPrice", () => {
  it("divides a stack price by the stack size", () => {
    expect(unitPrice({ price: { amount: 400, currency: "exalted" }, stackSize: 20 })).toEqual({
      each: 20,
      size: 20,
      currency: "exalted",
    });
  });

  it("has nothing to say for gear or for a lone item", () => {
    expect(unitPrice({ price: { amount: 2, currency: "exalted" } })).toBeUndefined();
    expect(unitPrice({ price: { amount: 2, currency: "exalted" }, stackSize: 1 })).toBeUndefined();
    expect(unitPrice({ stackSize: 20 })).toBeUndefined();
  });
});

describe("shortAmount", () => {
  it("keeps the significant decimals of a cheap unit price", () => {
    expect(shortAmount(20)).toBe("20");
    expect(shortAmount(2.5)).toBe("2.5");
    expect(shortAmount(0.3333333)).toBe("0.333");
    expect(shortAmount(0.5)).toBe("0.5");
    expect(shortAmount(0.05)).toBe("0.05");
    // 1 divine over a large stack must not round to a bare "0.".
    expect(shortAmount(0.0005)).toBe("<0.001");
  });
});
