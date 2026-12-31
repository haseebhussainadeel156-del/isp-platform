'use client';

import { PartnerTierListPage } from '@/components/PartnerTierListPage';

export default function DealersPage() {
  return (
    <PartnerTierListPage
      tier="DEALER"
      title="Dealers"
      subtitle="Partners operating under a Franchise. Funded via downward transfer from their parent Franchise; withdrawals return upward to that Franchise."
    />
  );
}
