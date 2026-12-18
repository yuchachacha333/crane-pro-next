'use client';

import { FormEvent, useState } from 'react';

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error || 'ログインできませんでした');
        setPending(false);
        return;
      }
      // クッキーを置いたあと、配車画面のデータを読み直す。
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/');
    } catch {
      setError('通信できませんでした');
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-full items-center justify-center px-4 py-16">
      <form onSubmit={onSubmit} className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold text-slate-900">クレーンPRO</h1>
        <p className="mt-1 text-sm text-slate-500">パスワードを入力してください。</p>
        <label className="sr-only" htmlFor="username">
          利用者
        </label>
        <input
          id="username"
          name="username"
          autoComplete="username"
          defaultValue="crane-pro"
          readOnly
          tabIndex={-1}
          className="sr-only"
        />
        <label htmlFor="password" className="mt-5 block text-sm font-medium text-slate-700">
          パスワード
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base outline-none focus:border-teal-600"
        />
        {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
        <button
          type="submit"
          disabled={pending}
          className="mt-5 w-full rounded-xl bg-teal-600 px-3 py-2.5 font-bold text-white disabled:opacity-60"
        >
          {pending ? '確認しています…' : '入る'}
        </button>
        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          スマホでは、このパスワードを保存すると顔認証や指紋で呼び出せます。忘れたときは管理者に再設定を頼んでください。
        </p>
      </form>
    </main>
  );
}
