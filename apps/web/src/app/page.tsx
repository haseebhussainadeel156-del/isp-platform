'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { LoadingState } from '@isp/ui';
import { fetchMe } from '@/lib/api';

export default function HomePage() {
  const router = useRouter();

  React.useEffect(() => {
    fetchMe()
      .then((me) =>
        router.replace(me.context.isPlatformOwner && !me.context.tenantId ? '/platform' : '/dashboard'),
      )
      .catch(() => router.replace('/login'));
  }, [router]);

  return <LoadingState message="Opening workspace…" />;
}
