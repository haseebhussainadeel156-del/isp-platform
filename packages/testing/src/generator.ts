/**
 * Synthetic data generator (G5).
 * Generates N branches, Model A partner hierarchy, and subscribers with realistic
 * distributions in bounded bulk batches — ready for G4 search benchmarks and
 * Phase 3 billing load tests.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';

const FIRST_NAMES = [
  'Amina', 'Bilal', 'Tariq', 'Zara', 'Omar', 'Hina', 'Salman', 'Nadia', 'Usman', 'Sana',
  'Imran', 'Ayesha', 'Kamran', 'Farah', 'Adeel', 'Maha', 'Raza', 'Sadia', 'Faisal', 'Kiran',
];
const LAST_NAMES = [
  'Khan', 'Ahmed', 'Malik', 'Qureshi', 'Siddiqui', 'Raza', 'Hassan', 'Chaudhry', 'Butt', 'Sheikh',
  'Mirza', 'Iqbal', 'Farooq', 'Javed', 'Aslam', 'Niazi', 'Abbasi', 'Yousaf', 'Mahmood', 'Zafar',
];

export interface GenerateDataOptions {
  tenantSlug?: string;
  tenantName?: string;
  branches?: number;
  franchises?: number;
  dealersPerFranchise?: number;
  subDealersPerDealer?: number;
  subscribers: number;
  batchSize?: number;
}

export interface GenerateDataResult {
  tenantId: string;
  tenantSlug: string;
  branchesCreated: number;
  partnersCreated: number;
  subscribersCreated: number;
  elapsedMs: number;
}

/** Simple deterministic PRNG (Mulberry32) so benchmarks are repeatable. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function generateSyntheticData(
  admin: PrismaClient,
  options: GenerateDataOptions,
): Promise<GenerateDataResult> {
  const startedAt = Date.now();
  const rng = mulberry32(20261228);
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

  const slug = options.tenantSlug ?? `loadtest-${randomUUID().slice(0, 8)}`;
  const tenant = await admin.tenant.upsert({
    where: { slug },
    update: {},
    create: {
      name: options.tenantName ?? `Synthetic ISP (${slug})`,
      slug,
      status: 'ACTIVE',
    },
  });

  const branchCount = options.branches ?? 3;
  const branchIds: string[] = [];
  for (let i = 0; i < branchCount; i++) {
    const code = `BR-${String(i + 1).padStart(2, '0')}`;
    const branch = await admin.branch.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code } },
      update: {},
      create: { tenantId: tenant.id, name: `Branch ${i + 1}`, code, status: 'ACTIVE' },
    });
    branchIds.push(branch.id);
  }

  // Model A partner tree
  const franchises = options.franchises ?? 2;
  const dealersPerF = options.dealersPerFranchise ?? 2;
  const subsPerD = options.subDealersPerDealer ?? 2;
  const partnerIds: string[] = [];
  let partnersCreated = 0;

  for (let f = 0; f < franchises; f++) {
    const fCode = `FR-${f + 1}`;
    const fr = await admin.partner.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: fCode } },
      update: {},
      create: {
        tenantId: tenant.id,
        tier: 'FRANCHISE',
        code: fCode,
        name: `Franchise ${f + 1}`,
        branchId: branchIds[f % branchIds.length],
        wallet: { create: { tenantId: tenant.id, currency: 'USD' } },
      },
    });
    partnerIds.push(fr.id);
    partnersCreated++;

    for (let d = 0; d < dealersPerF; d++) {
      const dCode = `DL-${f + 1}-${d + 1}`;
      const dl = await admin.partner.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: dCode } },
        update: {},
        create: {
          tenantId: tenant.id,
          parentPartnerId: fr.id,
          tier: 'DEALER',
          code: dCode,
          name: `Dealer ${f + 1}.${d + 1}`,
          branchId: branchIds[d % branchIds.length],
          wallet: { create: { tenantId: tenant.id, currency: 'USD' } },
        },
      });
      partnerIds.push(dl.id);
      partnersCreated++;

      for (let s = 0; s < subsPerD; s++) {
        const sCode = `SD-${f + 1}-${d + 1}-${s + 1}`;
        const sd = await admin.partner.upsert({
          where: { tenantId_code: { tenantId: tenant.id, code: sCode } },
          update: {},
          create: {
            tenantId: tenant.id,
            parentPartnerId: dl.id,
            tier: 'SUB_DEALER',
            code: sCode,
            name: `SubDealer ${f + 1}.${d + 1}.${s + 1}`,
            branchId: branchIds[s % branchIds.length],
            wallet: { create: { tenantId: tenant.id, currency: 'USD' } },
          },
        });
        partnerIds.push(sd.id);
        partnersCreated++;
      }
    }
  }

  // Bulk insert N subscribers in batches
  const batchSize = options.batchSize ?? 1000;
  const runTag = randomUUID().slice(0, 4).toUpperCase();
  const statuses: Array<'PROSPECT' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED'> = [
    'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE',
    'PROSPECT', 'SUSPENDED', 'TERMINATED',
  ];
  let created = 0;

  for (let offset = 0; offset < options.subscribers; offset += batchSize) {
    const count = Math.min(batchSize, options.subscribers - offset);
    const rows: Prisma.SubscriberCreateManyInput[] = [];
    for (let i = 0; i < count; i++) {
      const idx = offset + i + 1;
      const first = pick(FIRST_NAMES);
      const last = pick(LAST_NAMES);
      const phone = `+92300${String(1000000 + (idx % 8999999)).slice(0, 7)}`;
      rows.push({
        tenantId: tenant.id,
        reference: `SUB-${runTag}-${String(idx).padStart(6, '0')}`,
        type: idx % 10 === 0 ? 'BUSINESS' : 'INDIVIDUAL',
        displayName: `${first} ${last} ${idx}`,
        phone,
        phoneNormalized: phone,
        email: `user${idx}@${slug}.test`,
        emailNormalized: `user${idx}@${slug}.test`,
        branchId: branchIds[idx % branchIds.length],
        partnerRef: partnerIds[idx % partnerIds.length],
        billingType: idx % 5 === 0 ? 'POSTPAID' : 'PREPAID',
        status: pick(statuses),
        tags: idx % 4 === 0 ? ['fiber', 'vip'] : ['broadband'],
      });
    }
    await admin.subscriber.createMany({ data: rows, skipDuplicates: true });
    created += rows.length;
  }

  return {
    tenantId: tenant.id,
    tenantSlug: slug,
    branchesCreated: branchCount,
    partnersCreated,
    subscribersCreated: created,
    elapsedMs: Date.now() - startedAt,
  };
}
