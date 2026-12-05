import { Alert, Linking } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import {
  attachmentDisplayName,
  attachmentIcon,
  formatBytes,
  isOpenableAttachment,
  openAttachment,
} from '../../../src/features/event/utils/attachments';
import { trustedFetch, ResponseTooLargeError } from '../../../src/services/shared/trustedFetch';
import { fetchEventIcs, findFileHrefById } from '../../../src/services/nextcloud/caldav';
import { base64Fingerprint } from '../../../src/utils/caldav-parse';
import type { Account, EventAttachment } from '../../../src/types';

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn(() => Promise.resolve()),
  writeAsStringAsync: jest.fn(() => Promise.resolve()),
  readDirectoryAsync: jest.fn(() => Promise.resolve([])),
  deleteAsync: jest.fn(() => Promise.resolve()),
  EncodingType: { Base64: 'base64', UTF8: 'utf8' },
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(() => Promise.resolve(true)),
  shareAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../../src/services/shared/trustedFetch', () => ({
  trustedFetch: jest.fn(),
  ResponseTooLargeError: class ResponseTooLargeError extends Error {},
}));

jest.mock('../../../src/services/nextcloud/caldav', () => ({
  fetchEventIcs: jest.fn(),
  findFileHrefById: jest.fn(),
}));

const mockedFetch = trustedFetch as jest.MockedFunction<typeof trustedFetch>;
const mockedFetchIcs = fetchEventIcs as jest.MockedFunction<typeof fetchEventIcs>;
const mockedFindFileHref = findFileHrefById as jest.MockedFunction<typeof findFileHrefById>;
const mockedWrite = FileSystem.writeAsStringAsync as jest.Mock;
const mockedShare = Sharing.shareAsync as jest.Mock;

function account(partial: Partial<Account> = {}): Account {
  return {
    id: 'acc-1',
    displayName: 'Alice',
    baseUrl: 'https://cloud.example.com',
    username: 'alice',
    appPassword: 'pw',
    davUserId: 'alice',
    ...partial,
  };
}

