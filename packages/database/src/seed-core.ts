import { PERMISSIONS, ROLE_TEMPLATES, resolveTemplatePermissions } from '@isp/rbac';
import type { PrismaClient } from '@prisma/client';

export interface SeedOptions {
  /** Development/test only. Never pass in production. */
  devOwner?: { email: string; name: string; passwordHash: string };
}

export interface SeedResult {
  permissions: number;
  templates: number;
  devOwnerCreated: boolean;
}

/**
 * Idempotent seed. Safe to run on every deploy and every test run.
 * Seeds only global reference data: permission registry, role templates, and
 * (in development/test) one platform owner. No business/demo data is inserted.
 */
export async function seedDatabase(admin: PrismaClient, options: SeedOptions = {}): Promise<SeedResult> {
  for (const permission of PERMISSIONS) {
    await admin.permission.upsert({
      where: { code: permission.code },
      create: {
        code: permission.code,
        family: permission.family,
        label: permission.label,
        tenantScoped: permission.tenantScoped,
      },
      update: {
        family: permission.family,
        label: permission.label,
        tenantScoped: permission.tenantScoped,
      },
    });
  }

  const templateCodes = ROLE_TEMPLATES.map((t) => t.code);
  for (const template of ROLE_TEMPLATES) {
    await admin.roleTemplate.upsert({
      where: { code: template.code },
      create: { code: template.code, name: template.name, description: template.description },
      update: { name: template.name, description: template.description },
    });
    const permissionCodes = resolveTemplatePermissions(template);
    await admin.$transaction([
      admin.roleTemplatePermission.deleteMany({ where: { templateCode: template.code } }),
      admin.roleTemplatePermission.createMany({
        data: permissionCodes.map((permissionCode) => ({ templateCode: template.code, permissionCode })),
        skipDuplicates: true,
      }),
    ]);
  }
  // Retire templates that are no longer in the registry.
  await admin.roleTemplate.deleteMany({ where: { code: { notIn: templateCodes } } });

  let devOwnerCreated = false;
  if (options.devOwner) {
    const existing = await admin.user.findUnique({ where: { email: options.devOwner.email } });
    if (!existing) {
      await admin.user.create({
        data: {
          email: options.devOwner.email,
          name: options.devOwner.name,
          passwordHash: options.devOwner.passwordHash,
          status: 'ACTIVE',
          isPlatformOwner: true,
        },
      });
      devOwnerCreated = true;
    }
  }

  return { permissions: PERMISSIONS.length, templates: ROLE_TEMPLATES.length, devOwnerCreated };
}
