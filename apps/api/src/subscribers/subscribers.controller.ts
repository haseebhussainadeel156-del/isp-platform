import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  SubscribersService,
  accountTransitionSchema,
  activateServiceSchema,
  addDocumentSchema,
  addNoteSchema,
  createCustomFieldDefSchema,
  createSubscriberSchema,
  duplicateCheckSchema,
  initialServiceSchema,
  renewServiceSchema,
  serviceTransitionSchema,
  updateServiceSchema,
  updateSubscriberSchema,
} from './subscribers.service';

@ApiTags('Subscribers & Lifecycle')
@ApiCookieAuth('isp_session')
@Controller('subscribers')
export class SubscribersController {
  constructor(private readonly subscribers: SubscribersService) {}

  @Get('custom-fields')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'List tenant-defined custom field definitions' })
  listCustomFields(@CurrentAuth() auth: AuthContext) {
    return this.subscribers.listCustomFields(auth);
  }

  @Post('custom-fields')
  @RequirePermission('subscriber.subscriber.update')
  @ApiOperation({ summary: 'Create a typed custom field definition' })
  createCustomField(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.subscribers.createCustomField(auth, parseWith(createCustomFieldDefSchema, body));
  }

  @Post('duplicate-check')
  @HttpCode(200)
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Check for duplicate subscribers using normalized phone, email, ID, and username' })
  duplicateCheck(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.subscribers.checkDuplicates(auth, parseWith(duplicateCheckSchema, body));
  }

  @Get()
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'List subscribers (scoped by branch if staff is branch-scoped)' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.subscribers.list(auth, query);
  }

  @Post()
  @RequirePermission('subscriber.subscriber.create')
  @ApiOperation({ summary: 'Create subscriber + optional initial service transactionally (emits outbox only)' })
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.subscribers.create(auth, parseWith(createSubscriberSchema, body));
  }

  @Get(':id')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Get Subscriber 360° profile with services, documents, notes, and audit timeline' })
  getProfile(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscribers.getProfile(auth, id);
  }

  @Patch(':id')
  @RequirePermission('subscriber.subscriber.update')
  @ApiOperation({ summary: 'Update subscriber profile details, tags, and custom fields' })
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.subscribers.update(auth, id, parseWith(updateSubscriberSchema, body));
  }

  @Delete(':id')
  @RequirePermission('subscriber.subscriber.update')
  @ApiOperation({ summary: 'Permanently delete a customer with no active services, invoices, payments, or ledger history' })
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscribers.remove(auth, id);
  }

  @Post(':id/transition')
  @HttpCode(200)
  @RequirePermission('subscriber.subscriber.update')
  @ApiOperation({ summary: 'Run an explicit account state machine command' })
  transitionAccount(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.subscribers.transitionAccount(auth, id, parseWith(accountTransitionSchema, body));
  }

  @Post(':id/notes')
  @RequirePermission('subscriber.subscriber.update')
  @ApiOperation({ summary: 'Add a note to a subscriber profile' })
  addNote(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.subscribers.addNote(auth, id, parseWith(addNoteSchema, body));
  }

  @Post(':id/documents')
  @RequirePermission('subscriber.document.upload')
  @ApiOperation({ summary: 'Attach an uploaded file to a subscriber profile' })
  addDocument(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.subscribers.addDocument(auth, id, parseWith(addDocumentSchema, body));
  }

  @Post(':id/documents/:docId/verify')
  @HttpCode(200)
  @RequirePermission('subscriber.document.verify')
  @ApiOperation({ summary: 'Verify a subscriber document' })
  verifyDocument(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('docId', new ParseUUIDPipe()) docId: string,
  ) {
    return this.subscribers.verifyDocument(auth, id, docId);
  }

  @Post(':id/services')
  @RequirePermission('subscriber.service.activate')
  @ApiOperation({ summary: 'Add a new service to a subscriber, pinned to a package version snapshot' })
  addService(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.subscribers.addService(auth, id, parseWith(initialServiceSchema, body));
  }

  @Patch(':id/services/:serviceId')
  @RequirePermission('subscriber.subscriber.update')
  @ApiOperation({ summary: 'Update a service PPPoE username, connection type, credential ref, price, or auto-renew' })
  updateService(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('serviceId', new ParseUUIDPipe()) serviceId: string,
    @Body() body: unknown,
  ) {
    return this.subscribers.updateService(auth, id, serviceId, parseWith(updateServiceSchema, body));
  }

  @Post(':id/services/:serviceId/activate')
  @HttpCode(200)
  @RequirePermission('subscriber.service.activate')
  @ApiOperation({ summary: 'Preview or execute money-safe service activation (queues provisioning via outbox)' })
  activateService(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('serviceId', new ParseUUIDPipe()) serviceId: string,
    @Body() body: unknown,
  ) {
    return this.subscribers.activateService(auth, id, serviceId, parseWith(activateServiceSchema, body ?? {}));
  }

  @Post(':id/services/:serviceId/renew')
  @HttpCode(200)
  @RequirePermission('subscriber.service.renew')
  @ApiOperation({ summary: 'Idempotent service renewal (double-click / replay creates exactly one record)' })
  renewService(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('serviceId', new ParseUUIDPipe()) serviceId: string,
    @Body() body: unknown,
  ) {
    return this.subscribers.renewService(auth, id, serviceId, parseWith(renewServiceSchema, body ?? {}));
  }

  @Post(':id/services/:serviceId/transition')
  @HttpCode(200)
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Run an explicit service state transition command (Appendix A, permission checked per command)' })
  transitionService(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('serviceId', new ParseUUIDPipe()) serviceId: string,
    @Body() body: unknown,
  ) {
    return this.subscribers.transitionService(auth, id, serviceId, parseWith(serviceTransitionSchema, body));
  }
}
