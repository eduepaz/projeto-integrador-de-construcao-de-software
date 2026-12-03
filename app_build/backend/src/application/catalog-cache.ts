export interface ICatalogCache {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  invalidate(keys: string[]): Promise<void>;
}

export const CATALOG_KEYS = {
  events: 'catalog:events',
  event: (id: string) => `catalog:event:${id}`,
};

export const CATALOG_TTL_SECONDS = 30;
