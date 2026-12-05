import { Alert, Linking } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import {
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Paperclip,
  type LucideIcon,
} from 'lucide-react-native';

import {
  trustedFetch,
  ResponseTooLargeError,
  type TrustedResponse,
} from '@/services/shared/trustedFetch';
import { fetchEventIcs, findFileHrefById } from '@/services/nextcloud/caldav';
import { basicAuth } from '@/services/shared/basicAuth';
import { base64Fingerprint, extractEventAttachments } from '@/utils/caldav-parse';
import i18n from '@/utils/i18n';
import type { Account, EventAttachment } from '@/types';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_CACHE_TTL_MS = 60 * 60 * 1000;
const SERVER_RELATIVE_PATH = /^\/(?!\/)/;

const EXT = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'heif', 'bmp'],
  spreadsheet: ['csv', 'xls', 'xlsx', 'ods', 'tsv'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac'],
  video: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'bz2', '7z', 'rar'],
  text: ['txt', 'md', 'log'],
};

function baseName(filename?: string): string | undefined {
  return filename?.split('/').pop()?.trim();
}

function extOf(filename?: string): string {
  const name = baseName(filename) ?? '';
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function attachmentIcon(att: EventAttachment): LucideIcon {
  const mime = (att.fmttype ?? '').toLowerCase();
  const ext = extOf(att.filename);
  if (mime.startsWith('image/') || EXT.image.includes(ext)) return FileImage;
  if (
    mime.includes('spreadsheet') || mime.includes('excel') || mime === 'text/csv' ||
    EXT.spreadsheet.includes(ext)
  ) return FileSpreadsheet;
  if (mime.startsWith('audio/') || EXT.audio.includes(ext)) return FileAudio;
  if (mime.startsWith('video/') || EXT.video.includes(ext)) return FileVideo;
  if (
    mime.includes('zip') || mime.includes('compressed') || mime.includes('archive') ||
    EXT.archive.includes(ext)
  ) return FileArchive;
  if (mime === 'application/pdf' || ext === 'pdf') return FileText;
  if (mime.startsWith('text/') || EXT.text.includes(ext)) return FileText;
  if (mime) return FileIcon;
  return Paperclip;
}

export function formatBytes(n?: number): string | undefined {
  if (!n || !Number.isFinite(n) || n <= 0) return undefined;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function attachmentDisplayName(att: EventAttachment): string {
  return baseName(att.filename) || i18n.t('event.attachmentUntitled');
}

function isOpenableUri(uri?: string): boolean {
  return !!uri && (/^https?:/i.test(uri) || SERVER_RELATIVE_PATH.test(uri));
}

export function isOpenableAttachment(att: EventAttachment): boolean {
  return !!att.base64 || !!att.inline || isOpenableUri(att.uri);
}

function originOf(url: string): string {
  const m = url.match(/^(https?):\/\/(?:[^@/?#]*@)?([^/?#]+)/i);
  return m ? `${m[1].toLowerCase()}://${m[2].toLowerCase()}` : '';
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-80) || 'attachment';
}

function isSameOrigin(uri: string, account: Account | null): boolean {
  const origin = originOf(uri);
  return !!origin && !!account && origin === originOf(account.baseUrl);
}

function nextcloudFileId(uri: string): string | undefined {
  const path = new URL(uri).pathname;
  if (path.includes('/remote.php/')) return undefined;
  return /\/f\/(\d+)\/?$/.exec(path)?.[1];
}

function decodedBase64Bytes(b64: string): number {
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor(b64.length * 3 / 4) - padding);
}

function base64Size(att: EventAttachment): number {
  return Math.max(att.size ?? 0, decodedBase64Bytes(att.base64 ?? ''));
}

async function pruneAttachmentCache(dir: string): Promise<void> {
  try {
    const cutoff = Date.now() - ATTACHMENT_CACHE_TTL_MS;
    for (const entry of await FileSystem.readDirectoryAsync(dir)) {
      const createdAt = parseInt(entry, 10);
      if (Number.isFinite(createdAt) && createdAt < cutoff) {
        await FileSystem.deleteAsync(dir + entry, { idempotent: true }).catch(() => {});
      }
    }
  } catch {
  }
}

async function cacheFileFor(att: EventAttachment): Promise<string> {
  const root = FileSystem.cacheDirectory;
  if (!root) throw new Error('no-cache-directory');
  const dir = `${root}attachments/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  void pruneAttachmentCache(dir);
  const ext = extOf(att.filename);
  const base = sanitizeFilename(baseName(att.filename) || 'attachment');
  const name = ext ? base : `${base}${guessExt(att.fmttype)}`;
  const downloadDir = `${dir}${Date.now()}/`;
  await FileSystem.makeDirectoryAsync(downloadDir, { intermediates: true });
  return downloadDir + name;
}

function guessExt(mime?: string): string {
  if (!mime) return '';
  const known: Record<string, string> = {
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    'text/csv': '.csv',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'application/zip': '.zip',
  };
  return known[mime.toLowerCase()] ?? '';
}

async function shareFile(fileUri: string, att: EventAttachment): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('sharing-unavailable');
  }
  await Sharing.shareAsync(fileUri, {
    mimeType: att.fmttype || undefined,
    dialogTitle: attachmentDisplayName(att),
  });
}

async function openBase64Attachment(att: EventAttachment): Promise<void> {
  if (base64Size(att) > MAX_ATTACHMENT_BYTES) {
    Alert.alert(i18n.t('event.attachmentTooLarge'));
    return;
  }
  const fileUri = await cacheFileFor(att);
  await FileSystem.writeAsStringAsync(fileUri, att.base64!, {
    encoding: FileSystem.EncodingType.Base64,
  });
  await shareFile(fileUri, att);
}

async function openUriAttachment(
  att: EventAttachment,
  account: Account | null,
): Promise<void> {
  if (att.size && att.size > MAX_ATTACHMENT_BYTES) {
    Alert.alert(i18n.t('event.attachmentTooLarge'));
    return;
  }

  const serverRelative = SERVER_RELATIVE_PATH.test(att.uri!);
  if (serverRelative && !account) throw new Error('relative-attachment-no-account');
  const linkUri = serverRelative ? new URL(att.uri!, account!.baseUrl).href : att.uri!;

  if (!isSameOrigin(linkUri, account)) {
    await Linking.openURL(linkUri);
    return;
  }

  const fileId = nextcloudFileId(linkUri);
  const uri = fileId ? await findFileHrefById(account!, fileId) : linkUri;
  if (!uri) throw new Error('attachment-file-not-found');

  const authHeaders = {
    Authorization: basicAuth(account!.username, account!.appPassword),
  };

  try {
    const head = await trustedFetch(uri, {
      method: 'HEAD',
      headers: authHeaders,
      timeoutMs: 15000,
    });
    const len = Number(head.headers.get('content-length'));
    if (head.ok && Number.isFinite(len) && len > MAX_ATTACHMENT_BYTES) {
      Alert.alert(i18n.t('event.attachmentTooLarge'));
      return;
    }
  } catch {
  }

  let res: TrustedResponse;
  try {
    res = await trustedFetch(uri, {
      headers: authHeaders,
      timeoutMs: 30000,
      maxBodyBytes: MAX_ATTACHMENT_BYTES,
    });
  } catch (e) {
    if (e instanceof ResponseTooLargeError) {
      Alert.alert(i18n.t('event.attachmentTooLarge'));
      return;
    }
    throw e;
  }
  if (!res.ok) {
    throw new Error(`attachment-download-${res.status}`);
  }
  const contentLength = Number(res.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_ATTACHMENT_BYTES) {
    Alert.alert(i18n.t('event.attachmentTooLarge'));
    return;
  }
  const body = await res.base64();
  if (decodedBase64Bytes(body) > MAX_ATTACHMENT_BYTES) {
    Alert.alert(i18n.t('event.attachmentTooLarge'));
    return;
  }
  const fileUri = await cacheFileFor(att);
  await FileSystem.writeAsStringAsync(fileUri, body, {
    encoding: FileSystem.EncodingType.Base64,
  });
  await shareFile(fileUri, att);
}

async function openInlineAttachment(
  att: EventAttachment,
  account: Account | null,
  href?: string,
): Promise<void> {
  if (att.size && att.size > MAX_ATTACHMENT_BYTES) {
    Alert.alert(i18n.t('event.attachmentTooLarge'));
    return;
  }
  if (!account || !href) throw new Error('inline-attachment-no-source');
  const ics = await fetchEventIcs(account, href);
  const match = extractEventAttachments(ics).find(
    (candidate) =>
      !!candidate.base64 &&
      (candidate.filename ?? '') === (att.filename ?? '') &&
      (candidate.fmttype ?? '') === (att.fmttype ?? '') &&
      (candidate.size ?? 0) === (att.size ?? 0) &&
      (!att.digest || base64Fingerprint(candidate.base64) === att.digest),
  );
  if (!match?.base64) throw new Error('inline-attachment-not-found');
  await openBase64Attachment({ ...att, base64: match.base64 });
}

export async function openAttachment(
  att: EventAttachment,
  account: Account | null,
  href?: string,
): Promise<void> {
  try {
    if (att.base64) {
      await openBase64Attachment(att);
    } else if (att.inline) {
      await openInlineAttachment(att, account, href);
    } else if (isOpenableUri(att.uri)) {
      await openUriAttachment(att, account);
    }
  } catch (error) {
    console.warn('[attachments] open failed', error);
    Alert.alert(i18n.t('event.attachmentOpenError'));
  }
}
