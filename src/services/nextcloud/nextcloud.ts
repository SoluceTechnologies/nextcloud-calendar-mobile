import { Platform } from 'react-native';
import type { Account, CalendarAppStatus, ServerCapabilities } from '@/types';
import { httpErrorFrom } from '../shared/errors';
import { trustedFetch } from '../shared/trustedFetch';
import { basicAuth } from '../shared/basicAuth';


export async function exchangeOneTimeToken(params: {
  baseUrl: string;
  username: string;
  oneTimeToken: string;
}): Promise<string> {
  const url = `${params.baseUrl}/ocs/v2.php/core/getapppassword-onetime`;
  const res = await trustedFetch(url, {
    headers: {
      Authorization: basicAuth(params.username, params.oneTimeToken),
      'OCS-APIRequest': 'true',
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw httpErrorFrom(res, 'exchangeOneTimeToken');

  const json = await res.json();
  const appPassword = json?.ocs?.data?.apppassword;
  if (typeof appPassword !== 'string' || !appPassword) {
    throw new Error('exchangeOneTimeToken: response carried no apppassword');
  }
  return appPassword;
}

export async function revokeAppPassword(
  account: Pick<Account, 'baseUrl' | 'username' | 'appPassword'>
): Promise<void> {
  const res = await trustedFetch(`${account.baseUrl}/ocs/v2.php/core/apppassword`, {
    method: 'DELETE',
    headers: {
      Authorization: basicAuth(account.username, account.appPassword),
      'OCS-APIRequest': 'true',
      Accept: 'application/json',
    },
    timeoutMs: 5000,
  });
  if (!res.ok) throw httpErrorFrom(res, 'revokeAppPassword');
}

export async function startLoginFlow(baseUrl: string): Promise<{ loginUrl: string; pollToken: string }> {
  const res = await trustedFetch(`${baseUrl}/index.php/login/v2`, {
    method: 'POST',
    headers: {
      'User-Agent': `Nextcloud Calendar (${Platform.OS === 'ios' ? 'iOS' : 'Android'})`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw httpErrorFrom(res, 'startLoginFlow');

  const json = await res.json();
  const loginUrl = json?.login;
  const pollToken = json?.poll?.token;
  if (typeof loginUrl !== 'string' || !loginUrl || typeof pollToken !== 'string' || !pollToken) {
    throw new Error('startLoginFlow: response carried no login URL or poll token');
  }
  return { loginUrl, pollToken };
}

export async function pollLoginFlow(params: {
  baseUrl: string;
  pollToken: string;
}): Promise<{ loginName: string; appPassword: string } | null> {
  const res = await trustedFetch(`${params.baseUrl}/index.php/login/v2/poll`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: `token=${encodeURIComponent(params.pollToken)}`,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw httpErrorFrom(res, 'pollLoginFlow');

  const json = await res.json();
  const loginName = json?.loginName;
  const appPassword = json?.appPassword;
  if (typeof loginName !== 'string' || !loginName || typeof appPassword !== 'string' || !appPassword) {
    throw new Error('pollLoginFlow: response carried no login name or app password');
  }
  return { loginName, appPassword };
}

export async function fetchUserInfo(
  account: Pick<Account, 'baseUrl' | 'username' | 'appPassword' | 'davUserId'>
): Promise<{ timezone: string; email: string; displayName: string }> {
  try {
    const url = `${account.baseUrl}/ocs/v2.php/cloud/users/${encodeURIComponent(account.davUserId)}`;
    const res = await trustedFetch(url, {
      headers: {
        Authorization: basicAuth(account.username, account.appPassword),
        'OCS-APIRequest': 'true',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return { timezone: '', email: '', displayName: '' };
    const json = await res.json();
    const data = json?.ocs?.data;
    return {
      timezone: (data?.timezone as string) || '',
      email: (data?.email as string) || '',
      displayName: (data?.displayname as string) || (data?.['display-name'] as string) || '',
    };
  } catch {
    return { timezone: '', email: '', displayName: '' };
  }
}

export async function fetchCalendarApp(
  account: Pick<Account, 'baseUrl' | 'username' | 'appPassword'>
): Promise<CalendarAppStatus> {
  try {
    const url = `${account.baseUrl}/ocs/v2.php/core/navigation/apps`;
    const res = await trustedFetch(url, {
      headers: {
        Authorization: basicAuth(account.username, account.appPassword),
        'OCS-APIRequest': 'true',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return 'unknown';
    const json = await res.json();
    const apps = json?.ocs?.data;
    if (!Array.isArray(apps)) return 'unknown';
    return apps.some((a) => a?.id === 'calendar') ? 'available' : 'unconfigured';
  } catch {
    return 'unknown';
  }
}

async function fetchServerCaps(
  account: Pick<Account, 'baseUrl' | 'username' | 'appPassword'>
): Promise<Partial<Omit<ServerCapabilities, 'calendarApp'>>> {
  try {
    const url = `${account.baseUrl}/ocs/v2.php/cloud/capabilities`;
    const res = await trustedFetch(url, {
      headers: {
        Authorization: basicAuth(account.username, account.appPassword),
        'OCS-APIRequest': 'true',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return {};
    const json = await res.json();
    const apps: Record<string, unknown> | undefined = json?.ocs?.data?.capabilities;
    return apps ? { talkEnabled: 'spreed' in apps } : {};
  } catch {
    return {};
  }
}

export async function fetchCapabilities(
  account: Pick<Account, 'baseUrl' | 'username' | 'appPassword'>
): Promise<Partial<ServerCapabilities>> {
  const [caps, calendarApp] = await Promise.all([
    fetchServerCaps(account),
    fetchCalendarApp(account),
  ]);
  return { ...caps, calendarApp };
}
