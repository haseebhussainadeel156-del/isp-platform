'use client';

import { PartnerTierListPage } from '@/components/PartnerTierListPage';

export default function FranchisesPage() {
  return (
    <PartnerTierListPage
      tier="FRANCHISE"
      title="Franchises"
      subtitle="Top-level partners directly under the ISP. Only Franchises receive direct ISP deposits and credits, and fund their Dealers."
    />
  );
}
