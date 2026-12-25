/** Persistence boundary. No save schema, migration, or automatic writes yet. */
export interface StoragePort {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}
