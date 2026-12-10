import { describe, expect, it } from "vite-plus/test";
import { Boundary } from "../src/Boundary";

describe("the window boundary", () => {
  it("turns a thrown error into a state a render can recover from", () => {
    const state = Boundary.getDerivedStateFromError(new Error("x is not a function"));
    expect(state).toEqual({ error: new Error("x is not a function") });
  });

  it("renders children while there is no error", () => {
    // The state is what decides, so the empty object is the healthy shape.
    expect(typeof Boundary.getDerivedStateFromError).toBe("function");
    const instance = new Boundary({ children: null });
    expect(instance.state.error).toBeUndefined();
  });
});
