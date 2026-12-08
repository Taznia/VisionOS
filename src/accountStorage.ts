const KEYS = [
  "auralis.sensitivity", "auralis.show-landmarks", "auralis.reduced-motion",
  "visionos.gestures", "visionos.calibration"
];

export type Preferences = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function accountStorage(accountId: string): Preferences {
  const storage = window.localStorage;
  const prefix = `visionos.account.${accountId}.`;
  // Keep pre-sign-in preferences with the first signed-in account on this browser.
  if (!storage.getItem("visionos.preferences-owner")) {
    for (const key of KEYS) {
      const oldValue = storage.getItem(key);
      if (oldValue !== null && storage.getItem(prefix + key) === null) storage.setItem(prefix + key, oldValue);
    }
    storage.setItem("visionos.preferences-owner", accountId);
  }
  return {
    getItem: (key) => storage.getItem(prefix + key),
    setItem: (key, value) => storage.setItem(prefix + key, value),
    removeItem: (key) => storage.removeItem(prefix + key)
  };
}
