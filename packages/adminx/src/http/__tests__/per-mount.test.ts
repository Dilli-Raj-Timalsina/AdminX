import { describe, expect, it, vi } from "vitest";

import { perMountPath } from "../per-mount";

describe("perMountPath", () => {
  it("builds once for each mount path", () => {
    const build = vi.fn((mountPath: string) => ({ api: `${mountPath}/api` }));
    const forMount = perMountPath(build);
    expect(forMount("/a")).toEqual({ api: "/a/api" });
    expect(forMount("")).toEqual({ api: "/api" });
    expect(forMount("/a")).toBe(forMount("/a"));
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("holds at most 100 mount paths", () => {
    const build = vi.fn((mountPath: string) => mountPath);
    const forMount = perMountPath(build);
    for (let index = 0; index < 100; index++) forMount(`/${index}`);
    forMount("/0");
    expect(build).toHaveBeenCalledTimes(100);

    forMount("/one-more"); // Clears the others.
    forMount("/0");
    expect(build).toHaveBeenCalledTimes(102);
  });
});
