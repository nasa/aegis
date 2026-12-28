import type { Chunk, StorageAdapterInterface, StorageKey } from "@automerge/automerge-repo/slim";

export class MemoryStorage implements StorageAdapterInterface {
  private data = new Map<string, Uint8Array>();
  async load(key: StorageKey): Promise<Uint8Array | undefined> {
    return this.data.get(JSON.stringify(key));
  }
  async save(key: StorageKey, value: Uint8Array): Promise<void> {
    this.data.set(JSON.stringify(key), value);
  }
  async remove(key: StorageKey): Promise<void> {
    this.data.delete(JSON.stringify(key));
  }
  async loadRange(prefix: StorageKey): Promise<Chunk[]> {
    return [...this.data.entries()].flatMap(([encoded, data]) => {
      const key: StorageKey = JSON.parse(encoded);
      return prefix.every((part, index) => key[index] === part) ? [{ key, data }] : [];
    });
  }
  async removeRange(prefix: StorageKey): Promise<void> {
    for (const { key } of await this.loadRange(prefix)) await this.remove(key);
  }
}
