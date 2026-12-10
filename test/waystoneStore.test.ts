import { describe, expect, it, beforeEach } from "vite-plus/test";
import { useWaystones } from "../src/store/waystone";

beforeEach(() => useWaystones.setState({ profiles: [], active: undefined }));

describe("useWaystones", () => {
  it("saves a profile and hands its overrides to the checker", () => {
    useWaystones.getState().save("juicy", { abc: "good" });
    const id = useWaystones.getState().profiles[0]!.id;
    expect(useWaystones.getState().overrides()).toEqual({});
    useWaystones.getState().pick(id);
    expect(useWaystones.getState().overrides()).toEqual({ abc: "good" });
  });

  it("drops the active pick when its profile is deleted", () => {
    useWaystones.getState().save("gone", {});
    const id = useWaystones.getState().profiles[0]!.id;
    useWaystones.getState().pick(id);
    useWaystones.getState().remove(id);
    expect(useWaystones.getState().active).toBeUndefined();
    expect(useWaystones.getState().overrides()).toEqual({});
  });
});
