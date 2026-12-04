import type { Metadata } from 'next';
import QuotesClient from './quotes-client';

export const metadata: Metadata = {
  title: '見積を作成 | クレーンPRO',
};

export default function QuotesPage() {
  return <QuotesClient />;
}
