'use client';

import { PartnerTierListPage } from '@/components/PartnerTierListPage';

export default function SubDealersPage() {
  return (
    <PartnerTierListPage
      tier="SUB_DEALER"
      title="Sub-Dealers"
      subtitle="Partners operating under a Dealer. Funded via downward transfer from their parent Dealer; withdrawals return upward to that Dealer."
    />
  );
}
