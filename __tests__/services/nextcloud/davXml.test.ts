import {
  parseMultistatus,
  okProps,
  textProp,
  hrefProp,
  decodeXmlEntities,
} from '../../../src/services/nextcloud/davXml';

describe('parseMultistatus — nominal SabreDAV form', () => {
  const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/remote.php/dav/calendars/john/work/a.ics</d:href>
    <d:propstat>
      <d:prop><d:getetag>"abc"</d:getetag></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
  <d:response>
    <d:href>/remote.php/dav/calendars/john/work/gone.ics</d:href>
    <d:status>HTTP/1.1 404 Not Found</d:status>
  </d:response>
  <d:sync-token>http://sabre.io/ns/sync/42</d:sync-token>
</d:multistatus>`;

  it('extracts responses with hrefs, statuses and the sync token', () => {
    const ms = parseMultistatus(xml);
    expect(ms.responses).toHaveLength(2);
    expect(ms.responses[0].hrefs).toEqual(['/remote.php/dav/calendars/john/work/a.ics']);
    expect(ms.responses[0].propstats[0].status).toBe(200);
    expect(ms.responses[1].status).toBe(404);
    expect(ms.syncToken).toBe('http://sabre.io/ns/sync/42');
  });
});

describe('parseMultistatus — hostile namespace forms', () => {
  it('parses renamed prefixes (x: for DAV:, y: for caldav)', () => {
    const xml = `<x:multistatus xmlns:x="DAV:" xmlns:y="urn:ietf:params:xml:ns:caldav">
  <x:response>
    <x:href>/cal/a.ics</x:href>
    <x:propstat>
      <x:prop><y:calendar-data>BEGIN:VCALENDAR</y:calendar-data></x:prop>
      <x:status>HTTP/1.1 200 OK</x:status>
    </x:propstat>
  </x:response>
</x:multistatus>`;
    const ms = parseMultistatus(xml);
    expect(ms.responses).toHaveLength(1);
    expect(ms.responses[0].hrefs).toEqual(['/cal/a.ics']);
    expect(textProp(okProps(ms.responses[0]), 'calendar-data')).toBe('BEGIN:VCALENDAR');
  });

  it('parses default-namespace documents with no prefix at all', () => {
    const xml = `<multistatus xmlns="DAV:">
  <response><href>/cal/b.ics</href>
    <propstat><prop><displayname>Work</displayname></prop><status>HTTP/1.1 200 OK</status></propstat>
  </response>
</multistatus>`;
    const ms = parseMultistatus(xml);
    expect(ms.responses).toHaveLength(1);
    expect(ms.responses[0].hrefs).toEqual(['/cal/b.ics']);
    expect(textProp(okProps(ms.responses[0]), 'displayname')).toBe('Work');
  });

  it('parses mixed prefixes within one document', () => {
    const xml = `<d:multistatus xmlns:d="DAV:" xmlns:z="DAV:">
  <d:response><d:href>/cal/c.ics</d:href>
    <z:propstat><z:prop><d:displayname>Mixed</d:displayname></z:prop><z:status>HTTP/1.1 200 OK</z:status></z:propstat>
  </d:response>
</d:multistatus>`;
    const ms = parseMultistatus(xml);
    expect(textProp(okProps(ms.responses[0]), 'displayname')).toBe('Mixed');
  });
});

describe('parseMultistatus — entity and CDATA handling', () => {
  it('decodes numeric character references like the legacy decoder', () => {
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/x.ics</d:href>
      <d:propstat><d:prop><d:displayname>Tom &amp; Jerry&#33; &#x41;BC</d:displayname></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
    expect(textProp(okProps(parseMultistatus(xml).responses[0]), 'displayname')).toBe('Tom & Jerry! ABC');
  });

  it('does not double-decode user content containing literal entity text', () => {
    // User literally typed `&amp;` in the calendar name — the server encodes it
    // as `&amp;amp;`. One decode must yield exactly the typed text.
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/x.ics</d:href>
      <d:propstat><d:prop><d:displayname>Rock &amp;amp; Roll</d:displayname></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
    expect(textProp(okProps(parseMultistatus(xml).responses[0]), 'displayname')).toBe('Rock &amp; Roll');
  });

  it('extracts CDATA-wrapped calendar-data without entity decoding inside', () => {
    const xml = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/e.ics</d:href>
      <d:propstat><d:prop><c:calendar-data><![CDATA[BEGIN:VCALENDAR
SUMMARY:A&B <unencoded>
END:VCALENDAR]]></c:calendar-data></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
    const data = textProp(okProps(parseMultistatus(xml).responses[0]), 'calendar-data');
    expect(data).toContain('BEGIN:VCALENDAR');
    expect(data).toContain('SUMMARY:A&B <unencoded>');
  });

  it('decodes entities in hrefs (ampersand is legal in URI paths)', () => {
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/calendars/john/tom&amp;jerry/x.ics</d:href>
      <d:propstat><d:prop/><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
    expect(parseMultistatus(xml).responses[0].hrefs).toEqual(['/calendars/john/tom&jerry/x.ics']);
  });
});

describe('parseMultistatus — normalization edge cases', () => {
  it('normalizes a single response into array shape', () => {
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/only.ics</d:href></d:response></d:multistatus>`;
    const ms = parseMultistatus(xml);
    expect(ms.responses).toHaveLength(1);
    expect(ms.responses[0].hrefs).toEqual(['/only.ics']);
  });

  it('splits multi-propstat responses and excludes failed props from okProps', () => {
    const xml = `<d:multistatus xmlns:d="DAV:" xmlns:nc="http://nextcloud.org/ns">
  <d:response><d:href>/cal/</d:href>
    <d:propstat><d:prop><d:displayname>Work</d:displayname></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
    <d:propstat><d:prop><nc:calendar-color/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>
  </d:response>
</d:multistatus>`;
    const ms = parseMultistatus(xml);
    expect(ms.responses[0].propstats).toHaveLength(2);
    const props = okProps(ms.responses[0]);
    expect(textProp(props, 'displayname')).toBe('Work');
    expect(props['calendar-color']).toBeUndefined();
  });

  it('merges propstats that carry no status at all (lenient)', () => {
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/cal/</d:href>
      <d:propstat><d:prop><d:displayname>NoStatus</d:displayname></d:prop></d:propstat>
    </d:response></d:multistatus>`;
    expect(textProp(okProps(parseMultistatus(xml).responses[0]), 'displayname')).toBe('NoStatus');
  });

  it('never throws on truncated or garbage input', () => {
    expect(parseMultistatus('').responses).toEqual([]);
    expect(parseMultistatus('not xml at all').responses).toEqual([]);
    expect(parseMultistatus('<d:multistatus xmlns:d="DAV:"><d:response><d:href>/trunc').responses.length).toBeLessThanOrEqual(1);
    expect(parseMultistatus('<html><body>404</body></html>').responses).toEqual([]);
  });
});

describe('hrefProp', () => {
  it('extracts nested decoded hrefs (owner-principal, source, ...)', () => {
    const xml = `<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:cs="http://calendarserver.org/ns/">
  <d:response><d:href>/cal/</d:href>
    <d:propstat><d:prop>
      <oc:owner-principal><d:href>/remote.php/dav/principals/users/alice/</d:href></oc:owner-principal>
      <cs:source><d:href>https://feed.example.com/cal.ics?a=1&amp;b=2</d:href></cs:source>
    </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
</d:multistatus>`;
    const props = okProps(parseMultistatus(xml).responses[0]);
    expect(hrefProp(props, 'owner-principal')).toBe('/remote.php/dav/principals/users/alice/');
    expect(hrefProp(props, 'source')).toBe('https://feed.example.com/cal.ics?a=1&b=2');
  });
});

describe('decodeXmlEntities (moved, kept for parity)', () => {
  it('decodes named, decimal and hexadecimal references', () => {
    expect(decodeXmlEntities('Tom &amp; Jerry')).toBe('Tom & Jerry');
    expect(decodeXmlEntities('A&#38;B')).toBe('A&B');
    expect(decodeXmlEntities('&#x41;&#x42;')).toBe('AB');
  });
});
