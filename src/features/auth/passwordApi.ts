/** The Authorization header is fixed before sending, independent of later account changes. */
export async function requestRecoveryPassword(url: string, publishableKey: string, password: string, accessToken: string): Promise<string> {
  const response = await fetch(`${url}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await response.json();
  if (!response.ok) {
    // Older Auth API responses use a numeric code and a separate error_code.
    const code = typeof data?.code === 'string' ? data.code : typeof data?.error_code === 'string' ? data.error_code : '';
    throw Object.assign(new Error('Password update rejected'), { code, status: response.status });
  }
  if (typeof data?.id !== 'string') throw new Error('Invalid recovery session');
  return data.id;
}
