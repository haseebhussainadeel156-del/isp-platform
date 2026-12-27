'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { LoadingState } from '@isp/ui';
import { fetchMe } from '@/lib/api';

export default function HomePage() {
  const router = useRouter();

  React.useEffect(() => {
    fetchMe()
      .then(() => router.replace('/dashboard'))
      .catch(() => router.replace('/login'));
  }, [router]);

  return <LoadingState message="Opening workspace…" />;
}