function fetchOk(base64 = 'aGVsbG8=') {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    base64: () => Promise.resolve(base64),
  } as unknown as Awaited<ReturnType<typeof trustedFetch>>;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('formatBytes', () => {
  it('formats bytes, KB and MB', () => {
    expect(formatBytes(35)).toBe('35 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(20 * 1024 * 1024)).toBe('20 MB');
  });

  it('returns undefined for missing or non-positive sizes', () => {
    expect(formatBytes(undefined)).toBeUndefined();
    expect(formatBytes(0)).toBeUndefined();
    expect(formatBytes(-5)).toBeUndefined();
  });
});

describe('attachmentDisplayName', () => {
  it('uses the filename when present', () => {
    expect(attachmentDisplayName({ filename: 'doc.pdf' })).toBe('doc.pdf');
  });

  it('falls back to the translated untitled label', () => {
    expect(attachmentDisplayName({})).toBe('Attachment');
  });

  it('drops the folder path the Nextcloud web calendar writes in FILENAME', () => {
    expect(attachmentDisplayName({ filename: '/Documents/report.pdf' })).toBe('report.pdf');
  });
});

describe('attachmentIcon', () => {
  it('picks icons from the MIME type', () => {
    expect(attachmentIcon({ fmttype: 'application/pdf' }).displayName).toContain('FileText');
    expect(attachmentIcon({ fmttype: 'image/png' }).displayName).toContain('FileImage');
    expect(
      attachmentIcon({ fmttype: 'application/vnd.ms-excel' }).displayName
    ).toContain('FileSpreadsheet');
    expect(attachmentIcon({ fmttype: 'application/zip' }).displayName).toContain('FileArchive');
  });

  it('falls back to the extension then to a generic file icon', () => {
    expect(attachmentIcon({ filename: 'a.csv' }).displayName).toContain('FileSpreadsheet');
    expect(attachmentIcon({ fmttype: 'application/x-custom' }).displayName).toBe('File');
    expect(attachmentIcon({}).displayName).toBe('Paperclip');
  });
});

describe('isOpenableAttachment', () => {
  it('accepts base64 content, stripped inline attachments and http(s) URIs', () => {
    expect(isOpenableAttachment({ base64: 'aGk=' })).toBe(true);
    expect(isOpenableAttachment({ inline: true, filename: 'a.pdf' })).toBe(true);
    expect(isOpenableAttachment({ uri: 'https://x.tld/f.pdf' })).toBe(true);
  });

  it('accepts the server-relative file links written by the Nextcloud web calendar', () => {
    expect(isOpenableAttachment({ uri: '/index.php/f/12' })).toBe(true);
    expect(isOpenableAttachment({ uri: '/f/12' })).toBe(true);
  });

  it('rejects non-http URIs and empty attachments', () => {
    expect(isOpenableAttachment({ uri: 'webcal://x.tld/a.ics' })).toBe(false);
    expect(isOpenableAttachment({ uri: 'cid:part1' })).toBe(false);
    expect(isOpenableAttachment({})).toBe(false);
  });
});

describe('openAttachment', () => {
  it('decodes a base64 attachment to cache and shares it', async () => {
    const att: EventAttachment = {
      base64: 'aGVsbG8=',
      filename: 'note.txt',
      fmttype: 'text/plain',
    };
    await openAttachment(att, account());
    expect(mockedWrite).toHaveBeenCalledWith(
      expect.stringContaining('note.txt'),
      'aGVsbG8=',
      { encoding: 'base64' }
    );
    expect(mockedShare).toHaveBeenCalledWith(
      expect.stringContaining('note.txt'),
      { mimeType: 'text/plain', dialogTitle: 'note.txt' }
    );
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('shares the file under its own name, with no timestamp prefix', async () => {
    await openAttachment({ base64: 'aGVsbG8=', filename: 'note.txt', fmttype: 'text/plain' }, account());
    const sharedUri: string = mockedShare.mock.calls[0][0];
    expect(sharedUri.split('/').pop()).toBe('note.txt');
  });

  it('prunes expired cache entries, including files from the old timestamp-prefixed layout', async () => {
    const now = 10 * 24 * 60 * 60 * 1000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    (FileSystem.readDirectoryAsync as jest.Mock).mockResolvedValueOnce(['1000-old.txt', '1000', String(now)]);
    await openAttachment({ base64: 'aGVsbG8=', filename: 'note.txt' }, account());
    await new Promise((resolve) => setImmediate(resolve));
    const deletedPaths = (FileSystem.deleteAsync as jest.Mock).mock.calls.map((call) => call[0]);
    expect(deletedPaths).toEqual(['file:///cache/attachments/1000-old.txt', 'file:///cache/attachments/1000']);
    (Date.now as jest.Mock).mockRestore();
  });

  it('rejects a base64 attachment above the size limit', async () => {
    const att: EventAttachment = { base64: 'xx', size: 11 * 1024 * 1024 };
    await openAttachment(att, account());
    expect(Alert.alert).toHaveBeenCalledWith(
      'This attachment is too large to open'
    );
    expect(mockedShare).not.toHaveBeenCalled();
  });

  it('downloads a same-host URI with the account credentials and shares it', async () => {
    mockedFetch.mockResolvedValue(fetchOk());
    const att: EventAttachment = {
      uri: 'https://cloud.example.com/remote.php/dav/files/alice/doc.txt',
      filename: 'doc.txt',
      fmttype: 'text/plain',
    };
    await openAttachment(att, account());
    expect(mockedFetch).toHaveBeenCalledWith(
      att.uri,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: expect.stringMatching(/^Basic /),
        }),
      })
    );
    expect(mockedShare).toHaveBeenCalledWith(
      expect.stringContaining('doc.txt'),
      expect.objectContaining({ mimeType: 'text/plain' })
    );
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  describe('Nextcloud file links written by the web calendar', () => {
    const davHref = 'https://cloud.example.com/remote.php/dav/files/alice/Documents/report.pdf';

    it('finds a server-relative /f/<id> link by its file id and downloads the file', async () => {
      mockedFindFileHref.mockResolvedValue(davHref);
      mockedFetch.mockResolvedValue(fetchOk());
      const att: EventAttachment = {
        uri: '/index.php/f/12',
        filename: '/Documents/report.pdf',
        fmttype: 'application/pdf',
      };
      await openAttachment(att, account());
      expect(mockedFindFileHref).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'https://cloud.example.com' }), '12');
      expect(mockedFetch).toHaveBeenCalledWith(
        davHref,
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Basic /) }),
        })
      );
      expect(mockedShare).toHaveBeenCalledWith(
        expect.stringMatching(/\/report\.pdf$/),
        expect.objectContaining({ mimeType: 'application/pdf', dialogTitle: 'report.pdf' })
      );
      expect(Linking.openURL).not.toHaveBeenCalled();
    });

    it('does the same for an absolute /f/<id> link on the account server', async () => {
      mockedFindFileHref.mockResolvedValue(davHref);
      mockedFetch.mockResolvedValue(fetchOk());
      await openAttachment({ uri: 'https://cloud.example.com/index.php/f/12' }, account());
      expect(mockedFindFileHref).toHaveBeenCalledWith(expect.anything(), '12');
      expect(mockedFetch).toHaveBeenCalledWith(davHref, expect.anything());
    });

    it('alerts without downloading when the file is not reachable from the account', async () => {
      mockedFindFileHref.mockResolvedValue(undefined);
      await openAttachment({ uri: '/index.php/f/12', filename: '/Documents/report.pdf' }, account());
      expect(mockedFetch).not.toHaveBeenCalled();
      expect(Alert.alert).toHaveBeenCalledWith('Could not open this attachment');
    });

    it('alerts for a server-relative link when no account is available', async () => {
      await openAttachment({ uri: '/index.php/f/12' }, null);
      expect(mockedFindFileHref).not.toHaveBeenCalled();
      expect(Linking.openURL).not.toHaveBeenCalled();
      expect(Alert.alert).toHaveBeenCalledWith('Could not open this attachment');
    });

    it('opens a /f/<id> link on another server in the browser', async () => {
      await openAttachment({ uri: 'https://other.tld/index.php/f/12' }, account());
      expect(mockedFindFileHref).not.toHaveBeenCalled();
      expect(Linking.openURL).toHaveBeenCalledWith('https://other.tld/index.php/f/12');
    });
  });

  it('opens external URIs in the browser without sending credentials', async () => {
    const att: EventAttachment = { uri: 'https://other.tld/pub/f.pdf' };
    await openAttachment(att, account());
    expect(Linking.openURL).toHaveBeenCalledWith(att.uri);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('treats a same-host URI as external when no account is available', async () => {
    const att: EventAttachment = { uri: 'https://cloud.example.com/f.pdf' };
    await openAttachment(att, null);
    expect(Linking.openURL).toHaveBeenCalledWith(att.uri);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('never sends credentials to a same-host http URI on an https account', async () => {
    const att: EventAttachment = { uri: 'http://cloud.example.com/f.pdf' };
    await openAttachment(att, account());
    expect(Linking.openURL).toHaveBeenCalledWith(att.uri);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('attaches credentials to a same-origin http URI on an http account', async () => {
    mockedFetch.mockResolvedValue(fetchOk());
    const httpAccount = account({ baseUrl: 'http://nas.local' });
    const att: EventAttachment = {
      uri: 'http://nas.local/remote.php/dav/files/alice/doc.txt',
      filename: 'doc.txt',
    };
    await openAttachment(att, httpAccount);
    expect(mockedFetch).toHaveBeenCalledWith(
      att.uri,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: expect.stringMatching(/^Basic /),
        }),
      })
    );
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('rejects an oversized download reported by HEAD without fetching the body', async () => {
    mockedFetch.mockImplementation(((_url: string, init?: { method?: string }) =>
      Promise.resolve(
        init?.method === 'HEAD'
          ? {
              ok: true,
              status: 200,
              headers: { get: () => String(20 * 1024 * 1024) },
              base64: () => Promise.resolve(''),
            }
          : fetchOk()
      )) as typeof trustedFetch);
    const att: EventAttachment = { uri: 'https://cloud.example.com/big.bin' };
    await openAttachment(att, account());
    expect(Alert.alert).toHaveBeenCalledWith('This attachment is too large to open');
    expect(mockedFetch).toHaveBeenCalledTimes(1);
    expect(mockedShare).not.toHaveBeenCalled();
  });

  it('still downloads when the HEAD preflight fails', async () => {
    mockedFetch
      .mockRejectedValueOnce(new Error('head-fail'))
      .mockResolvedValueOnce(fetchOk());
    const att: EventAttachment = {
      uri: 'https://cloud.example.com/doc.txt',
      filename: 'doc.txt',
    };
    await openAttachment(att, account());
    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(mockedShare).toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('alerts when the download fails', async () => {
    mockedFetch.mockResolvedValue({
      ok: false,
      status: 404,
      headers: { get: () => null },
    } as unknown as Awaited<ReturnType<typeof trustedFetch>>);
    const att: EventAttachment = { uri: 'https://cloud.example.com/f.pdf' };
    await openAttachment(att, account());
    expect(Alert.alert).toHaveBeenCalledWith('Could not open this attachment');
    expect(mockedShare).not.toHaveBeenCalled();
  });

  it('alerts when sharing is unavailable', async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(false);
    const att: EventAttachment = { base64: 'aGk=' };
    await openAttachment(att, account());
    expect(Alert.alert).toHaveBeenCalledWith('Could not open this attachment');
  });

  it('does nothing for a non-openable attachment', async () => {
    await openAttachment({ uri: 'cid:part1' }, account());
    expect(mockedFetch).not.toHaveBeenCalled();
    expect(Linking.openURL).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('rejects a base64 attachment whose declared SIZE lies about the payload', async () => {
    const att: EventAttachment = {
      base64: 'x'.repeat(15 * 1024 * 1024),
      size: 1,
      filename: 'big.bin',
    };
    await openAttachment(att, account());
    expect(Alert.alert).toHaveBeenCalledWith('This attachment is too large to open');
    expect(mockedShare).not.toHaveBeenCalled();
  });

  it('checks the real download size when Content-Length is missing', async () => {
    mockedFetch.mockResolvedValue(fetchOk('x'.repeat(15 * 1024 * 1024)));
    const att: EventAttachment = {
      uri: 'https://cloud.example.com/f.bin',
      filename: 'f.bin',
    };
    await openAttachment(att, account());
    expect(Alert.alert).toHaveBeenCalledWith('This attachment is too large to open');
    expect(mockedWrite).not.toHaveBeenCalled();
    expect(mockedShare).not.toHaveBeenCalled();
  });

  it('caps the download natively via maxBodyBytes and maps the abort to too-large', async () => {
    mockedFetch.mockImplementation(((_url: string, init?: { method?: string; maxBodyBytes?: number }) => {
      if (init?.method === 'HEAD') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => null },
          base64: () => Promise.resolve(''),
        });
      }
      expect(init?.maxBodyBytes).toBe(10 * 1024 * 1024);
      return Promise.reject(new ResponseTooLargeError());
    }) as typeof trustedFetch);
    const att: EventAttachment = {
      uri: 'https://cloud.example.com/f.bin',
      filename: 'f.bin',
    };
    await openAttachment(att, account());
    expect(Alert.alert).toHaveBeenCalledWith('This attachment is too large to open');
    expect(mockedShare).not.toHaveBeenCalled();
  });

  describe('inline (occurrence) attachments', () => {
    const inlineIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:rec-1
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
RRULE:FREQ=DAILY
ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=text/plain;FILENAME=note.txt:aGVsbG8=
END:VEVENT
END:VCALENDAR`;

    it('re-fetches the event ICS and opens the embedded file', async () => {
      mockedFetchIcs.mockResolvedValue(inlineIcs);
      const att: EventAttachment = {
        inline: true,
        filename: 'note.txt',
        fmttype: 'text/plain',
        size: 5,
      };
      await openAttachment(att, account(), '/cal/rec-1.ics');
      expect(mockedFetchIcs).toHaveBeenCalledWith(account(), '/cal/rec-1.ics');
      expect(mockedWrite).toHaveBeenCalledWith(
        expect.stringContaining('note.txt'),
        'aGVsbG8=',
        { encoding: 'base64' }
      );
      expect(mockedShare).toHaveBeenCalled();
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('uses the stored digest to pick the right payload among same-metadata attachments', async () => {
      const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:dup
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=text/plain;FILENAME=same.txt:aGVsbG8=
ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=text/plain;FILENAME=same.txt:d29ybGQ=
END:VEVENT
END:VCALENDAR`;
      mockedFetchIcs.mockResolvedValue(ics);
      const att: EventAttachment = {
        inline: true,
        filename: 'same.txt',
        fmttype: 'text/plain',
        size: 5,
        digest: base64Fingerprint('d29ybGQ='),
      };
      await openAttachment(att, account(), '/cal/dup.ics');
      expect(mockedWrite).toHaveBeenCalledWith(
        expect.stringContaining('same.txt'),
        'd29ybGQ=',
        { encoding: 'base64' }
      );
    });

    it('alerts when the attachment is missing from the fetched ICS', async () => {
      mockedFetchIcs.mockResolvedValue('BEGIN:VCALENDAR\nEND:VCALENDAR');
      await openAttachment(
        { inline: true, filename: 'gone.txt' },
        account(),
        '/cal/rec-1.ics',
      );
      expect(Alert.alert).toHaveBeenCalledWith('Could not open this attachment');
      expect(mockedShare).not.toHaveBeenCalled();
    });

    it('alerts when no account or href is available', async () => {
      await openAttachment({ inline: true, filename: 'n.txt' }, null);
      expect(Alert.alert).toHaveBeenCalledWith('Could not open this attachment');
      expect(mockedFetchIcs).not.toHaveBeenCalled();
    });
  });
});
