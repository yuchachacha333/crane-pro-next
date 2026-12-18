import { connection } from 'next/server';
import { createServerSupabase } from '@/lib/supabase-server';

const NO_STORE = {
  'cache-control': 'private, no-cache, no-store, must-revalidate, max-age=0',
  expires: '0',
  pragma: 'no-cache',
};

export async function POST(request: Request) {
  await connection();
  const email = process.env.APP_LOGIN_EMAIL?.trim();
  if (!email) {
    return Response.json({ error: 'ログインの設定がまだありません。管理者に連絡してください。' }, { status: 500, headers: NO_STORE });
  }

  let password = '';
  try {
    const body = (await request.json()) as { password?: unknown };
    password = String(body.password ?? '');
  } catch {
    password = '';
  }
  if (!password) {
    return Response.json({ error: 'パスワードを入力してください' }, { status: 400, headers: NO_STORE });
  }

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return Response.json({ error: 'パスワードが違います' }, { status: 401, headers: NO_STORE });
  }
  return Response.json({ ok: true }, { headers: NO_STORE });
}
