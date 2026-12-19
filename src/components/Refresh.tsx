'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Keeps a live incident moving on screen without a reload. */
export function Refresh({ everyMs = 3000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(id);
  }, [router, everyMs]);
  return null;
}
