import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_BACKUP_DAY_MS,
  AUTO_BACKUP_SETTINGS_KEY,
  autoBackupDue,
  autoBackupIntervalLabel,
  parseAutoBackupSettings,
  readAutoBackupSettings,
  saveAutoBackupSettings,
} from './autoBackupSettings';

afterEach(() => vi.unstubAllGlobals());

describe('automatic backup settings', () => {
  it('accepts only complete supported schedules', () => {
    const valid = JSON.stringify({ version: 1, enabled: true, intervalDays: 7, destination: 'cloud' });
    expect(parseAutoBackupSettings(valid)).toEqual({ enabled: true, intervalDays: 7, destination: 'cloud' });
    expect(parseAutoBackupSettings(null)).toBeNull();
    expect(parseAutoBackupSettings('{')).toBeNull();
    expect(parseAutoBackupSettings(JSON.stringify({ version: 2, enabled: true, intervalDays: 7, destination: 'cloud' }))).toBeNull();
    expect(parseAutoBackupSettings(JSON.stringify({ version: 1, enabled: true, intervalDays: 2, destination: 'cloud' }))).toBeNull();
    expect(parseAutoBackupSettings(JSON.stringify({ version: 1, enabled: true, intervalDays: 7, destination: 'browser' }))).toBeNull();
  });

  it('persists validated settings and reads them back', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });

    saveAutoBackupSettings({ enabled: true, intervalDays: 14, destination: 'cloud' });

    expect(values.get(AUTO_BACKUP_SETTINGS_KEY)).toBe(JSON.stringify({
      version: 1,
      enabled: true,
      intervalDays: 14,
      destination: 'cloud',
    }));
    expect(readAutoBackupSettings()).toEqual({ enabled: true, intervalDays: 14, destination: 'cloud' });
  });

  it('defaults to off when storage is blocked or corrupt', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => undefined,
    });
    expect(readAutoBackupSettings()).toEqual({ enabled: false, intervalDays: 7, destination: 'device' });
  });
});

describe('automatic backup scheduling', () => {
  const settings = { enabled: true, intervalDays: 7 as const, destination: 'device' as const };

  it('runs a first backup or an interval that has elapsed exactly', () => {
    const now = Date.parse('2026-12-18T23:00:00Z');
    expect(autoBackupDue(settings, null, now)).toBe(true);
    expect(autoBackupDue(settings, now - 7 * AUTO_BACKUP_DAY_MS, now)).toBe(true);
    expect(autoBackupDue(settings, now - 7 * AUTO_BACKUP_DAY_MS + 1, now)).toBe(false);
  });

  it('runs immediately when the clock is earlier than the last backup', () => {
    const now = Date.parse('2026-12-18T23:00:00Z');
    expect(autoBackupDue(settings, now + 365 * AUTO_BACKUP_DAY_MS, now)).toBe(true);
  });

  it('stays off and labels each cadence clearly', () => {
    expect(autoBackupDue({ ...settings, enabled: false }, null, Date.now())).toBe(false);
    expect(autoBackupIntervalLabel(1)).toBe('Every day');
    expect(autoBackupIntervalLabel(30)).toBe('Every 30 days');
  });
});

