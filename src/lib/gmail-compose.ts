/** Gmailの作成画面を、宛先・件名・本文入りで開く */
export function gmailComposeUrl(input: { to?: string; subject: string; body: string }) {
  const url = new URL('https://mail.google.com/mail/u/0/');
  const to = String(input.to || '').trim();
  if (to) url.searchParams.set('to', to);
  url.searchParams.set('su', input.subject);
  url.searchParams.set('body', input.body);
  url.searchParams.set('tf', 'cm');
  return url.toString();
}
