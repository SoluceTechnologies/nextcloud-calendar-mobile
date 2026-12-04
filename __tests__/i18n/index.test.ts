import i18n from '../../src/utils/i18n';
import { formatRecurrenceRule } from '@/features/event/utils/recurrencePattern';

describe('i18n instance', () => {
  afterAll(async () => {
    await i18n.changeLanguage('en');
  });

  it('initializes with English and resolves a known key', () => {
    expect(i18n.t('setup.connect')).toBe('Connect');
  });

  it('switches to French when changeLanguage is called', async () => {
    await i18n.changeLanguage('fr');
    expect(i18n.t('setup.connect')).toBe('Se connecter');
  });

  it('switches to Japanese when changeLanguage is called', async () => {
    await i18n.changeLanguage('ja');
    expect(i18n.t('setup.connect')).toBe('接続');
    expect(i18n.t('event.unitDays', { count: 1 })).toBe('日ごと');
    expect(i18n.t('event.unitDays', { count: 2 })).toBe('日ごと');

    const dt = new Date(2026, 11, 4, 10, 0);
    expect(formatRecurrenceRule({ freq: 'DAILY', interval: 1 }, dt, i18n.t.bind(i18n), 'ja')).toBe('毎日');
    expect(formatRecurrenceRule({ freq: 'DAILY', interval: 2 }, dt, i18n.t.bind(i18n), 'ja')).toBe('間隔 2 日ごと');
    expect(formatRecurrenceRule({ freq: 'WEEKLY', interval: 2, byDay: ['FR'] }, dt, i18n.t.bind(i18n), 'ja')).toBe(
      '間隔 2 週間ごと · 金曜日',
    );
  });

  it('interpolates variables', async () => {
    await i18n.changeLanguage('en');
    expect(i18n.t('setup.errors.connect', { msg: 'timeout' })).toBe('Could not connect: timeout');
  });

  it('falls back to English for a missing key in another language', async () => {
    await i18n.changeLanguage('fr');
    expect(i18n.t('settings.about.name')).toBe('Nextcloud Calendar');
  });
});
