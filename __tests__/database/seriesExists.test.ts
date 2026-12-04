import { seriesExists } from '../../src/database/eventWrites';

const mockFetch = jest.fn();
jest.mock('../../src/database/DatabaseProvider', () => ({
  getDatabaseInstance: () => ({
    get: () => ({ query: () => ({ fetch: mockFetch }) }),
  }),
}));

describe('seriesExists precision', () => {
  beforeEach(() => mockFetch.mockReset());

  it('does not treat a merely-prefixed unrelated uid as a duplicate', async () => {
    // calendar contains "meeting-12"; importing "meeting-1" must not match
    mockFetch.mockResolvedValue([{ uid: 'meeting-12' }]);
    await expect(seriesExists('acc', 'cal', 'meeting-1')).resolves.toBe(false);
  });

  it('matches the exact uid', async () => {
    mockFetch.mockResolvedValue([{ uid: 'meeting-1' }]);
    await expect(seriesExists('acc', 'cal', 'meeting-1')).resolves.toBe(true);
  });

  it('matches true occurrence rows of the series', async () => {
    mockFetch.mockResolvedValue([{ uid: 'meeting-1_occ_1785331800' }]);
    await expect(seriesExists('acc', 'cal', 'meeting-1')).resolves.toBe(true);
  });

  it('rejects rows matching only because of loose LIKE wildcards', async () => {
    // "meetingX1" is not "meeting-1" nor one of its occurrences
    mockFetch.mockResolvedValue([{ uid: 'meetingX1_occ_123' }]);
    await expect(seriesExists('acc', 'cal', 'meeting-1')).resolves.toBe(false);
  });
});
