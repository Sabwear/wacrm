import { connection } from 'next/server'

export async function GET() {
  await connection()
  // Use bracket notation so Next.js does not inline build-time `undefined`
  // values over runtime Worker variables configured in Cloudflare.
  const url = process.env['NEXT_PUBLIC_SUPABASE_URL']?.trim() ?? ''
  const anonKey = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY']?.trim() ?? ''
  const payload = JSON.stringify({ url, anonKey })

  return new Response(`window.__WACRM_ENV__=${payload};`, {
    status: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}
