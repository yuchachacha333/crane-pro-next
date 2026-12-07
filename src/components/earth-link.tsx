'use client';

import { Globe } from 'lucide-react';
import { googleEarthUrl } from '@/lib/google-earth';

export default function EarthLink({ address, size = 'sm' }: { address: string; size?: 'sm' | 'md' }) {
  const href = googleEarthUrl(address);
  const box = size === 'sm' ? 'h-6 w-6' : 'h-10 w-10';
  const icon = size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5';
  return (
    <a
      href={href || undefined}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="この住所を Google Earth で開く"
      title={href ? `Google Earth で開く: ${address.replace(/\s+/g, ' ').trim()}` : '住所がないので Google Earth を開けません'}
      onClick={(event) => {
        if (!href) event.preventDefault();
      }}
      className={`inline-flex shrink-0 ${box} items-center justify-center rounded-md text-sky-800 hover:bg-sky-100 ${href ? '' : 'opacity-30'}`}
    >
      <Globe className={icon} aria-hidden="true" />
    </a>
  );
}
