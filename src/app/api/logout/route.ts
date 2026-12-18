import { connection } from 'next/server';
import { createServerSupabase } from '@/lib/supabase-server';

export async function POST() {
  await connection();
  const supabase = await createServerSupabase();
  await supabase.auth.signOut();
  return Response.json(
    { ok: true },
    {
      headers: {
        'cache-control': 'private, no-cache, no-store, must-revalidate, max-age=0',
        expires: '0',
        pragma: 'no-cache',
      },
    }
  );
}
