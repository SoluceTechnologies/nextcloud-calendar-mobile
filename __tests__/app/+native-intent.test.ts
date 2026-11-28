import { redirectSystemPath } from '../../app/+native-intent';

describe('redirectSystemPath', () => {
  it('rewrites a content:// .ics URI to the import route', () => {
    const result = redirectSystemPath({
      path: 'content://com.android.fileprovider/files/invite.ics',
      initial: true,
    });
    expect(result).toBe(
      '/event/import?uri=content%253A%252F%252Fcom.android.fileprovider%252Ffiles%252Finvite.ics',
    );
  });

  it('rewrites a file:// .ics URI to the import route', () => {
    const result = redirectSystemPath({
      path: 'file:///private/var/mobile/Inbox/meeting.ics',
      initial: true,
    });
    expect(result).toBe(
      '/event/import?uri=file%253A%252F%252F%252Fprivate%252Fvar%252Fmobile%252FInbox%252Fmeeting.ics',
    );
  });

  it('keeps percent-encoded document URIs intact through the router and useLocalSearchParams decoding', () => {
    const documentUri = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Finvite.ics';
    const route = redirectSystemPath({ path: documentUri, initial: true });
    const rawQueryValue = route.slice('/event/import?uri='.length);
    const routerDecodedValue = decodeURIComponent(rawQueryValue);
    const hookDecodedValue = decodeURIComponent(routerDecodedValue);
    expect(hookDecodedValue).toBe(documentUri);
  });

  it('passes through app deep links unchanged', () => {
    const result = redirectSystemPath({
      path: 'nextcloud-calendar://settings',
      initial: true,
    });
    expect(result).toBe('nextcloud-calendar://settings');
  });

  it('drops unrelated file types instead of routing to a file path', () => {
    const result = redirectSystemPath({
      path: 'file:///storage/document.pdf',
      initial: true,
    });
    expect(result).toBe('/');
  });

  it('falls back to root on empty input', () => {
    expect(redirectSystemPath({ path: '', initial: true })).toBe('/');
  });
});
