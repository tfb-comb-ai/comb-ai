




function storageWorks(): boolean {
  try {
    window.localStorage.getItem("pev2:probe");
    return true;
  } catch {
    return false;
  }
}

if (!storageWorks()) {
  const data = new Map<string, string>();
  const memory: Storage = {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(String(key)) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(String(key)),
    setItem: (key, value) => void data.set(String(key), String(value)),
  };
  Object.defineProperty(window, "localStorage", { value: memory, configurable: true });
}
