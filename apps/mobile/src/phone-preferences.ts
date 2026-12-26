export type PhoneBetas = { editor: boolean; ai: boolean };
type DeviceStore = {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
};

export function phonePreferences(store: DeviceStore, origin: string, userId: string) {
  // SecureStore keys allow letters, digits, periods, dashes and underscores.
  const site = Array.from(origin, c => c.codePointAt(0)!.toString(16).padStart(6, "0")).join("");
  const prefix = `doca.phone.${site}.${userId}.`;
  return {
    async read(): Promise<PhoneBetas> {
      const [editor, ai] = await Promise.all([
        store.getItemAsync(prefix + "editor"),
        store.getItemAsync(prefix + "ai"),
      ]);
      return { editor: editor === "1", ai: ai === "1" };
    },
    set(name: keyof PhoneBetas, value: boolean) {
      return value ? store.setItemAsync(prefix + name, "1") : store.deleteItemAsync(prefix + name);
    },
  };
}
