const KEYS = [
  "auralis.sensitivity", "auralis.show-landmarks", "auralis.reduced-motion",
  "visionos.gestures", "visionos.calibration"
];

export type Preferences = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function localPreferences(): Preferences {
  const storage = window.localStorage;
  const prefix = "visionos.local.";
  if (!storage.getItem("visionos.local.migrated")) {
    const previousOwner = storage.getItem("visionos.preferences-owner");
    for (const key of KEYS) {
      const oldKey = previousOwner ? `visionos.account.${previousOwner}.${key}` : key;
      const oldValue = storage.getItem(oldKey);
      if (oldValue !== null && storage.getItem(prefix + key) === null) storage.setItem(prefix + key, oldValue);
    }
    storage.setItem("visionos.local.migrated", "1");
  }
  return {
    getItem: (key) => storage.getItem(prefix + key),
    setItem: (key, value) => storage.setItem(prefix + key, value),
    removeItem: (key) => storage.removeItem(prefix + key)
  };
}
