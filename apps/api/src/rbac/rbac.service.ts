import { Injectable } from '@nestjs/common';
import { computeEffectivePermissions } from '@isp/rbac';
import type { MembershipStatus } from '@isp/database';
import { DatabaseService } from '../database/database.module';

export interface ChainNode {
  id: string;
  status: MembershipStatus;
  granted: string[];
  parentMembershipId: string | null;
  branchId: string | null;
  roleTemplateCode: string | null;
}

export interface EffectiveResult {
  chain: ChainNode[];
  /** Empty when the membership (or any ancestor) is not ACTIVE. */
  effective: Set<string>;
}

@Injectable()
export class RbacService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Loads the ancestor chain root → target for a membership.
   * Always use the admin connection: the chain is authorization metadata.
   */
  async loadChain(membershipId: string, tenantId: string): Promise<ChainNode[]> {
    const chain: ChainNode[] = [];
    const seen = new Set<string>();
    let currentId: string | null = membershipId;

    while (currentId) {
      if (seen.has(currentId)) throw new Error('Membership hierarchy contains a cycle');
      seen.add(currentId);
      if (chain.length > 32) throw new Error('Membership hierarchy is too deep');

      const membership: {
        id: string;
        status: MembershipStatus;
        parentMembershipId: string | null;
        branchId: string | null;
        roleTemplateCode: string | null;
        permissions: { permissionCode: string }[];
      } | null = await this.db.admin.userMembership.findFirst({
        where: { id: currentId, tenantId },
        select: {
          id: true,
          status: true,
          parentMembershipId: true,
          branchId: true,
          roleTemplateCode: true,
          permissions: { select: { permissionCode: true } },
        },
      });
      if (!membership) break; // missing parent ends the chain (treated as no further ceiling)
      chain.push({
        id: membership.id,
        status: membership.status,
        granted: membership.permissions.map((p) => p.permissionCode),
        parentMembershipId: membership.parentMembershipId,
        branchId: membership.branchId,
        roleTemplateCode: membership.roleTemplateCode,
      });
      currentId = membership.parentMembershipId;
    }
    return chain.reverse();
  }

  /**
   * Effective permissions = granted(self) ∩ effective(parent) ∩ … .
   * A disabled (or still-invited) membership anywhere in the chain yields the
   * empty set, so disabling a manager instantly freezes their whole team.
   */
  async effectiveFor(membershipId: string, tenantId: string): Promise<EffectiveResult> {
    const chain = await this.loadChain(membershipId, tenantId);
    if (chain.length === 0) return { chain, effective: new Set() };
    // Fail closed if the top loaded node references a missing parent membership row.
    if (chain[0].parentMembershipId !== null) return { chain, effective: new Set() };
    if (chain.some((n) => n.status !== 'ACTIVE')) return { chain, effective: new Set() };
    const effective = computeEffectivePermissions(chain.map((n) => ({ granted: n.granted })));
    return { chain, effective };
  }

  /**
   * The ceiling a membership's own staff grants are bounded by.
   * - Root membership (no parent): the Platform Owner is above it → every tenant permission.
   * - Otherwise: the live effective permissions of its parent chain.
   */
  async parentCeiling(membershipId: string, tenantId: string): Promise<Set<string> | 'ALL'> {
    const chain = await this.loadChain(membershipId, tenantId);
    const idx = chain.findIndex((n) => n.id === membershipId);
    if (idx <= 0) return 'ALL';
    const ancestors = chain.slice(0, idx);
    if (ancestors.some((n) => n.status !== 'ACTIVE')) return new Set();
    return computeEffectivePermissions(ancestors.map((n) => ({ granted: n.granted })));
  }

  /** True when `ancestorId` sits strictly above `targetId` in the same chain. */
  isAncestor(chain: ChainNode[], ancestorId: string, targetId: string): boolean {
    const a = chain.findIndex((n) => n.id === ancestorId);
    const t = chain.findIndex((n) => n.id === targetId);
    return a >= 0 && t >= 0 && a < t;
  }
}
