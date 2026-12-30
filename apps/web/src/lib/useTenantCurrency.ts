'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Returns the active ISP workspace's single configured currency (`tenant.currency`).
 * Only Platform Owner workspace creation chooses a currency; all tenant forms inherit it.
 */
export function useTenantCurrency(): { currency: string; isLoading: boolean } {
  const query = useQuery({
    queryKey: ['settings', 'tenant-currency'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const rows = (await api.get<{ data: Array<{ key: string; value: unknown }> }>('/settings')).data;
      const found = rows.find((r) => r.key === 'tenant.currency')?.value;
      return typeof found === 'string' && /^[A-Z]{3}$/i.test(found) ? found.toUpperCase() : 'USD';
    },
  });
  return { currency: query.data ?? 'USD', isLoading: query.isLoading };
}
