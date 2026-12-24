const MAX_CACHED_MOUNTS = 100;

/**
 * Builds something that depends on the path AdminX is mounted at, such as "" or "/backoffice", once for each mount
 * path, the first time it's asked for there. A mount path with parameters, such as "/:tenant", has many, so the
 * cache is cleared when it fills up rather than growing without bound.
 */
export const perMountPath = <T>(build: (mountPath: string) => T): ((mountPath: string) => T) => {
  const built = new Map<string, T>();
  return (mountPath) => {
    const cached = built.get(mountPath);
    if (cached !== undefined) return cached;
    const value = build(mountPath);
    if (built.size >= MAX_CACHED_MOUNTS) built.clear();
    built.set(mountPath, value);
    return value;
  };
};
