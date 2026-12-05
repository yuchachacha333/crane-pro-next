import type { Metadata } from 'next';
import PayablesClient from './payables-client';

export const metadata: Metadata = {
  title: '庸車支払の照合 | クレーンPRO',
};

export default function PayablesPage() {
  return <PayablesClient />;
}
