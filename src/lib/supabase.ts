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

export async function updateRecoveryPassword(password: string, accessToken: string): Promise<string> {
  if (!url || !publishableKey) throw new Error('Supabase is not configured');
  return requestRecoveryPassword(url, publishableKey, password, accessToken);
}