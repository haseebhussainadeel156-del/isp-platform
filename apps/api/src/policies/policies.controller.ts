import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RADIUS_ATTRIBUTE_OPS, RADIUS_DICTIONARY } from '@isp/domain';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  PoliciesService,
  createAllocationRuleSchema,
  createPolicySchema,
  createPolicyVersionSchema,
  evaluateAllocationSchema,
  previewPolicySchema,
  updateAllocationRuleSchema,
  updatePolicySchema,
  updatePolicyVersionSchema,
} from './policies.service';

@ApiTags('RADIUS Policies & Allocations')
@ApiCookieAuth('isp_session')
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @RequirePermission('catalog.policy.read')
  @ApiOperation({ summary: 'List vendor-neutral RADIUS policies' })
  list(@CurrentAuth() auth: AuthContext) {
    return this.policies.list(auth);
  }

  @Get('dictionary')
  @RequirePermission('catalog.policy.read')
  @ApiOperation({ summary: 'Get known RADIUS dictionary attributes and supported operators' })
  dictionary() {
    return {
      data: {
        attributes: RADIUS_DICTIONARY,
        operators: RADIUS_ATTRIBUTE_OPS,
      },
    };
  }

  @Get(':id')
  @RequirePermission('catalog.policy.read')
  @ApiOperation({ summary: 'Get policy with all versions and allocation rules' })
  getOne(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.policies.getOne(auth, id);
  }

  @Post()
  @RequirePermission('network.policy.manage')
  @ApiOperation({ summary: 'Create a RADIUS policy with initial draft v1' })
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.policies.create(auth, parseWith(createPolicySchema, body));
  }

  @Patch(':id')
  @RequirePermission('network.policy.manage')
  @ApiOperation({ summary: 'Update policy metadata and allocation strategy' })
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.policies.update(auth, id, parseWith(updatePolicySchema, body));
  }

  @Post(':id/versions')
  @RequirePermission('network.policy.manage')
  @ApiOperation({ summary: 'Create a new draft policy version' })
  createVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.policies.createVersion(auth, id, parseWith(createPolicyVersionSchema, body ?? {}));
  }

  @Patch(':id/versions/:versionId')
  @RequirePermission('network.policy.manage')
  @ApiOperation({ summary: 'Edit a draft policy version (published versions are immutable)' })
  updateVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Body() body: unknown,
  ) {
    return this.policies.updateVersion(auth, id, versionId, parseWith(updatePolicyVersionSchema, body));
  }

  @Post(':id/versions/:versionId/preview')
  @HttpCode(200)
  @RequirePermission('catalog.policy.read')
  @ApiOperation({ summary: 'Run stub RADIUS compile preview and record preview digest for publish gate' })
  previewVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Body() body: unknown,
  ) {
    return this.policies.previewVersion(auth, id, versionId, parseWith(previewPolicySchema, body ?? {}));
  }

  @Post(':id/versions/:versionId/publish')
  @HttpCode(200)
  @RequirePermission('catalog.policy.publish')
  @ApiOperation({ summary: 'Publish a policy version (requires up-to-date compile preview)' })
  publishVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
  ) {
    return this.policies.publishVersion(auth, id, versionId);
  }

  @Post(':id/allocations')
  @RequirePermission('network.policy.manage')
  @ApiOperation({ summary: 'Add a time/day bandwidth allocation rule' })
  addAllocation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.policies.addAllocationRule(auth, id, parseWith(createAllocationRuleSchema, body));
  }

  @Patch(':id/allocations/:ruleId')
  @RequirePermission('network.policy.manage')
  @ApiOperation({ summary: 'Update an allocation rule' })
  updateAllocation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() body: unknown,
  ) {
    return this.policies.updateAllocationRule(auth, id, ruleId, parseWith(updateAllocationRuleSchema, body));
  }

  @Delete(':id/allocations/:ruleId')
  @RequirePermission('network.policy.manage')
  @ApiOperation({ summary: 'Delete an allocation rule' })
  deleteAllocation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
  ) {
    return this.policies.deleteAllocationRule(auth, id, ruleId);
  }

  @Post(':id/allocations/evaluate')
  @HttpCode(200)
  @RequirePermission('catalog.policy.read')
  @ApiOperation({ summary: 'Evaluate the effective bandwidth rate at a given instant and timezone' })
  evaluateAllocations(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.policies.evaluateAllocations(auth, id, parseWith(evaluateAllocationSchema, body));
  }
}
