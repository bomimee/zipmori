export type RecoveryCallback =
  | { kind: 'tokens'; accessToken: string; refreshToken: string }
  | { kind: 'code'; code: string }
  | { kind: 'invalid' };

export type RecoveryParams = Record<string, string | string[] | undefined>;
const keys = ['access_token', 'refresh_token', 'code', 'type', 'error', 'error_code', 'error_description'];

export function isRecoveryUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'zipmori:') return (url.hostname === 'reset-password' && !url.pathname.replace(/\//g, '')) || (!url.hostname && url.pathname === '/reset-password');
    return ['http:', 'https:', 'exp:', 'exps:'].includes(url.protocol) && ['/reset-password', '/--/reset-password'].includes(url.pathname);
  } catch { return false; }
}

export function hasRecoveryParams(params: RecoveryParams): boolean {
  return keys.some((key) => params[key] !== undefined);
}

export function parseRecoveryParams(params: RecoveryParams): RecoveryCallback {
  if (keys.some((key) => Array.isArray(params[key]))) return { kind: 'invalid' };
  const value = params as Record<string, string | undefined>;
  if (value.error !== undefined || value.error_code !== undefined || value.error_description !== undefined) return { kind: 'invalid' };
  const valid = (text: string | undefined) => !!text && text.length <= 16_384 && !/\s/.test(text);
  if (valid(value.code) && !value.access_token && !value.refresh_token && (!value.type || value.type === 'recovery')) return { kind: 'code', code: value.code! };
  if (!value.code && value.type === 'recovery' && valid(value.access_token) && valid(value.refresh_token)) return { kind: 'tokens', accessToken: value.access_token!, refreshToken: value.refresh_token! };
  return { kind: 'invalid' };
}

function recoveryUrlParams(value: string): RecoveryParams {
  const url = new URL(value);
  const params: RecoveryParams = {};
  const fragment = new URLSearchParams(url.hash.slice(1));
  for (const key of keys) {
    const values = [...url.searchParams.getAll(key), ...fragment.getAll(key)];
    if (values.length) params[key] = values.length === 1 ? values[0] : values;
  }
  return params;
}

export function hasRecoveryUrlParams(value: string): boolean {
  return isRecoveryUrl(value) && hasRecoveryParams(recoveryUrlParams(value));
}

export function parseRecoveryUrl(value: string): RecoveryCallback {
  if (!isRecoveryUrl(value)) return { kind: 'invalid' };
  return parseRecoveryParams(recoveryUrlParams(value));
}

export function sameRecoveryCallback(left: RecoveryCallback, right: RecoveryCallback): boolean {
  if (left.kind === 'tokens' && right.kind === 'tokens') return left.accessToken === right.accessToken && left.refreshToken === right.refreshToken;
  if (left.kind === 'code' && right.kind === 'code') return left.code === right.code;
  return left.kind === 'invalid' && right.kind === 'invalid';
}

// Credentials stay in mounted route memory; remove them from visible history.
export function clearRecoveryBrowserUrl() {
  if (typeof window !== 'undefined' && window.location && isRecoveryUrl(window.location.href)) {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }
}

export function recoveryRedirectUrl(nativeUrl = 'zipmori://reset-password'): string {
  if (typeof window !== 'undefined' && window.location && /^https?:$/.test(window.location.protocol)) return `${window.location.origin}/reset-password`;
  return nativeUrl;
}
