import 'react-native-url-polyfill/auto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { isRecoveryUrl } from '@/features/auth/recoveryLinks';
import { requestRecoveryPassword } from '@/features/auth/passwordApi';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

const storage = Platform.OS === 'web'
  ? undefined
  : {
      getItem: (key: string) => SecureStore.getItemAsync(key),
      setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
      removeItem: (key: string) => SecureStore.deleteItemAsync(key),
    };

export const supabase: SupabaseClient | null = url && publishableKey
  ? createClient(url, publishableKey, {
      auth: {
        storage,
        autoRefreshToken: true,
        persistSession: true,
        // The recovery route owns token/code exchange and removes credentials from its URL.
        detectSessionInUrl: Platform.OS === 'web' && !(typeof window !== 'undefined' && isRecoveryUrl(window.location.href)),
      },
    })
  : null;

export const isSupabaseConfigured = supabase !== null;

/**
 * A one-off PKCE auth client for a social sign-in or link on this device (S18-C). The app's own client keeps the
 * implicit flow, because a PKCE recovery email would only open on the device that asked for it (S04-B). This one
 * holds its code verifier in memory only, never refreshes, and hands the session it gets to the app's client.
 */
export function createOAuthClient() {
  if (!url || !publishableKey) throw new Error('Supabase is not configured');
  return createClient(url, publishableKey, {
    auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'zipmori-oauth' },
  }).auth;
}

export async function updateRecoveryPassword(password: string, accessToken: string): Promise<string> {
  if (!url || !publishableKey) throw new Error('Supabase is not configured');
  return requestRecoveryPassword(url, publishableKey, password, accessToken);
}