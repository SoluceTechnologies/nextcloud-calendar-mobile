const mockUpdate = jest.fn();
const mockClear = jest.fn();

jest.mock('../../../modules/live-updates/src/LiveUpdatesModule', () => ({
  __esModule: true,
  default: {
    isSupported: () => true,
    hasPermission: () => true,
    canPromote: () => true,
    requestPermission: jest.fn(),
    update: (...args: unknown[]) => mockUpdate(...args),
    clear: (...args: unknown[]) => mockClear(...args),
  },
}));

import i18n from '@/utils/i18n';
import type { LiveEventState } from '@/features/widget/core/types';
import { liveActivity } from '@/features/widget/surfaces/liveActivity/liveActivity.android';

const sampleState: LiveEventState = {
  uid: 'evt-1',
  title: '定例ミーティング',
  startIso: '2026-12-04T09:00:00.000Z',
  endIso: '2026-12-04T10:05:00.000Z',
  color: '#109be6',
  link: 'nextcloud-calendar:///event/evt-1',
  location: '',
  attendees: [],
};

describe('liveActivity.android', () => {
  beforeEach(() => {
    mockUpdate.mockClear();
    mockClear.mockClear();
  });

  afterAll(async () => {
    await i18n.changeLanguage('en');
  });

  it('passes Japanese full units for notification text and compact units for short chips', async () => {
    await i18n.changeLanguage('ja');
    await liveActivity.update(sampleState);

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        textTemplate: '残り{{duration}}',
        shortTemplate: '{{duration}}',
        hourUnit: '時間',
        minuteUnit: '分',
        shortHourUnit: 'h',
        shortMinuteUnit: 'm',
        appendMinute: true,
      }),
    );
  });

  it('preserves default compact behavior for existing languages', async () => {
    await i18n.changeLanguage('en');
    await liveActivity.update(sampleState);

    const payload = mockUpdate.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.textTemplate).toBe('{{duration}} left');
    expect(payload.shortTemplate).toBe('{{duration}}');
    expect(payload.hourUnit).toBe('h');
    expect(payload.minuteUnit).toBe('m');
    expect(payload.shortHourUnit).toBeUndefined();
    expect(payload.shortMinuteUnit).toBeUndefined();
    expect(payload.appendMinute).toBeUndefined();
  });
});
