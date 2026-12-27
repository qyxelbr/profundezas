// Persistência versionada em IndexedDB (AGENTS.md) com fallback em memória para testes Node

import {
  PROFILE_SCHEMA_VERSION,
  createInitialProfile,
  type PlayerProfile,
} from '../meta/profile.ts';

const DB_NAME = 'profundezas_db';
const DB_VERSION = 1;
const STORE_NAME = 'player_profile';
const PROFILE_KEY = 'primary';

export interface ProfileStore {
  load(nowMs?: number): Promise<PlayerProfile>;
  save(profile: PlayerProfile): Promise<void>;
  reset(nowMs?: number): Promise<PlayerProfile>;
}

/** Migra perfis antigos garantindo integridade de versão de schema */
export function migrateProfile(raw: unknown, nowMs = Date.now()): PlayerProfile {
  const base = createInitialProfile(nowMs);
  if (!raw || typeof raw !== 'object') return base;

  const candidate = raw as Partial<PlayerProfile>;
  return {
    ...base,
    ...candidate,
    schemaVersion: PROFILE_SCHEMA_VERSION,
    upgrades: { ...base.upgrades, ...(candidate.upgrades ?? {}) },
    energy: { ...base.energy, ...(candidate.energy ?? {}) },
    streak: { ...base.streak, ...(candidate.streak ?? {}) },
    gacha: {
      ...base.gacha,
      ...(candidate.gacha ?? {}),
      ownedIds: Array.isArray(candidate.gacha?.ownedIds)
        ? candidate.gacha.ownedIds
        : base.gacha.ownedIds,
    },
    metrics: { ...base.metrics, ...(candidate.metrics ?? {}) },
  };
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function createProfileStore(): ProfileStore {
  let memoryFallback: PlayerProfile | null = null;
  const hasIndexedDb = typeof indexedDB !== 'undefined';

  return {
    async load(nowMs = Date.now()): Promise<PlayerProfile> {
      if (!hasIndexedDb) {
        if (!memoryFallback) {
          memoryFallback = createInitialProfile(nowMs);
        }
        return migrateProfile(memoryFallback, nowMs);
      }

      try {
        const db = await openIndexedDb();
        const raw = await new Promise<unknown>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(PROFILE_KEY);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        db.close();
        return migrateProfile(raw, nowMs);
      } catch {
        return createInitialProfile(nowMs);
      }
    },

    async save(profile: PlayerProfile): Promise<void> {
      const versioned: PlayerProfile = {
        ...profile,
        schemaVersion: PROFILE_SCHEMA_VERSION,
      };
      memoryFallback = versioned;
      if (!hasIndexedDb) return;

      try {
        const db = await openIndexedDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(versioned, PROFILE_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
      } catch {
        // Fallback silencioso em ambientes privados sem quota de IndexedDB
      }
    },

    async reset(nowMs = Date.now()): Promise<PlayerProfile> {
      const fresh = createInitialProfile(nowMs);
      await this.save(fresh);
      return fresh;
    },
  };
}
