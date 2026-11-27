import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AuditEvent, Persona, SupportLabStore } from '../src/shared/types.ts';
import { createSeedStore } from './seedData.ts';
import { sanitizeLogLineForServer } from './services/redactionService.ts';

const DATA_DIR = path.resolve(process.cwd(), process.env.SUPPORTLAB_DATA_DIR || 'data');
const STORE_PATH = path.join(DATA_DIR, 'supportlab-store.json');

let memoryStore: SupportLabStore | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function getPersistenceInfo(): { mode: 'atomic_json_single_user_demo'; path: string } {
  return {
    mode: 'atomic_json_single_user_demo',
    path: path.relative(process.cwd(), STORE_PATH) || 'data/supportlab-store.json',
  };
}

export function loadStore(): SupportLabStore {
  if (memoryStore) {
    return memoryStore;
  }

  ensureDataDir();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as SupportLabStore;
      if (parsed && Array.isArray(parsed.products) && Array.isArray(parsed.chunks)) {
        memoryStore = parsed;
        return memoryStore;
      }
    } catch (err) {
      console.error('Failed to parse persisted store, re-seeding:', sanitizeLogLineForServer(String(err)));
    }
  }

  memoryStore = createSeedStore();
  saveStore(memoryStore);
  return memoryStore;
}

export function saveStore(store: SupportLabStore): void {
  ensureDataDir();
  memoryStore = store;
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

export function resetStoreToSeed(): SupportLabStore {
  const seeded = createSeedStore();
  saveStore(seeded);
  return seeded;
}

export function recordAudit(
  store: SupportLabStore,
  entry: {
    actor: string;
    persona: Persona | 'system';
    action: string;
    entityType: string;
    entityId: string;
    details: string;
  }
): AuditEvent {
  const event: AuditEvent = {
    id: `aud-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actor: entry.actor,
    persona: entry.persona,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    details: sanitizeLogLineForServer(entry.details),
  };
  store.auditEvents.unshift(event);
  if (store.auditEvents.length > 500) {
    store.auditEvents = store.auditEvents.slice(0, 500);
  }
  return event;
}
