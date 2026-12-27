import { useEffect } from 'react';
import type { AppDb } from '../../db/dexie.ts';
import { startAutoBackup } from './autoBackup.ts';

/** Runs automatic backups for as long as the app is open; mounted once, next to the persistence request. */
export function useAutoBackup(db: AppDb): void {
  useEffect(() => startAutoBackup(db), [db]);
}
