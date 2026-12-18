import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

const CACHE_HEADERS = ['cache-control', 'expires', 'pragma'] as const;

function carry(from: NextResponse, to: NextResponse) {
  from.cookies.getAll().forEach((cookie) => {
    to.cookies.set(cookie);
  });
  for (const header of CACHE_HEADERS) {
    const value = from.headers.get(header);
    if (value) to.headers.set(header, value);
  }
  return to;
}

function isPublic(pathname: string) {
  return pathname === '/login' || pathname === '/api/login' || pathname === '/api/logout';
}

export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.next();

  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => supabaseResponse.cookies.set(name, value, options));
        Object.entries(headers).forEach(([name, value]) => supabaseResponse.headers.set(name, value));
      },
    },
  });

  // セッションの更新は getClaims の直前まで他の処理を挟まない。
  let signedIn = false;
  try {
    const { data } = await supabase.auth.getClaims();
    const claims = data?.claims;
    signedIn = Boolean(claims?.sub) && claims?.role === 'authenticated' && claims?.is_anonymous !== true;
  } catch {
    signedIn = false;
  }

  const pathname = request.nextUrl.pathname;
  const loginRequired = Boolean(process.env.APP_LOGIN_EMAIL?.trim());
  if (loginRequired && !signedIn && !isPublic(pathname)) {
    if (pathname.startsWith('/api/')) {
      return carry(supabaseResponse, NextResponse.json({ error: 'ログインしてください' }, { status: 401 }));
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = '';
    return carry(supabaseResponse, NextResponse.redirect(loginUrl));
  }
  if (signedIn && pathname === '/login') {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = '/';
    homeUrl.search = '';
    return carry(supabaseResponse, NextResponse.redirect(homeUrl));
  }
  return supabaseResponse;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
