import type { Metadata } from 'next';
import TodayClient from './today-client';

export const metadata: Metadata = {
  title: '今日やること | クレーンPRO',
};

export default function TodayPage() {
  return <TodayClient />;
}
