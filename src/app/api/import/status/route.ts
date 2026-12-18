import fs from 'fs';
import path from 'path';
import { connection } from 'next/server';
import { createServerSupabase } from '@/lib/supabase-server';

export async function GET() {
  await connection();
  const db = await createServerSupabase();
  const { error } = await db.from('companies').select('id').limit(1);
  if (!error) return Response.json({ ok: true });

  let sql = '';
  try {
    sql = fs.readFileSync(path.join(process.cwd(), 'supabase', 'require_login.sql'), 'utf8');
  } catch {
    sql = '';
  }

  return Response.json({
    ok: false,
    message: error.message,
    sql,
  });
}
