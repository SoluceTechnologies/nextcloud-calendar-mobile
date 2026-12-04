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
  cdataPropName: '#cdata',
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
    doc = parser.parse(xml);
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
 * under `#text`; CDATA sections land under `#cdata`. Entity decoding applies
 * only to regular text — CDATA content is literal by specification.
 */
function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return decodeXmlEntities(value);
  }
  const rec = asRecord(value);
  if (!rec) return undefined;
  let out = '';
  let found = false;
  const text = rec['#text'];
  if (typeof text === 'string') {
    out += decodeXmlEntities(text);
    found = true;
  }
  const cdata = rec['#cdata'];
  const cdataParts = Array.isArray(cdata) ? cdata : [cdata];
  for (const part of cdataParts) {
    if (typeof part === 'string') {
      out += part;
      found = true;
    }
  }
  return found ? out : undefined;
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
