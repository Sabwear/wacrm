import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'

// Singleton instance — one client shared across the whole browser session.
// Creating multiple clients causes auth-lock contention ("Lock was released
// because another request stole it") and intermittent fetch failures.
let browserClient: SupabaseClient | undefined

interface RuntimeEnvWindow {
  __WACRM_ENV__?: {
    url?: string
    anonKey?: string
  }
}

export function createClient() {
  if (browserClient) return browserClient

  const runtimeEnv =
    typeof window !== 'undefined'
      ? (window as unknown as RuntimeEnvWindow).__WACRM_ENV__
      : undefined
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || runtimeEnv?.url
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || runtimeEnv?.anonKey

  if (typeof window === 'undefined' && (!url || !key)) {
    return createBrowserClient(
      url || 'https://placeholder.supabase.co',
      key || 'placeholder-anon-key'
    )
  }

  browserClient = createBrowserClient(url!, key!)

  return browserClient
}
