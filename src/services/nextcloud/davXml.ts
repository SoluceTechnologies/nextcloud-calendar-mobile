import { XMLParser } from 'fast-xml-parser';

/**
 * Namespace-agnostic WebDAV multistatus parsing.
 *
 * XML namespace prefixes are arbitrary by spec: `<x:response xmlns:x="DAV:">`
 * is equivalent to `<d:response xmlns:d="DAV:">`, and a server may even use a
 * default namespace (`<response xmlns="DAV:">`) with no prefix at all. The
 * legacy regex extraction only matched the `d:`/`cal:`/`cs:` forms SabreDAV
 * happens to emit, which silently produced empty lists on other servers.
 *
 * Entity handling: fast-xml-parser v5 only decodes the five named XML
 * entities, so we parse with `processEntities: false` and run the legacy
 * decoder exactly once at extraction time. Applying a decoder on top of
 * parser-decoded text would double-decode user content that literally
 * contains e.g. `&amp;`.
 */

const NAMED_XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_XML_ENTITIES[entity] ?? match;
  });
}

/**
 * Rewrites CDATA sections as entity-escaped regular text. CDATA is purely an
 * escaping mechanism: its content is literal character data, semantically
 * identical to escaped text in the same position. Converting it before parsing
 * keeps the document order of mixed text/CDATA content (fast-xml-parser's
 * compact output would otherwise separate `#text` from `#cdata` and lose the
 * interleaving) and turns pure-CDATA fields into plain strings, so every
 * downstream reader sees a uniform shape. Escaping `&` first is required; the
 * single entity-decode pass at extraction then restores exactly the literal
 * CDATA content. `]]>` cannot appear inside CDATA content per the XML spec, so
 * the non-greedy terminator match is safe.
 */
function preprocessCdata(xml: string): string {
  // Left-to-right lexer — never a blind regex: a `<![CDATA[` opener inside an
  // XML comment or processing instruction is literal text, not a CDATA start,
  // and `<!--` inside CDATA is literal too. Neither construct can nest or
  // overlap in well-formed XML, so scanning them in order is exact.
  const parts: string[] = [];
  let cursor = 0;
  let i = 0;
  while (i < xml.length) {
    if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4);
      i = end === -1 ? xml.length : end + 3;
    } else if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2);
      i = end === -1 ? xml.length : end + 2;
    } else if (xml.startsWith('<![CDATA[', i)) {
      const end = xml.indexOf(']]>', i + 9);
      if (end === -1) break;
      parts.push(xml.slice(cursor, i));
      parts.push(
        xml
          .slice(i + 9, end)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;'),
      );
      i = end + 3;
      cursor = i;
    } else {
      i += 1;
    }
  }
  parts.push(xml.slice(cursor));
  return parts.join('');
}

/** Minimal XML escaping for embedding values into request bodies. */
export function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const ARRAY_TAGS = new Set(['response', 'propstat', 'privilege', 'comp', 'href']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
  isArray: (name) => ARRAY_TAGS.has(name),
});

export interface DavPropstat {
  /** Numeric HTTP status extracted from `HTTP/1.1 200 OK`, undefined when absent/unparseable. */
  status: number | undefined;
  /** Property bag keyed by local tag name. Values are raw parser output (string or nested object). */
  props: Record<string, unknown>;
}

export interface DavResponse {
  /** href elements of the response, entity-decoded. Usually exactly one. */
  hrefs: string[];
  /** Response-level status (RFC 6578 deleted entries carry one), undefined when absent. */
  status: number | undefined;
  propstats: DavPropstat[];
}

export interface DavMultistatus {
  responses: DavResponse[];
  syncToken: string | undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function statusCode(statusText: unknown): number | undefined {
  if (typeof statusText !== 'string') return undefined;
  const m = /\b(\d{3})\b/.exec(statusText);
  return m ? Number(m[1]) : undefined;
}

/**
 * Parses a DAV multistatus document into a normalized, namespace-agnostic
 * structure. Lenient by design (like the regex extraction it replaces):
 * malformed input yields whatever could be recovered, never a throw.
 */
export function parseMultistatus(xml: string): DavMultistatus {
  let doc: unknown;
  try {
    doc = parser.parse(preprocessCdata(xml));
  } catch {
    return { responses: [], syncToken: undefined };
  }
  const root = asRecord(asRecord(doc)?.multistatus);
  if (!root) return { responses: [], syncToken: undefined };

  const responses: DavResponse[] = [];
  const rawResponses = root.response;
  if (Array.isArray(rawResponses)) {
    for (const raw of rawResponses) {
      const rec = asRecord(raw);
      if (!rec) continue;

      const hrefs: string[] = [];
      if (Array.isArray(rec.href)) {
        for (const h of rec.href) {
          const text = scalarText(h)?.trim();
          if (text) hrefs.push(text);
        }
      }

      const propstats: DavPropstat[] = [];
      if (Array.isArray(rec.propstat)) {
        for (const ps of rec.propstat) {
          const psRec = asRecord(ps);
          if (!psRec) continue;
          propstats.push({
            status: statusCode(psRec.status),
            props: asRecord(psRec.prop) ?? {},
          });
        }
      }

      responses.push({ hrefs, status: statusCode(rec.status), propstats });
    }
  }

  const syncToken =
    typeof root['sync-token'] === 'string' && root['sync-token'].trim()
      ? decodeXmlEntities((root['sync-token'] as string).trim())
      : undefined;

  return { responses, syncToken };
}

/**
 * Merged property bag of the successful (2xx) propstats. Properties in
 * failed propstats are unavailable by definition and excluded. When no
 * propstat carries a status at all, every propstat is merged (lenient).
 */
export function okProps(response: DavResponse): Record<string, unknown> {
  const successful = response.propstats.filter(
    (ps) => ps.status === undefined || (ps.status >= 200 && ps.status < 300),
  );
  const merged: Record<string, unknown> = {};
  for (const ps of successful) Object.assign(merged, ps.props);
  return merged;
}

/**
 * Text content of a scalar node, handling fast-xml-parser's structural output:
 * plain text nodes are strings; elements carrying attributes keep their text
 * under `#text`. CDATA never reaches this point — `preprocessCdata` rewrites it
 * as escaped text before parsing, so literal CDATA content is decoded exactly
 * once here like any other text.
 */
function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return decodeXmlEntities(value);
  }
  const rec = asRecord(value);
  if (!rec) return undefined;
  const text = rec['#text'];
  return typeof text === 'string' ? decodeXmlEntities(text) : undefined;
}

/** Entity-decoded text of a simple scalar property (`displayname`, `getctag`, ...). */
export function textProp(props: Record<string, unknown>, localName: string): string | undefined {
  const raw = scalarText(props[localName]);
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Entity-decoded href nested inside a property (`owner-principal`, `source`, ...).
 * Some servers serialize these as bare text rather than a nested href element —
 * both forms are accepted.
 */
export function hrefProp(props: Record<string, unknown>, localName: string): string | undefined {
  const value = props[localName];
  if (typeof value === 'string') {
    const decoded = decodeXmlEntities(value).trim();
    return decoded || undefined;
  }
  const container = asRecord(value);
  const hrefs = container?.href;
  if (!Array.isArray(hrefs)) return undefined;
  for (const h of hrefs) {
    const text = scalarText(h)?.trim();
    if (text) return text;
  }
  return undefined;
}

/** True when the property element is present at all (even self-closing), in any propstat. */
export function hasProp(props: Record<string, unknown>, localName: string): boolean {
  return localName in props;
}
