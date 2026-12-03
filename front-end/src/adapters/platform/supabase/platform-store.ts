import "server-only";
import { randomUUID } from "node:crypto";
import {
  HostConfigSchema,
  type HostConfig,
  type HostStatus,
  type UpdateHostInput,
} from "@/core/domain/host-config";
import {
  HostOwnerInviteSchema,
  HostOwnerSchema,
  TenantOwnerInviteSchema,
  TenantOwnerSchema,
  TenantDomainClaimSchema,
  TenantRecordSchema,
  TenantStoreSettingsSchema,
  HostStaffSchema,
  TenantWebhookConfigSchema,
  TenantWebhookDeliverySchema,
  PlatformBillingRecordSchema,
  createDefaultTenantStoreSettings,
  type HostOwner,
  type HostOwnerInvite,
  type TenantOwner,
  type TenantOwnerInvite,
  type TenantDomainClaim,
  type TenantRecord,
  type TenantStoreSettings,
  type TenantWebhookConfig,
  type TenantWebhookDelivery,
  type PlatformBillingRecord,
  type TenantStatus,
  type HostStaff,
  type UpdateTenantInput,
} from "@/core/domain/host-portal";
import {
  canTransitionTenantOrderStatus,
  CustomerAccountSchema,
  CustomerOrderSchema,
  TenantStaffPermissionSchema,
  TenantStaffSchema,
  TenantStaffViewSchema,
  type CustomerAccount,
  type CustomerOrder,
  type TenantStaff,
  type TenantStaffPermission,
} from "@/core/domain/tenant-identities";
import {
  TenantDatabaseProviderConfigSchema,
  TenantRestDataProviderConfigSchema,
  TenantStorageProviderConfigSchema,
  type TenantDatabaseProviderConfig,
  type TenantRestDataProviderConfig,
  type TenantStorageProviderConfig,
} from "@/core/domain/tenant-config";
import {
  DEFAULT_PLATFORM_SETTINGS,
  PlatformSettingsSchema,
  type PlatformSettings,
} from "@/core/domain/platform-settings";
import type {
  AuditEvent,
  BootstrapInput,
  PlatformSetupState,
  PlatformStore,
  SecretRecord,
  SuperAdminRecord,
} from "@/core/ports/platform-store";
import type { AccessScope } from "@/core/tenancy/scope";
import type { Json } from "./database.types";
import {
  ProductReviewSchema,
  type ProductReview,
} from "@/core/domain/product-review";
import { createPlatformSupabaseClient } from "./client";
import { consumeDistributedRateLimit } from "@/lib/server/distributed-rate-limit";

export class SupabasePlatformStore implements PlatformStore {
  private readonly client = createPlatformSupabaseClient();

  async getSetupState(): Promise<PlatformSetupState> {
    const { data, error } = await this.client
      .from("platform_state")
      .select(
        "initialized, platform_domain, reserved_subdomains, platform_settings",
      )
      .eq("id", 1)
      .single();
    if (error) {
      throw new Error(`Could not load platform setup state: ${error.message}`);
    }

    return {
      initialized: data.initialized,
      ...(data.platform_domain ? { platformDomain: data.platform_domain } : {}),
      reservedSubdomains: data.reserved_subdomains,
      settings: PlatformSettingsSchema.parse(
        data.platform_settings ?? DEFAULT_PLATFORM_SETTINGS,
      ),
    };
  }

  async updatePlatformSettings(
    settings: PlatformSettings,
    auditEvent: AuditEvent,
  ): Promise<PlatformSettings> {
    const validated = PlatformSettingsSchema.parse(settings);
    const { error } = await this.client
      .from("platform_state")
      .update({ platform_settings: validated })
      .eq("id", 1);
    if (error) {
      throw new Error(`Could not update platform settings: ${error.message}`);
    }
    await this.appendAuditEvent(auditEvent);
    return validated;
  }

  async getBootstrapAdmin(
    setupTokenHash: string,
    email: string,
  ): Promise<SuperAdminRecord | null> {
    const [stateResult, adminResult] = await Promise.all([
      this.client
        .from("platform_state")
        .select("initialized, setup_token_hash")
        .eq("id", 1)
        .single(),
      this.client
        .from("platform_super_admins")
        .select("*")
        .eq("email", email.toLowerCase())
        .maybeSingle(),
    ]);
    if (stateResult.error || adminResult.error) {
      throw new Error(
        `Could not load bootstrap account: ${stateResult.error?.message ?? adminResult.error?.message}`,
      );
    }
    if (
      stateResult.data.initialized ||
      stateResult.data.setup_token_hash !== setupTokenHash ||
      !adminResult.data
    ) {
      return null;
    }

    return fromAdminRow(adminResult.data);
  }

  async createInitialSuperAdmin(input: BootstrapInput): Promise<void> {
    const { data, error } = await this.client.rpc(
      "claim_platform_bootstrap_with_settings",
      {
        p_setup_token_hash: input.setupTokenHash,
        p_platform_domain: input.platformDomain,
        p_reserved_subdomains: input.reservedSubdomains,
        p_platform_settings: input.settings,
        p_admin_id: input.superAdmin.id,
        p_admin_email: input.superAdmin.email.toLowerCase(),
        p_password_hash: input.superAdmin.passwordHash,
        p_totp_secret_ciphertext: input.superAdmin.totpSecretCiphertext,
        p_created_at: input.superAdmin.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not create initial Super Admin: ${error.message}`);
    }
    if (!data) {
      throw new Error("Platform setup has already been claimed");
    }
  }

  async getSuperAdminByEmail(email: string): Promise<SuperAdminRecord | null> {
    const { data, error } = await this.client
      .from("platform_super_admins")
      .select("*")
      .eq("email", email.toLowerCase())
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load Super Admin account: ${error.message}`);
    }

    return data ? fromAdminRow(data) : null;
  }

  async getSuperAdminById(id: string): Promise<SuperAdminRecord | null> {
    const { data, error } = await this.client
      .from("platform_super_admins")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load Super Admin account: ${error.message}`);
    }

    return data ? fromAdminRow(data) : null;
  }

  async listSuperAdmins(): Promise<SuperAdminRecord[]> {
    const { data, error } = await this.client
      .from("platform_super_admins")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) {
      throw new Error(`Could not list Super Admin accounts: ${error.message}`);
    }
    return (data ?? []).map((admin) => fromAdminRow(admin));
  }

  async createSuperAdminAccount(input: {
    superAdmin: SuperAdminRecord;
    auditEvent: AuditEvent;
  }): Promise<SuperAdminRecord> {
    const { data, error } = await this.client.rpc(
      "create_platform_super_admin",
      {
        p_admin_id: input.superAdmin.id,
        p_admin_email: input.superAdmin.email.toLowerCase(),
        p_password_hash: input.superAdmin.passwordHash,
        p_totp_secret_ciphertext: input.superAdmin.totpSecretCiphertext,
        p_recovery_code_hashes: input.superAdmin.recoveryCodeHashes,
        p_created_at: input.superAdmin.createdAt,
        p_audit_id: input.auditEvent.id,
        p_audit_actor_id: input.auditEvent.actorId,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_type: input.auditEvent.resourceType,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not create Super Admin account: ${error.message}`);
    }
    if (!data) {
      throw new Error("A Super Admin account with this email already exists");
    }
    const admin = await this.getSuperAdminById(input.superAdmin.id);
    if (!admin) {
      throw new Error("Created Super Admin account could not be loaded");
    }
    return admin;
  }

  async resetSuperAdminAccount(input: {
    id: string;
    passwordHash: string;
    totpSecretCiphertext: string;
    recoveryCodeHashes: string[];
    auditEvent: AuditEvent;
  }): Promise<SuperAdminRecord | null> {
    const { data, error } = await this.client.rpc(
      "reset_platform_super_admin_account",
      {
        p_admin_id: input.id,
        p_password_hash: input.passwordHash,
        p_totp_secret_ciphertext: input.totpSecretCiphertext,
        p_recovery_code_hashes: input.recoveryCodeHashes,
        p_audit_id: input.auditEvent.id,
        p_audit_actor_id: input.auditEvent.actorId,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_type: input.auditEvent.resourceType,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not reset Super Admin account: ${error.message}`);
    }
    return data ? this.getSuperAdminById(input.id) : null;
  }

  async deleteSuperAdminAccount(
    id: string,
    auditEvent: AuditEvent,
  ): Promise<"deleted" | "not_found" | "last_account"> {
    const { data, error } = await this.client.rpc(
      "delete_platform_super_admin",
      {
        p_admin_id: id,
        p_audit_id: auditEvent.id,
        p_audit_actor_id: auditEvent.actorId,
        p_audit_action: auditEvent.action,
        p_audit_resource_type: auditEvent.resourceType,
        p_audit_resource_id: auditEvent.resourceId ?? null,
        p_audit_created_at: auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not delete Super Admin account: ${error.message}`);
    }
    if (data === "deleted" || data === "not_found" || data === "last_account") {
      return data;
    }
    return "not_found";
  }

  async consumeRecoveryCode(
    adminId: string,
    codeHash: string,
  ): Promise<boolean> {
    const { data, error } = await this.client.rpc(
      "consume_platform_recovery_code",
      { p_admin_id: adminId, p_code_hash: codeHash },
    );
    if (error) {
      throw new Error(`Could not consume recovery code: ${error.message}`);
    }
    return data;
  }

  async completeBootstrap(input: {
    setupTokenHash: string;
    email: string;
    recoveryCodeHashes: string[];
    auditEvent: AuditEvent;
  }): Promise<void> {
    const admin = await this.getBootstrapAdmin(
      input.setupTokenHash,
      input.email,
    );
    if (!admin) {
      throw new Error(
        "Platform setup token is invalid or has already been used",
      );
    }

    const { data, error } = await this.client.rpc(
      "finalize_platform_bootstrap",
      {
        p_setup_token_hash: input.setupTokenHash,
        p_admin_id: admin?.id ?? "",
        p_recovery_code_hashes: input.recoveryCodeHashes,
        p_audit_id: input.auditEvent.id,
        p_audit_actor_id: input.auditEvent.actorId,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_type: input.auditEvent.resourceType,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not complete platform setup: ${error.message}`);
    }
    if (!data) {
      throw new Error(
        "Platform setup token is invalid or has already been used",
      );
    }
  }

  async appendAuditEvent(event: AuditEvent): Promise<void> {
    const { error } = await this.client.from("platform_audit_log").insert({
      id: event.id,
      actor_id: event.actorId,
      scope: event.scope,
      action: event.action,
      resource_type: event.resourceType,
      resource_id: event.resourceId ?? null,
      created_at: event.createdAt,
    });
    if (error) {
      throw new Error(`Could not append audit event: ${error.message}`);
    }
  }

  async listAuditEvents(
    input: {
      scope?: AccessScope;
      limit?: number;
    } = {},
  ): Promise<AuditEvent[]> {
    const limit =
      input.limit === undefined
        ? 100
        : Math.max(1, Math.min(1000, input.limit));
    let query = this.client
      .from("platform_audit_log")
      .select(
        "id, actor_id, scope, action, resource_type, resource_id, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(limit);
    if (input.scope) {
      query = query
        .eq("scope->>kind", input.scope.kind)
        .eq("scope->>id", input.scope.id);
      if (input.scope.kind === "tenant") {
        query = query.eq("scope->>hostId", input.scope.hostId);
      }
    }
    const { data, error } = await query;
    if (error) {
      throw new Error(`Could not list audit events: ${error.message}`);
    }
    return (data ?? []).map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      scope: row.scope as AccessScope,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id ?? undefined,
      createdAt: row.created_at,
    }));
  }

  async listPlatformBillingRecords(): Promise<PlatformBillingRecord[]> {
    const { data, error } = await this.client
      .from("platform_billing_records")
      .select("*")
      .order("host_id");
    if (error) {
      throw new Error(`Could not list billing records: ${error.message}`);
    }
    return (data ?? []).map((row) =>
      PlatformBillingRecordSchema.parse({
        hostId: row.host_id,
        provider: "stripe",
        customerId: row.customer_id ?? undefined,
        subscriptionId: row.subscription_id ?? undefined,
        status: row.status,
        cancelAtPeriodEnd: row.cancel_at_period_end,
        currentPeriodEnd: row.current_period_end ?? undefined,
        lastInvoiceId: row.last_invoice_id ?? undefined,
        lastInvoiceStatus: row.last_invoice_status ?? undefined,
        updatedAt: row.updated_at,
      }),
    );
  }

  async getPlatformBillingRecord(
    hostId: string,
  ): Promise<PlatformBillingRecord | null> {
    const { data, error } = await this.client
      .from("platform_billing_records")
      .select("*")
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load billing record: ${error.message}`);
    }
    return data
      ? PlatformBillingRecordSchema.parse({
          hostId: data.host_id,
          provider: "stripe",
          customerId: data.customer_id ?? undefined,
          subscriptionId: data.subscription_id ?? undefined,
          status: data.status,
          cancelAtPeriodEnd: data.cancel_at_period_end,
          currentPeriodEnd: data.current_period_end ?? undefined,
          lastInvoiceId: data.last_invoice_id ?? undefined,
          lastInvoiceStatus: data.last_invoice_status ?? undefined,
          updatedAt: data.updated_at,
        })
      : null;
  }

  async upsertPlatformBillingRecord(
    record: PlatformBillingRecord,
  ): Promise<PlatformBillingRecord> {
    const parsed = PlatformBillingRecordSchema.parse(record);
    const { data, error } = await this.client
      .from("platform_billing_records")
      .upsert(
        {
          host_id: parsed.hostId,
          customer_id: parsed.customerId ?? null,
          subscription_id: parsed.subscriptionId ?? null,
          status: parsed.status,
          cancel_at_period_end: parsed.cancelAtPeriodEnd,
          current_period_end: parsed.currentPeriodEnd ?? null,
          last_invoice_id: parsed.lastInvoiceId ?? null,
          last_invoice_status: parsed.lastInvoiceStatus ?? null,
          updated_at: parsed.updatedAt,
        },
        { onConflict: "host_id" },
      )
      .select("*")
      .single();
    if (error) {
      throw new Error(`Could not save billing record: ${error.message}`);
    }
    return PlatformBillingRecordSchema.parse({
      hostId: data.host_id,
      provider: "stripe",
      customerId: data.customer_id ?? undefined,
      subscriptionId: data.subscription_id ?? undefined,
      status: data.status,
      cancelAtPeriodEnd: data.cancel_at_period_end,
      currentPeriodEnd: data.current_period_end ?? undefined,
      lastInvoiceId: data.last_invoice_id ?? undefined,
      lastInvoiceStatus: data.last_invoice_status ?? undefined,
      updatedAt: data.updated_at,
    });
  }

  async listHosts(): Promise<HostConfig[]> {
    const [hostsResult, domainsResult] = await Promise.all([
      this.client.from("platform_hosts").select("*").order("name"),
      this.client.from("platform_host_domains").select("host_id, domain"),
    ]);
    if (hostsResult.error || domainsResult.error) {
      throw new Error(
        `Could not load hosts: ${hostsResult.error?.message ?? domainsResult.error?.message}`,
      );
    }

    const domainsByHost = new Map<string, string[]>();
    for (const row of domainsResult.data) {
      const domains = domainsByHost.get(row.host_id) ?? [];
      domains.push(row.domain);
      domainsByHost.set(row.host_id, domains);
    }

    return hostsResult.data.map((row) =>
      HostConfigSchema.parse({
        id: row.id,
        slug: row.slug,
        name: row.name,
        status: row.status,
        plan: row.plan,
        limits: row.limits,
        branding: row.branding,
        domains: domainsByHost.get(row.id) ?? [],
        ...(row.support_contact ? { supportContact: row.support_contact } : {}),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    );
  }

  async getHostByDomain(domain: string): Promise<HostConfig | null> {
    const { data: domainRow, error: domainError } = await this.client
      .from("platform_host_domains")
      .select("host_id")
      .eq("domain", domain)
      .maybeSingle();
    if (domainError) {
      throw new Error(`Could not load host domain: ${domainError.message}`);
    }
    if (!domainRow) {
      return null;
    }

    return this.getHostById(domainRow.host_id);
  }

  async getHostById(id: string): Promise<HostConfig | null> {
    const [hostResult, domainsResult] = await Promise.all([
      this.client.from("platform_hosts").select("*").eq("id", id).maybeSingle(),
      this.client
        .from("platform_host_domains")
        .select("domain")
        .eq("host_id", id),
    ]);
    if (hostResult.error || domainsResult.error) {
      throw new Error(
        `Could not load host configuration: ${hostResult.error?.message ?? domainsResult.error?.message}`,
      );
    }
    if (!hostResult.data) {
      return null;
    }

    const row = hostResult.data;
    return HostConfigSchema.parse({
      id: row.id,
      slug: row.slug,
      name: row.name,
      status: row.status,
      plan: row.plan,
      limits: row.limits,
      branding: row.branding,
      domains: domainsResult.data.map((domainEntry) => domainEntry.domain),
      ...(row.support_contact ? { supportContact: row.support_contact } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  async createHost(host: HostConfig, auditEvent: AuditEvent): Promise<void> {
    const validatedHost = HostConfigSchema.parse(host);
    const { data, error } = await this.client.rpc("create_platform_host", {
      p_host_id: validatedHost.id,
      p_slug: validatedHost.slug,
      p_name: validatedHost.name,
      p_status: validatedHost.status,
      p_plan: validatedHost.plan,
      p_limits: validatedHost.limits,
      p_branding: validatedHost.branding,
      p_domains: validatedHost.domains,
      p_support_contact: validatedHost.supportContact ?? null,
      p_created_at: validatedHost.createdAt,
      p_actor_id: auditEvent.actorId,
      p_audit_id: auditEvent.id,
      p_audit_action: auditEvent.action,
      p_audit_resource_type: auditEvent.resourceType,
      p_audit_resource_id: auditEvent.resourceId ?? null,
      p_audit_created_at: auditEvent.createdAt,
    });
    if (error) {
      throw new Error(`Could not create host: ${error.message}`);
    }
    if (!data) {
      throw new Error("A host with this slug or domain already exists");
    }
  }

  async updateHostStatus(
    id: string,
    status: HostStatus,
    updatedAt: string,
    auditEvent: AuditEvent,
  ): Promise<HostConfig | null> {
    const { data, error } = await this.client.rpc(
      "update_platform_host_status",
      {
        p_host_id: id,
        p_status: status,
        p_updated_at: updatedAt,
        p_actor_id: auditEvent.actorId,
        p_audit_id: auditEvent.id,
        p_audit_action: auditEvent.action,
        p_audit_resource_type: auditEvent.resourceType,
        p_audit_resource_id: auditEvent.resourceId ?? null,
        p_audit_created_at: auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not update host status: ${error.message}`);
    }
    if (!data) {
      return null;
    }

    return (await this.listHosts()).find((host) => host.id === id) ?? null;
  }

  async updateHost(
    id: string,
    input: UpdateHostInput,
    updatedAt: string,
    auditEvent: AuditEvent,
  ): Promise<HostConfig | null> {
    const { data, error } = await this.client.rpc("update_platform_host", {
      p_host_id: id,
      p_slug: input.slug,
      p_name: input.name,
      p_plan: input.plan,
      p_max_tenants: input.maxTenants,
      p_max_custom_domains: input.maxCustomDomains,
      p_domains: input.domains,
      p_support_contact: input.supportContact ?? null,
      p_updated_at: updatedAt,
      p_actor_id: auditEvent.actorId,
      p_audit_id: auditEvent.id,
      p_audit_action: auditEvent.action,
      p_audit_resource_type: auditEvent.resourceType,
      p_audit_resource_id: auditEvent.resourceId ?? null,
      p_audit_created_at: auditEvent.createdAt,
    });
    if (error) {
      if (/tenant limit cannot be below current usage/i.test(error.message)) {
        throw new Error("Host tenant limit cannot be below current usage");
      }
      if (
        /custom-domain limit cannot be below current usage/i.test(error.message)
      ) {
        throw new Error(
          "Host custom-domain limit cannot be below current usage",
        );
      }
      if (/already exists|unique/i.test(error.message)) {
        throw new Error("A host with this slug or domain already exists");
      }
      throw new Error(`Could not update host: ${error.message}`);
    }
    if (!data) {
      return null;
    }

    return (await this.listHosts()).find((host) => host.id === id) ?? null;
  }

  async deleteHost(
    id: string,
    auditEvent: AuditEvent,
  ): Promise<"deleted" | "not_found" | "host_has_tenants"> {
    const tenantCount = await this.client
      .from("platform_tenants")
      .select("id", { count: "exact", head: true })
      .eq("host_id", id);
    if (tenantCount.error) {
      throw new Error(
        `Could not check host tenants: ${tenantCount.error.message}`,
      );
    }
    if ((tenantCount.count ?? 0) > 0) {
      return "host_has_tenants";
    }

    const { data, error } = await this.client.rpc("delete_platform_host", {
      p_host_id: id,
      p_actor_id: auditEvent.actorId,
      p_audit_id: auditEvent.id,
      p_audit_action: auditEvent.action,
      p_audit_resource_type: auditEvent.resourceType,
      p_audit_resource_id: auditEvent.resourceId ?? null,
      p_audit_created_at: auditEvent.createdAt,
    });
    if (error) {
      throw new Error(`Could not delete host: ${error.message}`);
    }
    return data ? "deleted" : "not_found";
  }

  async createHostOwnerInvite(
    invite: HostOwnerInvite,
    auditEvent: AuditEvent,
  ): Promise<void> {
    const validatedInvite = HostOwnerInviteSchema.parse(invite);
    const { data, error } = await this.client.rpc(
      "create_platform_host_owner_invite",
      {
        p_invite_id: validatedInvite.id,
        p_host_id: validatedInvite.hostId,
        p_email: validatedInvite.email,
        p_token_hash: validatedInvite.tokenHash,
        p_expires_at: validatedInvite.expiresAt,
        p_created_at: validatedInvite.createdAt,
        p_actor_id: auditEvent.actorId,
        p_audit_id: auditEvent.id,
        p_audit_action: auditEvent.action,
        p_audit_resource_id: auditEvent.resourceId ?? null,
        p_audit_created_at: auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not create host owner invitation: ${error.message}`,
      );
    }
    if (!data) {
      const owner = await this.getHostOwnerByEmail(validatedInvite.email);
      if (owner) {
        throw new Error("This email already owns a host account");
      }
      throw new Error("Only active hosts can receive owner invitations");
    }
  }

  async getHostOwnerInvite(
    tokenHash: string,
    now: string,
  ): Promise<HostOwnerInvite | null> {
    const { data, error } = await this.client
      .from("platform_host_owner_invites")
      .select("*")
      .eq("token_hash", tokenHash)
      .gt("expires_at", now)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load host owner invitation: ${error.message}`);
    }
    if (!data) {
      return null;
    }
    const host = (await this.listHosts()).find(
      (candidate) => candidate.id === data.host_id,
    );
    if (!host || host.status !== "active") {
      return null;
    }
    return HostOwnerInviteSchema.parse({
      id: data.id,
      hostId: data.host_id,
      email: data.email,
      tokenHash: data.token_hash,
      expiresAt: data.expires_at,
      createdAt: data.created_at,
    });
  }

  async acceptHostOwnerInvite(input: {
    tokenHash: string;
    passwordHash: string;
    now: string;
    auditEvent: AuditEvent;
  }): Promise<HostOwner | null> {
    const { data, error } = await this.client.rpc(
      "accept_platform_host_owner_invite",
      {
        p_token_hash: input.tokenHash,
        p_owner_id: randomUUID(),
        p_password_hash: input.passwordHash,
        p_now: input.now,
        p_audit_id: input.auditEvent.id,
        p_audit_actor_id: input.auditEvent.actorId,
        p_audit_action: input.auditEvent.action,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not accept host owner invitation: ${error.message}`,
      );
    }
    if (data === null) {
      return null;
    }
    return HostOwnerSchema.parse(data);
  }

  async getHostOwnerByEmail(email: string): Promise<HostOwner | null> {
    const { data, error } = await this.client
      .from("platform_host_owners")
      .select("*")
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load host owner: ${error.message}`);
    }
    return data
      ? HostOwnerSchema.parse({
          id: data.id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          createdAt: data.created_at,
        })
      : null;
  }

  async getHostOwnerById(id: string): Promise<HostOwner | null> {
    const { data, error } = await this.client
      .from("platform_host_owners")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load host owner: ${error.message}`);
    }
    return data
      ? HostOwnerSchema.parse({
          id: data.id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          createdAt: data.created_at,
        })
      : null;
  }

  async listHostStaff(hostId: string): Promise<HostStaff[]> {
    const { data, error } = await this.client
      .from("platform_host_staff")
      .select("*")
      .eq("host_id", hostId)
      .order("created_at", { ascending: true });
    if (error) {
      throw new Error(`Could not list Host Staff accounts: ${error.message}`);
    }
    return (data ?? []).map((staff) =>
      HostStaffSchema.parse({
        id: staff.id,
        hostId: staff.host_id,
        email: staff.email,
        passwordHash: staff.password_hash,
        permissions: staff.permissions,
        active: staff.active,
        createdAt: staff.created_at,
      }),
    );
  }

  async createHostStaff(input: {
    id: string;
    hostId: string;
    email: string;
    passwordHash: string;
    permissions: HostStaff["permissions"];
    active: boolean;
    createdAt: string;
  }): Promise<HostStaff> {
    const staff = HostStaffSchema.parse({
      ...input,
    });
    const { data, error } = await this.client
      .from("platform_host_staff")
      .insert({
        id: staff.id,
        host_id: staff.hostId,
        email: staff.email.toLowerCase(),
        password_hash: staff.passwordHash,
        permissions: staff.permissions,
        active: staff.active,
        created_at: staff.createdAt,
      })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new Error("A Host Staff account already exists for this host");
      }
      throw new Error(`Could not create Host Staff account: ${error.message}`);
    }
    return HostStaffSchema.parse({
      id: data.id,
      hostId: data.host_id,
      email: data.email,
      passwordHash: data.password_hash,
      permissions: data.permissions,
      active: data.active,
      createdAt: data.created_at,
    });
  }

  async getHostStaffForHost(
    staffId: string,
    hostId: string,
  ): Promise<HostStaff | null> {
    const { data, error } = await this.client
      .from("platform_host_staff")
      .select("*")
      .eq("id", staffId)
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load Host Staff account: ${error.message}`);
    }
    return data
      ? HostStaffSchema.parse({
          id: data.id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          permissions: data.permissions,
          active: data.active,
          createdAt: data.created_at,
        })
      : null;
  }

  async getHostStaffByEmail(
    hostId: string,
    email: string,
  ): Promise<HostStaff | null> {
    const { data, error } = await this.client
      .from("platform_host_staff")
      .select("*")
      .eq("host_id", hostId)
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load Host Staff account: ${error.message}`);
    }
    return data
      ? HostStaffSchema.parse({
          id: data.id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          permissions: data.permissions,
          active: data.active,
          createdAt: data.created_at,
        })
      : null;
  }

  async updateHostStaff(input: {
    staffId: string;
    hostId: string;
    active?: boolean;
    passwordHash?: string;
    permissions?: HostStaff["permissions"];
  }): Promise<HostStaff | null> {
    const updates: {
      active?: boolean;
      password_hash?: string;
      permissions?: string[];
    } = {};
    if (input.active !== undefined) updates.active = input.active;
    if (input.passwordHash !== undefined) {
      updates.password_hash = input.passwordHash;
    }
    if (input.permissions !== undefined) {
      updates.permissions = input.permissions;
    }
    const { data, error } = await this.client
      .from("platform_host_staff")
      .update(updates)
      .eq("id", input.staffId)
      .eq("host_id", input.hostId)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(`Could not update Host Staff account: ${error.message}`);
    }
    return data
      ? HostStaffSchema.parse({
          id: data.id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          permissions: data.permissions,
          active: data.active,
          createdAt: data.created_at,
        })
      : null;
  }

  async deleteHostStaff(staffId: string, hostId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from("platform_host_staff")
      .delete()
      .eq("id", staffId)
      .eq("host_id", hostId)
      .select("id")
      .maybeSingle();
    if (error) {
      throw new Error(`Could not delete Host Staff account: ${error.message}`);
    }
    return Boolean(data);
  }

  async createTenantOwnerInvite(
    invite: TenantOwnerInvite,
    auditEvent: AuditEvent,
  ): Promise<void> {
    const validatedInvite = TenantOwnerInviteSchema.parse(invite);
    const { data, error } = await this.client.rpc(
      "create_platform_tenant_owner_invite",
      {
        p_invite_id: validatedInvite.id,
        p_tenant_id: validatedInvite.tenantId,
        p_host_id: validatedInvite.hostId,
        p_email: validatedInvite.email,
        p_token_hash: validatedInvite.tokenHash,
        p_expires_at: validatedInvite.expiresAt,
        p_created_at: validatedInvite.createdAt,
        p_actor_id: auditEvent.actorId,
        p_audit_id: auditEvent.id,
        p_audit_action: auditEvent.action,
        p_audit_resource_id: auditEvent.resourceId ?? null,
        p_audit_created_at: auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not create tenant owner invitation: ${error.message}`,
      );
    }
    if (!data) {
      const [owner, tenantOwner] = await Promise.all([
        this.getTenantOwnerByEmail(validatedInvite.email),
        this.getTenantOwnerByTenant(validatedInvite.tenantId),
      ]);
      if (owner || tenantOwner) {
        throw new Error("This email or tenant already has a tenant owner");
      }
      throw new Error(
        "Only active tenants on active hosts can receive owner invitations",
      );
    }
  }

  async getTenantOwnerInvite(
    tokenHash: string,
    now: string,
  ): Promise<TenantOwnerInvite | null> {
    const { data, error } = await this.client
      .from("platform_tenant_owner_invites")
      .select("*")
      .eq("token_hash", tokenHash)
      .gt("expires_at", now)
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not load tenant owner invitation: ${error.message}`,
      );
    }
    if (!data) {
      return null;
    }

    const [host, tenants] = await Promise.all([
      this.listHosts(),
      this.listTenantsForHost(data.host_id),
    ]);
    const matchingHost = host.find(
      (candidate) => candidate.id === data.host_id,
    );
    const tenant = tenants.find((candidate) => candidate.id === data.tenant_id);
    if (matchingHost?.status !== "active" || tenant?.status !== "active") {
      return null;
    }
    return TenantOwnerInviteSchema.parse({
      id: data.id,
      tenantId: data.tenant_id,
      hostId: data.host_id,
      email: data.email,
      tokenHash: data.token_hash,
      expiresAt: data.expires_at,
      createdAt: data.created_at,
    });
  }

  async acceptTenantOwnerInvite(input: {
    tokenHash: string;
    passwordHash: string;
    now: string;
    auditEvent: AuditEvent;
  }): Promise<TenantOwner | null> {
    const { data, error } = await this.client.rpc(
      "accept_platform_tenant_owner_invite",
      {
        p_token_hash: input.tokenHash,
        p_owner_id: randomUUID(),
        p_password_hash: input.passwordHash,
        p_now: input.now,
        p_audit_id: input.auditEvent.id,
        p_audit_actor_id: input.auditEvent.actorId,
        p_audit_action: input.auditEvent.action,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not accept tenant owner invitation: ${error.message}`,
      );
    }
    return data === null ? null : TenantOwnerSchema.parse(data);
  }

  async getTenantOwnerByEmail(email: string): Promise<TenantOwner | null> {
    const { data, error } = await this.client
      .from("platform_tenant_owners")
      .select("*")
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load tenant owner: ${error.message}`);
    }
    return data
      ? TenantOwnerSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          createdAt: data.created_at,
        })
      : null;
  }

  async getTenantOwnerByTenant(tenantId: string): Promise<TenantOwner | null> {
    const { data, error } = await this.client
      .from("platform_tenant_owners")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load tenant owner: ${error.message}`);
    }
    return data
      ? TenantOwnerSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          createdAt: data.created_at,
        })
      : null;
  }

  async getTenantOwnerForTenant(
    ownerId: string,
    tenantId: string,
  ): Promise<TenantOwner | null> {
    const { data, error } = await this.client
      .from("platform_tenant_owners")
      .select("*")
      .eq("id", ownerId)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not verify tenant owner scope: ${error.message}`);
    }
    return data
      ? TenantOwnerSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          createdAt: data.created_at,
        })
      : null;
  }

  async listTenantStaff(
    tenantId: string,
  ): Promise<Omit<TenantStaff, "passwordHash">[]> {
    const { data, error } = await this.client
      .from("platform_tenant_staff")
      .select("id, tenant_id, host_id, email, permissions, active, created_at")
      .eq("tenant_id", tenantId)
      .order("email");
    if (error) {
      throw new Error(`Could not load tenant staff: ${error.message}`);
    }
    return data.map((row) =>
      TenantStaffViewSchema.parse({
        id: row.id,
        tenantId: row.tenant_id,
        hostId: row.host_id,
        email: row.email,
        permissions: TenantStaffPermissionSchema.array().parse(row.permissions),
        active: row.active,
        createdAt: row.created_at,
      }),
    );
  }

  async createTenantStaff(input: {
    id: string;
    tenantId: string;
    hostId: string;
    email: string;
    passwordHash: string;
    permissions: TenantStaffPermission[];
    createdAt: string;
  }): Promise<TenantStaff> {
    const staff = TenantStaffSchema.parse({
      ...input,
      email: input.email.trim().toLowerCase(),
      active: true,
    });
    const { data: owner, error: ownerError } = await this.client
      .from("platform_tenant_owners")
      .select("id")
      .eq("tenant_id", staff.tenantId)
      .eq("email", staff.email)
      .maybeSingle();
    if (ownerError) {
      throw new Error(
        `Could not check tenant owner email before staff creation: ${ownerError.message}`,
      );
    }
    if (owner) {
      throw new Error(
        "An account with this email already exists for the tenant",
      );
    }
    const { data, error } = await this.client
      .from("platform_tenant_staff")
      .insert({
        id: staff.id,
        tenant_id: staff.tenantId,
        host_id: staff.hostId,
        email: staff.email,
        password_hash: staff.passwordHash,
        permissions: staff.permissions,
        active: staff.active,
        created_at: staff.createdAt,
      })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new Error(
          "An account with this email already exists for the tenant",
        );
      }
      throw new Error(
        `Could not create tenant staff account: ${error.message}`,
      );
    }
    return TenantStaffSchema.parse({
      id: data.id,
      tenantId: data.tenant_id,
      hostId: data.host_id,
      email: data.email,
      passwordHash: data.password_hash,
      permissions: TenantStaffPermissionSchema.array().parse(data.permissions),
      active: data.active,
      createdAt: data.created_at,
    });
  }

  async updateTenantStaff(input: {
    staffId: string;
    tenantId: string;
    active?: boolean;
    passwordHash?: string;
    permissions?: TenantStaffPermission[];
  }): Promise<TenantStaff | null> {
    const updates: {
      active?: boolean;
      password_hash?: string;
      permissions?: TenantStaffPermission[];
    } = {};
    if (input.active !== undefined) updates.active = input.active;
    if (input.passwordHash !== undefined) {
      updates.password_hash = input.passwordHash;
    }
    if (input.permissions !== undefined) {
      updates.permissions = input.permissions;
    }
    const { data, error } = await this.client
      .from("platform_tenant_staff")
      .update(updates)
      .eq("id", input.staffId)
      .eq("tenant_id", input.tenantId)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not update tenant staff account: ${error.message}`,
      );
    }
    return data
      ? TenantStaffSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          permissions: TenantStaffPermissionSchema.array().parse(
            data.permissions,
          ),
          active: data.active,
          createdAt: data.created_at,
        })
      : null;
  }

  async deleteTenantStaff(staffId: string, tenantId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from("platform_tenant_staff")
      .delete()
      .eq("id", staffId)
      .eq("tenant_id", tenantId)
      .select("id")
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not delete tenant staff account: ${error.message}`,
      );
    }
    return data !== null;
  }

  async getTenantStaffByEmail(
    tenantId: string,
    email: string,
  ): Promise<TenantStaff | null> {
    const { data, error } = await this.client
      .from("platform_tenant_staff")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("email", email.trim().toLowerCase())
      .eq("active", true)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load tenant staff account: ${error.message}`);
    }
    return data
      ? TenantStaffSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          permissions: data.permissions,
          active: data.active,
          createdAt: data.created_at,
        })
      : null;
  }

  async getTenantStaffForTenant(
    staffId: string,
    tenantId: string,
  ): Promise<TenantStaff | null> {
    const { data, error } = await this.client
      .from("platform_tenant_staff")
      .select("*")
      .eq("id", staffId)
      .eq("tenant_id", tenantId)
      .eq("active", true)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not verify tenant staff scope: ${error.message}`);
    }
    return data
      ? TenantStaffSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          hostId: data.host_id,
          email: data.email,
          passwordHash: data.password_hash,
          permissions: data.permissions,
          active: data.active,
          createdAt: data.created_at,
        })
      : null;
  }

  async getCustomerAccountByEmail(
    tenantId: string,
    email: string,
  ): Promise<CustomerAccount | null> {
    const { data, error } = await this.client
      .from("platform_customers")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load customer account: ${error.message}`);
    }
    return data
      ? CustomerAccountSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          email: data.email,
          passwordHash: data.password_hash,
          createdAt: data.created_at,
        })
      : null;
  }

  async getCustomerAccountForTenant(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerAccount | null> {
    const { data, error } = await this.client
      .from("platform_customers")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("id", customerId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not verify customer scope: ${error.message}`);
    }
    return data
      ? CustomerAccountSchema.parse({
          id: data.id,
          tenantId: data.tenant_id,
          email: data.email,
          passwordHash: data.password_hash,
          createdAt: data.created_at,
        })
      : null;
  }

  async createCustomerAccount(input: {
    id: string;
    tenantId: string;
    email: string;
    passwordHash: string;
    createdAt: string;
  }): Promise<CustomerAccount> {
    const account = CustomerAccountSchema.parse({
      ...input,
      email: input.email.trim().toLowerCase(),
    });
    const { data, error } = await this.client
      .from("platform_customers")
      .insert({
        id: account.id,
        tenant_id: account.tenantId,
        email: account.email,
        password_hash: account.passwordHash,
        created_at: account.createdAt,
      })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new Error("A customer account already exists for this email");
      }
      throw new Error(`Could not create customer account: ${error.message}`);
    }
    return CustomerAccountSchema.parse({
      id: data.id,
      tenantId: data.tenant_id,
      email: data.email,
      passwordHash: data.password_hash,
      createdAt: data.created_at,
    });
  }

  async createCustomerPasswordReset(input: {
    id: string;
    tenantId: string;
    customerId: string;
    tokenHash: string;
    expiresAt: string;
    createdAt: string;
  }): Promise<void> {
    await this.client
      .from("platform_customer_password_resets")
      .delete()
      .eq("tenant_id", input.tenantId)
      .eq("customer_id", input.customerId);
    const { error } = await this.client
      .from("platform_customer_password_resets")
      .insert({
        id: input.id,
        tenant_id: input.tenantId,
        customer_id: input.customerId,
        token_hash: input.tokenHash,
        expires_at: input.expiresAt,
        created_at: input.createdAt,
      });
    if (error) {
      throw new Error(
        `Could not create customer password reset: ${error.message}`,
      );
    }
  }

  async consumeCustomerPasswordReset(input: {
    tenantId: string;
    tokenHash: string;
    passwordHash: string;
    now: string;
  }): Promise<CustomerAccount | null> {
    const { data: reset, error: resetError } = await this.client
      .from("platform_customer_password_resets")
      .select("customer_id")
      .eq("tenant_id", input.tenantId)
      .eq("token_hash", input.tokenHash)
      .gt("expires_at", input.now)
      .maybeSingle();
    if (resetError) {
      throw new Error(
        `Could not verify customer password reset: ${resetError.message}`,
      );
    }
    if (!reset) {
      return null;
    }
    const { data: account, error: accountError } = await this.client
      .from("platform_customers")
      .update({ password_hash: input.passwordHash })
      .eq("tenant_id", input.tenantId)
      .eq("id", reset.customer_id)
      .select("*")
      .maybeSingle();
    if (accountError) {
      throw new Error(
        `Could not update customer password: ${accountError.message}`,
      );
    }
    await this.client
      .from("platform_customer_password_resets")
      .delete()
      .eq("tenant_id", input.tenantId)
      .eq("customer_id", reset.customer_id);
    return account
      ? CustomerAccountSchema.parse({
          id: account.id,
          tenantId: account.tenant_id,
          email: account.email,
          passwordHash: account.password_hash,
          createdAt: account.created_at,
        })
      : null;
  }

  async deleteCustomerAccount(
    tenantId: string,
    customerId: string,
  ): Promise<boolean> {
    const { data: account, error: accountError } = await this.client
      .from("platform_customers")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("id", customerId)
      .maybeSingle();
    if (accountError) {
      throw new Error(
        `Could not find customer account: ${accountError.message}`,
      );
    }
    if (!account) {
      return false;
    }

    const { data: orders, error: ordersError } = await this.client
      .from("platform_customer_orders")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("customer_id", customerId);
    if (ordersError) {
      throw new Error(`Could not find customer orders: ${ordersError.message}`);
    }
    const orderIds = (orders ?? []).map((order) => order.id);
    if (orderIds.length > 0) {
      await this.client
        .from("platform_discount_redemptions")
        .delete()
        .eq("tenant_id", tenantId)
        .in("order_id", orderIds);
    }

    const { error: deletePasswordResetsError } = await this.client
      .from("platform_customer_password_resets")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("customer_id", customerId);
    if (deletePasswordResetsError) {
      throw new Error(
        `Could not delete customer password resets: ${deletePasswordResetsError.message}`,
      );
    }

    const { error: deleteOrdersError } = await this.client
      .from("platform_customer_orders")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("customer_id", customerId);
    if (deleteOrdersError) {
      throw new Error(
        `Could not delete customer orders: ${deleteOrdersError.message}`,
      );
    }
    const { error: deleteAccountError } = await this.client
      .from("platform_customers")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("id", customerId);
    if (deleteAccountError) {
      throw new Error(
        `Could not delete customer account: ${deleteAccountError.message}`,
      );
    }
    return true;
  }

  async createProductReview(review: ProductReview): Promise<ProductReview> {
    const validated = ProductReviewSchema.parse(review);
    const { data, error } = await this.client
      .from("platform_product_reviews")
      .insert({
        id: validated.id,
        tenant_id: validated.tenantId,
        product_id: validated.productId,
        customer_id: validated.customerId,
        rating: validated.rating,
        title: validated.title,
        body: validated.body,
        created_at: validated.createdAt,
      })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new Error("A review already exists for this product");
      }
      throw new Error(`Could not create product review: ${error.message}`);
    }
    return ProductReviewSchema.parse({
      id: data.id,
      tenantId: data.tenant_id,
      productId: data.product_id,
      customerId: data.customer_id,
      rating: data.rating,
      title: data.title,
      body: data.body,
      createdAt: data.created_at,
    });
  }

  async listProductReviews(
    tenantId: string,
    productId: string,
  ): Promise<ProductReview[]> {
    const { data, error } = await this.client
      .from("platform_product_reviews")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("product_id", productId)
      .order("created_at", { ascending: false });
    if (error) {
      throw new Error(`Could not list product reviews: ${error.message}`);
    }
    return (data ?? []).map((row) =>
      ProductReviewSchema.parse({
        id: row.id,
        tenantId: row.tenant_id,
        productId: row.product_id,
        customerId: row.customer_id,
        rating: row.rating,
        title: row.title,
        body: row.body,
        createdAt: row.created_at,
      }),
    );
  }

  async createCustomerOrder(
    input: CustomerOrder,
  ): Promise<{ order: CustomerOrder; created: boolean }> {
    const order = CustomerOrderSchema.parse(input);
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .insert({
        id: order.id,
        tenant_id: order.tenantId,
        customer_id: order.customerId,
        status: order.status,
        created_at: order.createdAt,
        items: order.items,
        subtotal: order.subtotal ?? order.total - (order.shippingAmount ?? 0),
        shipping_amount: order.shippingAmount ?? 0,
        discount_code: order.discountCode ?? null,
        discount_amount: order.discountAmount ?? 0,
        tax_rate_basis_points: order.taxRateBasisPoints ?? 0,
        tax_amount: order.taxAmount ?? 0,
        total: order.total,
        currency: order.currency,
        item_count: order.itemCount,
        payment_method: order.paymentMethod,
        payment_status: order.paymentStatus,
        payment_attempt: order.paymentAttempt,
        payment_session_id: order.paymentSessionId ?? null,
        payment_intent_id: order.paymentIntentId ?? null,
        delivery_address: order.deliveryAddress ?? null,
        backend_sync_status: order.backendSyncStatus,
        backend_sync_error: order.backendSyncError ?? null,
      })
      .select("*")
      .single();
    if (error?.code === "23505") {
      const { data: existing, error: lookupError } = await this.client
        .from("platform_customer_orders")
        .select("*")
        .eq("tenant_id", order.tenantId)
        .eq("id", order.id)
        .eq("customer_id", order.customerId)
        .maybeSingle();
      if (lookupError) {
        throw new Error(
          `Could not check an existing customer order: ${lookupError.message}`,
        );
      }
      if (existing) {
        return {
          order: customerOrderFromRow(existing),
          created: false,
        };
      }
    }
    if (error) {
      throw new Error(`Could not create customer order: ${error.message}`);
    }
    return { order: customerOrderFromRow(data), created: true };
  }

  async getCustomerOrder(
    tenantId: string,
    customerId: string,
    orderId: string,
  ): Promise<CustomerOrder | null> {
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("customer_id", customerId)
      .eq("id", orderId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load customer order: ${error.message}`);
    }
    return data ? customerOrderFromRow(data) : null;
  }

  async prepareCustomerOrderPayment(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
  }): Promise<{ order: CustomerOrder; attempt: number } | null> {
    const current = await this.getCustomerOrder(
      input.tenantId,
      input.customerId,
      input.orderId,
    );
    if (
      !current ||
      !["stripe", "razorpay", "phonepe"].includes(current.paymentMethod) ||
      current.paymentStatus === "paid" ||
      (current.paymentStatus === "pending" && current.paymentSessionId)
    ) {
      return null;
    }
    const nextAttempt =
      current.paymentStatus === "failed" || current.paymentAttempt === 0
        ? current.paymentAttempt + 1
        : current.paymentAttempt;
    const update = this.client
      .from("platform_customer_orders")
      .update({
        payment_status: "pending",
        payment_attempt: nextAttempt,
        payment_session_id: null,
        payment_intent_id: null,
      })
      .eq("tenant_id", input.tenantId)
      .eq("customer_id", input.customerId)
      .eq("id", input.orderId)
      .in("payment_method", ["stripe", "razorpay", "phonepe"])
      .eq("payment_status", current.paymentStatus)
      .eq("payment_attempt", current.paymentAttempt);
    const filtered = current.paymentSessionId
      ? update.eq("payment_session_id", current.paymentSessionId)
      : update.is("payment_session_id", null);
    const { data, error } = await filtered.select("*").maybeSingle();
    if (error) {
      throw new Error(`Could not prepare customer payment: ${error.message}`);
    }
    if (data) {
      const order = customerOrderFromRow(data);
      return { order, attempt: order.paymentAttempt };
    }
    const latest = await this.getCustomerOrder(
      input.tenantId,
      input.customerId,
      input.orderId,
    );
    return latest &&
      ["stripe", "razorpay", "phonepe"].includes(latest.paymentMethod) &&
      latest.paymentStatus === "pending" &&
      !latest.paymentSessionId
      ? { order: latest, attempt: latest.paymentAttempt }
      : null;
  }

  async saveCustomerOrderPaymentSession(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    attempt: number;
    sessionId: string;
  }): Promise<CustomerOrder | null> {
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .update({ payment_session_id: input.sessionId })
      .eq("tenant_id", input.tenantId)
      .eq("customer_id", input.customerId)
      .eq("id", input.orderId)
      .in("payment_method", ["stripe", "razorpay", "phonepe"])
      .eq("payment_status", "pending")
      .eq("payment_attempt", input.attempt)
      .or(`payment_session_id.is.null,payment_session_id.eq.${input.sessionId}`)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not save customer payment session: ${error.message}`,
      );
    }
    return data ? customerOrderFromRow(data) : null;
  }

  async updateCustomerOrderPayment(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    sessionId: string;
    status: CustomerOrder["paymentStatus"];
    paymentIntentId?: string;
    refundedAmount?: number;
    refundIds?: string[];
  }): Promise<CustomerOrder | null> {
    if (input.status === "cod_due") return null;
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .update({
        payment_status: input.status,
        ...(input.paymentIntentId
          ? { payment_intent_id: input.paymentIntentId }
          : {}),
        ...(input.refundedAmount !== undefined
          ? { refunded_amount: input.refundedAmount }
          : {}),
        ...(input.refundIds ? { refund_ids: input.refundIds } : {}),
      })
      .eq("tenant_id", input.tenantId)
      .eq("customer_id", input.customerId)
      .eq("id", input.orderId)
      .in("payment_method", ["stripe", "razorpay", "phonepe"])
      .eq("payment_session_id", input.sessionId)
      .in(
        "payment_status",
        input.status === "paid"
          ? ["pending", "failed", "paid"]
          : input.status === "refunded"
            ? ["paid", "refunded"]
            : ["pending"],
      )
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(`Could not update customer payment: ${error.message}`);
    }
    if (data) return customerOrderFromRow(data);
    const current = await this.getCustomerOrder(
      input.tenantId,
      input.customerId,
      input.orderId,
    );
    return current?.paymentSessionId === input.sessionId &&
      current.paymentStatus === input.status
      ? current
      : null;
  }

  async updateCustomerOrderSync(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    status: CustomerOrder["backendSyncStatus"];
    error?: string;
  }): Promise<CustomerOrder | null> {
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .update({
        backend_sync_status: input.status,
        backend_sync_error: input.error ?? null,
      })
      .eq("tenant_id", input.tenantId)
      .eq("customer_id", input.customerId)
      .eq("id", input.orderId)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not update customer order sync status: ${error.message}`,
      );
    }
    return data ? customerOrderFromRow(data) : null;
  }

  async updateCustomerOrderStatus(input: {
    tenantId: string;
    orderId: string;
    status: CustomerOrder["status"];
    fulfillment?: CustomerOrder["fulfillment"];
  }): Promise<CustomerOrder | null> {
    const { data: current, error: currentError } = await this.client
      .from("platform_customer_orders")
      .select("status")
      .eq("tenant_id", input.tenantId)
      .eq("id", input.orderId)
      .maybeSingle();
    if (currentError) {
      throw new Error(
        `Could not load customer order status: ${currentError.message}`,
      );
    }
    if (
      !current ||
      !canTransitionTenantOrderStatus(
        current.status as CustomerOrder["status"],
        input.status,
      )
    ) {
      return null;
    }
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .update({
        status: input.status,
        ...(input.fulfillment ? { fulfillment: input.fulfillment } : {}),
      })
      .eq("tenant_id", input.tenantId)
      .eq("id", input.orderId)
      .neq("status", "Cancelled")
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not update customer order status: ${error.message}`,
      );
    }
    return data ? customerOrderFromRow(data) : null;
  }

  async cancelCustomerCodOrder(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
  }): Promise<CustomerOrder | null> {
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .update({
        status: "Cancelled",
        backend_sync_status: "pending",
        backend_sync_error: null,
      })
      .eq("tenant_id", input.tenantId)
      .eq("customer_id", input.customerId)
      .eq("id", input.orderId)
      .eq("status", "Confirmed")
      .eq("payment_method", "cash_on_delivery")
      .eq("payment_status", "cod_due")
      .is("fulfillment", null)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(`Could not cancel customer order: ${error.message}`);
    }
    if (data) return customerOrderFromRow(data);
    const current = await this.getCustomerOrder(
      input.tenantId,
      input.customerId,
      input.orderId,
    );
    return current?.status === "Cancelled" &&
      current.paymentMethod === "cash_on_delivery" &&
      current.paymentStatus === "cod_due"
      ? current
      : null;
  }

  async listCustomerOrders(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerOrder[]> {
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false });
    if (error) {
      throw new Error(`Could not load customer orders: ${error.message}`);
    }
    return data.map(customerOrderFromRow);
  }

  async listTenantOrders(tenantId: string): Promise<CustomerOrder[]> {
    const { data, error } = await this.client
      .from("platform_customer_orders")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false });
    if (error) {
      throw new Error(`Could not load tenant orders: ${error.message}`);
    }
    return (data ?? []).map(customerOrderFromRow);
  }

  async listTenantCashOnDeliveryOrders(input: {
    tenantId: string;
    page: number;
    limit: number;
  }): Promise<{
    data: CustomerOrder[];
    meta: { page: number; limit: number; total: number };
  }> {
    if (
      !Number.isInteger(input.page) ||
      input.page < 1 ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 100
    ) {
      throw new Error("Order pagination must use page >= 1 and limit 1-100");
    }
    const from = (input.page - 1) * input.limit;
    if (!Number.isSafeInteger(from)) {
      throw new Error("Order pagination offset is outside the supported range");
    }
    const { data, error, count } = await this.client
      .from("platform_customer_orders")
      .select("*", { count: "exact" })
      .eq("tenant_id", input.tenantId)
      .eq("payment_method", "cash_on_delivery")
      .eq("payment_status", "cod_due")
      .neq("status", "Cancelled")
      .order("created_at", { ascending: false })
      .range(from, from + input.limit - 1);
    if (error) {
      throw new Error(
        `Could not load cash-on-delivery orders: ${error.message}`,
      );
    }
    return {
      data: data.map(customerOrderFromRow),
      meta: { page: input.page, limit: input.limit, total: count ?? 0 },
    };
  }

  async markCustomerOrderCashOnDeliveryCollected(input: {
    tenantId: string;
    orderId: string;
    auditEvent: AuditEvent;
  }): Promise<CustomerOrder | null> {
    const { data, error } = await this.client.rpc(
      "mark_platform_customer_order_cod_collected",
      {
        p_tenant_id: input.tenantId,
        p_order_id: input.orderId,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not confirm cash-on-delivery collection: ${error.message}`,
      );
    }
    if (!data) return null;
    const { data: order, error: orderError } = await this.client
      .from("platform_customer_orders")
      .select("*")
      .eq("tenant_id", input.tenantId)
      .eq("id", input.orderId)
      .maybeSingle();
    if (orderError) {
      throw new Error(
        `Could not load collected cash-on-delivery order: ${orderError.message}`,
      );
    }
    return order ? customerOrderFromRow(order) : null;
  }

  async getTenantStoreSettings(
    tenantId: string,
    hostId: string,
    tenantName: string,
  ): Promise<TenantStoreSettings> {
    const { data, error } = await this.client
      .from("platform_tenant_settings")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load tenant store settings: ${error.message}`);
    }
    if (!data) {
      return createDefaultTenantStoreSettings(tenantName);
    }
    const row = data as typeof data & {
      payments?: { stripe: boolean; cashOnDelivery: boolean };
    };
    return TenantStoreSettingsSchema.parse({
      branding: row.branding,
      locale: row.locale,
      shipping: row.shipping,
      tax: row.tax,
      payments: row.payments,
      discounts: row.discounts,
    });
  }

  async reserveDiscountRedemption(input: {
    tenantId: string;
    orderId: string;
    code: string;
    now: string;
  }): Promise<boolean> {
    const { data, error } = await this.client.rpc(
      "reserve_platform_discount_redemption",
      {
        p_tenant_id: input.tenantId,
        p_order_id: input.orderId,
        p_code: input.code.trim().toUpperCase(),
        p_now: input.now,
      },
    );
    if (error) {
      throw new Error(`Could not reserve discount code: ${error.message}`);
    }
    return data;
  }

  async releaseDiscountRedemption(
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    const { error } = await this.client.rpc(
      "release_platform_discount_redemption",
      { p_tenant_id: tenantId, p_order_id: orderId },
    );
    if (error) {
      throw new Error(`Could not release discount code: ${error.message}`);
    }
  }

  async commitDiscountRedemption(
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    const { error } = await this.client.rpc(
      "commit_platform_discount_redemption",
      { p_tenant_id: tenantId, p_order_id: orderId },
    );
    if (error) {
      throw new Error(`Could not commit discount code: ${error.message}`);
    }
  }

  async cancelDiscountRedemption(
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    const { error } = await this.client.rpc(
      "cancel_platform_discount_redemption",
      { p_tenant_id: tenantId, p_order_id: orderId },
    );
    if (error) {
      throw new Error(`Could not cancel discount code: ${error.message}`);
    }
  }

  async updateTenantStoreSettings(input: {
    tenantId: string;
    hostId: string;
    settings: TenantStoreSettings;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantStoreSettings | null> {
    const settings = TenantStoreSettingsSchema.parse(input.settings);
    const { data, error } = await this.client.rpc(
      "update_platform_tenant_settings",
      {
        p_tenant_id: input.tenantId,
        p_host_id: input.hostId,
        p_branding: settings.branding,
        p_locale: settings.locale,
        p_shipping: settings.shipping,
        p_tax: settings.tax,
        p_payments: settings.payments,
        p_discounts: settings.discounts,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not update tenant store settings: ${error.message}`,
      );
    }
    return data ? settings : null;
  }

  async getTenantWebhookConfig(
    tenantId: string,
    hostId: string,
  ): Promise<TenantWebhookConfig | null> {
    const { data, error } = await this.client
      .from("platform_tenant_webhooks")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load tenant webhook: ${error.message}`);
    }
    if (!data) return null;
    return TenantWebhookConfigSchema.parse({
      id: data.id,
      tenantId: data.tenant_id,
      hostId: data.host_id,
      url: data.url,
      secretRef: data.secret_ref,
      events: data.events,
      active: data.active,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    });
  }

  async upsertTenantWebhookConfig(
    config: TenantWebhookConfig,
  ): Promise<TenantWebhookConfig> {
    const parsed = TenantWebhookConfigSchema.parse(config);
    const { data, error } = await this.client
      .from("platform_tenant_webhooks")
      .upsert(
        {
          id: parsed.id,
          tenant_id: parsed.tenantId,
          host_id: parsed.hostId,
          url: parsed.url,
          secret_ref: parsed.secretRef,
          events: parsed.events,
          active: parsed.active,
          created_at: parsed.createdAt,
          updated_at: parsed.updatedAt,
        },
        { onConflict: "tenant_id" },
      )
      .select("*")
      .single();
    if (error) {
      throw new Error(`Could not save tenant webhook: ${error.message}`);
    }
    return TenantWebhookConfigSchema.parse({
      id: data.id,
      tenantId: data.tenant_id,
      hostId: data.host_id,
      url: data.url,
      secretRef: data.secret_ref,
      events: data.events,
      active: data.active,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    });
  }

  async deleteTenantWebhookConfig(
    tenantId: string,
    hostId: string,
  ): Promise<boolean> {
    const { data, error } = await this.client
      .from("platform_tenant_webhooks")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .select("id")
      .maybeSingle();
    if (error) {
      throw new Error(`Could not delete tenant webhook: ${error.message}`);
    }
    return Boolean(data);
  }

  async createTenantWebhookDelivery(
    delivery: TenantWebhookDelivery,
  ): Promise<TenantWebhookDelivery> {
    const parsed = TenantWebhookDeliverySchema.parse(delivery);
    const { data, error } = await this.client
      .from("platform_tenant_webhook_deliveries")
      .insert({
        id: parsed.id,
        tenant_id: parsed.tenantId,
        host_id: parsed.hostId,
        webhook_id: parsed.webhookId,
        event_type: parsed.eventType,
        payload: parsed.payload as Json,
        status: parsed.status,
        attempts: parsed.attempts,
        last_status_code: parsed.lastStatusCode ?? null,
        last_error: parsed.lastError ?? null,
        next_retry_at: parsed.nextRetryAt ?? null,
        created_at: parsed.createdAt,
        updated_at: parsed.updatedAt,
      })
      .select("*")
      .single();
    if (error) {
      throw new Error(`Could not create webhook delivery: ${error.message}`);
    }
    return this.webhookDeliveryFromRow(data);
  }

  async updateTenantWebhookDelivery(
    delivery: TenantWebhookDelivery,
  ): Promise<TenantWebhookDelivery | null> {
    const parsed = TenantWebhookDeliverySchema.parse(delivery);
    const { data, error } = await this.client
      .from("platform_tenant_webhook_deliveries")
      .update({
        status: parsed.status,
        attempts: parsed.attempts,
        last_status_code: parsed.lastStatusCode ?? null,
        last_error: parsed.lastError ?? null,
        next_retry_at: parsed.nextRetryAt ?? null,
        updated_at: parsed.updatedAt,
      })
      .eq("id", parsed.id)
      .eq("tenant_id", parsed.tenantId)
      .eq("host_id", parsed.hostId)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(`Could not update webhook delivery: ${error.message}`);
    }
    return data ? this.webhookDeliveryFromRow(data) : null;
  }

  async getTenantWebhookDelivery(
    tenantId: string,
    hostId: string,
    deliveryId: string,
  ): Promise<TenantWebhookDelivery | null> {
    const { data, error } = await this.client
      .from("platform_tenant_webhook_deliveries")
      .select("*")
      .eq("id", deliveryId)
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load webhook delivery: ${error.message}`);
    }
    return data ? this.webhookDeliveryFromRow(data) : null;
  }

  async listTenantWebhookDeliveries(
    tenantId: string,
    hostId: string,
    limit = 50,
  ): Promise<TenantWebhookDelivery[]> {
    const { data, error } = await this.client
      .from("platform_tenant_webhook_deliveries")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(limit, 1), 100));
    if (error) {
      throw new Error(`Could not list webhook deliveries: ${error.message}`);
    }
    return (data ?? []).map((row) => this.webhookDeliveryFromRow(row));
  }

  private webhookDeliveryFromRow(row: {
    id: string;
    tenant_id: string;
    host_id: string;
    webhook_id: string;
    event_type: string;
    payload: Json;
    status: "pending" | "succeeded" | "failed";
    attempts: number;
    last_status_code: number | null;
    last_error: string | null;
    next_retry_at: string | null;
    created_at: string;
    updated_at: string;
  }): TenantWebhookDelivery {
    return TenantWebhookDeliverySchema.parse({
      id: row.id,
      tenantId: row.tenant_id,
      hostId: row.host_id,
      webhookId: row.webhook_id,
      eventType: row.event_type,
      payload:
        row.payload &&
        typeof row.payload === "object" &&
        !Array.isArray(row.payload)
          ? (row.payload as Record<string, unknown>)
          : {},
      status: row.status,
      attempts: row.attempts,
      lastStatusCode: row.last_status_code ?? undefined,
      lastError: row.last_error ?? undefined,
      nextRetryAt: row.next_retry_at ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  async getTenantRestConnection(
    tenantId: string,
    hostId: string,
  ): Promise<TenantRestDataProviderConfig | null> {
    const { data, error } = await this.client
      .from("platform_tenant_rest_connections")
      .select("base_url, api_version, auth_mode, api_key_ref")
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not load tenant REST connection: ${error.message}`,
      );
    }
    return data
      ? TenantRestDataProviderConfigSchema.parse({
          type: "rest",
          baseUrl: data.base_url,
          apiVersion: data.api_version,
          authMode: data.auth_mode,
          apiKeyRef: data.api_key_ref,
        })
      : null;
  }

  async updateTenantRestConnection(input: {
    tenantId: string;
    hostId: string;
    config: TenantRestDataProviderConfig;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRestDataProviderConfig | null> {
    const config = TenantRestDataProviderConfigSchema.parse(input.config);
    const { data, error } = await this.client.rpc(
      "update_platform_tenant_rest_connection",
      {
        p_tenant_id: input.tenantId,
        p_host_id: input.hostId,
        p_base_url: config.baseUrl,
        p_api_version: config.apiVersion,
        p_api_key_ref: config.apiKeyRef,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not update tenant REST connection: ${error.message}`,
      );
    }
    return data ? config : null;
  }

  async getTenantDatabaseProvider(
    tenantId: string,
    hostId: string,
  ): Promise<TenantDatabaseProviderConfig | null> {
    const { data, error } = await this.client
      .from("platform_tenant_database_providers")
      .select("config")
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not load tenant database provider: ${error.message}`,
      );
    }
    return data ? TenantDatabaseProviderConfigSchema.parse(data.config) : null;
  }

  async updateTenantDatabaseProvider(input: {
    tenantId: string;
    hostId: string;
    config: TenantDatabaseProviderConfig;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantDatabaseProviderConfig | null> {
    const config = TenantDatabaseProviderConfigSchema.parse(input.config);
    const secretRef =
      config.type === "supabase" ? config.serviceKeyRef : config.connectionRef;
    const { data, error } = await this.client.rpc(
      "update_platform_tenant_database_provider",
      {
        p_tenant_id: input.tenantId,
        p_host_id: input.hostId,
        p_config: config,
        p_secret_ref: secretRef,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not update tenant database provider: ${error.message}`,
      );
    }
    return data ? config : null;
  }

  async deleteTenantDatabaseProvider(input: {
    tenantId: string;
    hostId: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<boolean> {
    const { data, error } = await this.client.rpc(
      "delete_platform_tenant_database_provider",
      {
        p_tenant_id: input.tenantId,
        p_host_id: input.hostId,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not remove tenant database provider: ${error.message}`,
      );
    }
    return Boolean(data);
  }

  async getTenantStorageProvider(
    tenantId: string,
    hostId: string,
  ): Promise<TenantStorageProviderConfig | null> {
    const { data, error } = await this.client
      .from("platform_tenant_storage_providers")
      .select("config")
      .eq("tenant_id", tenantId)
      .eq("host_id", hostId)
      .maybeSingle();
    if (error) {
      throw new Error(
        `Could not load tenant storage provider: ${error.message}`,
      );
    }
    return data ? TenantStorageProviderConfigSchema.parse(data.config) : null;
  }

  async updateTenantStorageProvider(input: {
    tenantId: string;
    hostId: string;
    config: TenantStorageProviderConfig;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantStorageProviderConfig | null> {
    const config = TenantStorageProviderConfigSchema.parse(input.config);
    const { data, error } = await this.client.rpc(
      "update_platform_tenant_storage_provider",
      {
        p_tenant_id: input.tenantId,
        p_host_id: input.hostId,
        p_config: config,
        p_secret_ref:
          config.type === "gdrive" ||
          config.type === "dropbox" ||
          config.type === "onedrive"
            ? config.oauthTokenRef
            : config.credentialsRef,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not update tenant storage provider: ${error.message}`,
      );
    }
    return data ? config : null;
  }

  async deleteTenantStorageProvider(input: {
    tenantId: string;
    hostId: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<boolean> {
    const { data, error } = await this.client.rpc(
      "delete_platform_tenant_storage_provider",
      {
        p_tenant_id: input.tenantId,
        p_host_id: input.hostId,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not remove tenant storage provider: ${error.message}`,
      );
    }
    return Boolean(data);
  }

  async listTenantsForHost(hostId: string): Promise<TenantRecord[]> {
    const [tenantResult, domainResult] = await Promise.all([
      this.client
        .from("platform_tenants")
        .select("*")
        .eq("host_id", hostId)
        .order("name"),
      this.client
        .from("platform_tenant_domains")
        .select("tenant_id, domain")
        .eq("host_id", hostId),
    ]);
    if (tenantResult.error || domainResult.error) {
      throw new Error(
        `Could not load host tenants: ${tenantResult.error?.message ?? domainResult.error?.message}`,
      );
    }
    const domainsByTenant = new Map<string, string[]>();
    for (const row of domainResult.data) {
      const domains = domainsByTenant.get(row.tenant_id) ?? [];
      domains.push(row.domain);
      domainsByTenant.set(row.tenant_id, domains);
    }
    return tenantResult.data.map((row) =>
      TenantRecordSchema.parse({
        id: row.id,
        hostId: row.host_id,
        slug: row.slug,
        name: row.name,
        status: row.status,
        plan: row.plan,
        domains: domainsByTenant.get(row.id) ?? [],
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    );
  }

  async getTenantByDomain(domain: string): Promise<TenantRecord | null> {
    const { data: domainRow, error: domainError } = await this.client
      .from("platform_tenant_domains")
      .select("tenant_id, host_id")
      .eq("domain", domain)
      .maybeSingle();
    if (domainError) {
      throw new Error(`Could not load tenant domain: ${domainError.message}`);
    }
    if (!domainRow) {
      return null;
    }

    const [tenantResult, domainsResult] = await Promise.all([
      this.client
        .from("platform_tenants")
        .select("*")
        .eq("id", domainRow.tenant_id)
        .eq("host_id", domainRow.host_id)
        .maybeSingle(),
      this.client
        .from("platform_tenant_domains")
        .select("domain")
        .eq("tenant_id", domainRow.tenant_id)
        .eq("host_id", domainRow.host_id),
    ]);
    if (tenantResult.error || domainsResult.error) {
      throw new Error(
        `Could not load tenant configuration: ${tenantResult.error?.message ?? domainsResult.error?.message}`,
      );
    }
    if (!tenantResult.data) {
      return null;
    }

    const row = tenantResult.data;
    return TenantRecordSchema.parse({
      id: row.id,
      hostId: row.host_id,
      slug: row.slug,
      name: row.name,
      status: row.status,
      plan: row.plan,
      domains: domainsResult.data.map((domainEntry) => domainEntry.domain),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  async listTenantDomainClaims(hostId: string): Promise<TenantDomainClaim[]> {
    const { data, error } = await this.client
      .from("platform_tenant_domain_claims")
      .select("*")
      .eq("host_id", hostId)
      .order("created_at");
    if (error) {
      throw new Error(`Could not load tenant domain claims: ${error.message}`);
    }
    return data.map((row) =>
      TenantDomainClaimSchema.parse({
        tenantId: row.tenant_id,
        hostId: row.host_id,
        domain: row.domain,
        verificationToken: row.verification_token,
        createdAt: row.created_at,
      }),
    );
  }

  async createTenantDomainClaim(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    verificationToken: string;
    createdAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantDomainClaim | null> {
    const { data, error } = await this.client.rpc(
      "create_platform_tenant_domain_claim",
      {
        p_host_id: input.hostId,
        p_tenant_id: input.tenantId,
        p_domain: input.domain,
        p_verification_token: input.verificationToken,
        p_created_at: input.createdAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not create tenant domain claim: ${error.message}`);
    }
    if (data !== "created") {
      const messages: Record<string, string> = {
        tenant_unavailable: "Tenant is unavailable",
        tenant_slug_or_domain_in_use:
          "A tenant with this domain already exists",
        custom_domain_limit_reached: "Host custom-domain limit reached",
      };
      throw new Error(messages[data] ?? `Domain claim failed: ${data}`);
    }
    return {
      tenantId: input.tenantId,
      hostId: input.hostId,
      domain: input.domain,
      verificationToken: input.verificationToken,
      createdAt: input.createdAt,
    };
  }

  async completeTenantDomainClaim(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    verificationToken: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRecord | null> {
    const { data, error } = await this.client.rpc(
      "complete_platform_tenant_domain_claim",
      {
        p_host_id: input.hostId,
        p_tenant_id: input.tenantId,
        p_domain: input.domain,
        p_verification_token: input.verificationToken,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(
        `Could not complete tenant domain claim: ${error.message}`,
      );
    }
    if (!data) {
      return null;
    }
    return (
      (await this.listTenantsForHost(input.hostId)).find(
        (tenant) => tenant.id === input.tenantId,
      ) ?? null
    );
  }

  async removeTenantDomainClaim(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    auditEvent: AuditEvent;
  }): Promise<boolean> {
    const { error } = await this.client
      .from("platform_tenant_domain_claims")
      .delete()
      .eq("host_id", input.hostId)
      .eq("tenant_id", input.tenantId)
      .eq("domain", input.domain);
    if (error) {
      throw new Error(`Could not remove tenant domain claim: ${error.message}`);
    }
    await this.appendAuditEvent(input.auditEvent);
    return true;
  }

  async removeTenantDomain(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRecord | null> {
    const { data, error } = await this.client.rpc(
      "remove_platform_tenant_domain",
      {
        p_host_id: input.hostId,
        p_tenant_id: input.tenantId,
        p_domain: input.domain,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not remove tenant domain: ${error.message}`);
    }
    if (!data) return null;
    return (
      (await this.listTenantsForHost(input.hostId)).find(
        (tenant) => tenant.id === input.tenantId,
      ) ?? null
    );
  }

  async createTenantForHost(
    tenant: TenantRecord,
    auditEvent: AuditEvent,
  ): Promise<void> {
    const validatedTenant = TenantRecordSchema.parse(tenant);
    const { data, error } = await this.client.rpc("create_platform_tenant", {
      p_tenant_id: validatedTenant.id,
      p_host_id: validatedTenant.hostId,
      p_slug: validatedTenant.slug,
      p_name: validatedTenant.name,
      p_status: validatedTenant.status,
      p_plan: validatedTenant.plan,
      p_domains: validatedTenant.domains,
      p_created_at: validatedTenant.createdAt,
      p_actor_id: auditEvent.actorId,
      p_audit_id: auditEvent.id,
      p_audit_action: auditEvent.action,
      p_audit_resource_id: auditEvent.resourceId ?? null,
      p_audit_created_at: auditEvent.createdAt,
    });
    if (error) {
      throw new Error(`Could not create tenant: ${error.message}`);
    }
    if (data !== "created") {
      const failureMessages: Record<string, string> = {
        host_unavailable: "Host is unavailable",
        tenant_limit_reached: "Host tenant limit reached",
        custom_domain_limit_reached: "Host custom-domain limit reached",
        tenant_slug_or_domain_in_use:
          "A tenant with this slug or domain already exists",
      };
      throw new Error(
        failureMessages[data] ?? `Tenant creation failed: ${data}`,
      );
    }
  }

  async updateTenantStatus(input: {
    hostId: string;
    tenantId: string;
    status: TenantStatus;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRecord | null> {
    const { data, error } = await this.client.rpc(
      "update_platform_tenant_status",
      {
        p_host_id: input.hostId,
        p_tenant_id: input.tenantId,
        p_status: input.status,
        p_updated_at: input.updatedAt,
        p_actor_id: input.auditEvent.actorId,
        p_audit_id: input.auditEvent.id,
        p_audit_action: input.auditEvent.action,
        p_audit_resource_id: input.auditEvent.resourceId ?? null,
        p_audit_created_at: input.auditEvent.createdAt,
      },
    );
    if (error) {
      throw new Error(`Could not update tenant status: ${error.message}`);
    }
    if (!data) {
      return null;
    }
    return (
      (await this.listTenantsForHost(input.hostId)).find(
        (tenant) => tenant.id === input.tenantId,
      ) ?? null
    );
  }

  async updateTenantDetails(
    hostId: string,
    tenantId: string,
    input: UpdateTenantInput,
    updatedAt: string,
    auditEvent: AuditEvent,
  ): Promise<TenantRecord | null> {
    const { data, error } = await this.client.rpc("update_platform_tenant", {
      p_host_id: hostId,
      p_tenant_id: tenantId,
      p_name: input.name,
      p_plan: input.plan,
      p_updated_at: updatedAt,
      p_actor_id: auditEvent.actorId,
      p_audit_id: auditEvent.id,
      p_audit_action: auditEvent.action,
      p_audit_resource_type: auditEvent.resourceType,
      p_audit_resource_id: auditEvent.resourceId ?? null,
      p_audit_created_at: auditEvent.createdAt,
    });
    if (error) {
      throw new Error(`Could not update tenant: ${error.message}`);
    }
    if (!data) {
      return null;
    }
    return (
      (await this.listTenantsForHost(hostId)).find(
        (tenant) => tenant.id === tenantId,
      ) ?? null
    );
  }

  async deleteTenantForHost(
    hostId: string,
    tenantId: string,
    auditEvent: AuditEvent,
  ): Promise<"deleted" | "not_found"> {
    const { data, error } = await this.client.rpc("delete_platform_tenant", {
      p_host_id: hostId,
      p_tenant_id: tenantId,
      p_actor_id: auditEvent.actorId,
      p_audit_id: auditEvent.id,
      p_audit_action: auditEvent.action,
      p_audit_resource_type: auditEvent.resourceType,
      p_audit_resource_id: auditEvent.resourceId ?? null,
      p_audit_created_at: auditEvent.createdAt,
    });
    if (error) {
      throw new Error(`Could not delete tenant: ${error.message}`);
    }
    return data ? "deleted" : "not_found";
  }

  async putSecretRecord(record: SecretRecord): Promise<void> {
    const { error } = await this.client.from("platform_secret_vault").upsert({
      ref: record.ref,
      tenant_id: record.tenantId ?? null,
      name: record.name,
      encrypted_value: record.encryptedValue,
      created_at: record.createdAt,
    });
    if (error) {
      throw new Error(`Could not save encrypted secret: ${error.message}`);
    }
  }

  async getSecretRecord(ref: string): Promise<SecretRecord | null> {
    const { data, error } = await this.client
      .from("platform_secret_vault")
      .select("*")
      .eq("ref", ref)
      .maybeSingle();
    if (error) {
      throw new Error(`Could not load encrypted secret: ${error.message}`);
    }
    if (!data) {
      return null;
    }

    return {
      ref: data.ref,
      ...(data.tenant_id ? { tenantId: data.tenant_id } : {}),
      name: data.name,
      encryptedValue: data.encrypted_value,
      createdAt: data.created_at,
    };
  }

  async deleteSecretRecord(ref: string): Promise<void> {
    const { error } = await this.client
      .from("platform_secret_vault")
      .delete()
      .eq("ref", ref);
    if (error) {
      throw new Error(`Could not delete encrypted secret: ${error.message}`);
    }
  }

  async consumeRateLimit(input: {
    key: string;
    limit: number;
    windowMs: number;
    now: number;
  }): Promise<boolean> {
    const distributed = await consumeDistributedRateLimit(input);
    if (distributed !== null) return distributed;
    const { data, error } = await this.client.rpc(
      "consume_platform_rate_limit",
      {
        p_key_hash: input.key,
        p_limit: input.limit,
        p_window_ms: input.windowMs,
        p_now: new Date(input.now).toISOString(),
      },
    );
    if (error) {
      throw new Error(`Could not apply platform rate limit: ${error.message}`);
    }

    return data;
  }
}

function customerOrderFromRow(row: {
  id: string;
  tenant_id: string;
  customer_id: string;
  status: string;
  created_at: string;
  items: unknown;
  subtotal: number;
  shipping_amount: number;
  discount_code: string | null;
  discount_amount: number;
  tax_rate_basis_points: number;
  tax_amount: number;
  total: number;
  currency: string;
  item_count: number;
  payment_method: string;
  payment_status: string;
  payment_attempt: number;
  payment_session_id: string | null;
  payment_intent_id: string | null;
  refunded_amount: number;
  refund_ids: unknown;
  delivery_address: unknown;
  fulfillment: unknown;
  backend_sync_status: string;
  backend_sync_error: string | null;
}): CustomerOrder {
  return CustomerOrderSchema.parse({
    id: row.id,
    tenantId: row.tenant_id,
    customerId: row.customer_id,
    status: row.status,
    createdAt: row.created_at,
    items: row.items,
    subtotal: row.subtotal,
    shippingAmount: row.shipping_amount,
    ...(row.discount_code ? { discountCode: row.discount_code } : {}),
    discountAmount: row.discount_amount ?? 0,
    taxRateBasisPoints: row.tax_rate_basis_points ?? 0,
    taxAmount: row.tax_amount ?? 0,
    total: row.total,
    currency: row.currency,
    itemCount: row.item_count,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    paymentAttempt: row.payment_attempt,
    ...(row.payment_session_id
      ? { paymentSessionId: row.payment_session_id }
      : {}),
    ...(row.payment_intent_id
      ? { paymentIntentId: row.payment_intent_id }
      : {}),
    ...(row.refunded_amount ? { refundedAmount: row.refunded_amount } : {}),
    ...(Array.isArray(row.refund_ids)
      ? {
          refundIds: row.refund_ids.filter(
            (refundId): refundId is string => typeof refundId === "string",
          ),
        }
      : {}),
    ...(row.delivery_address ? { deliveryAddress: row.delivery_address } : {}),
    ...(row.fulfillment ? { fulfillment: row.fulfillment } : {}),
    backendSyncStatus: row.backend_sync_status,
    ...(row.backend_sync_error
      ? { backendSyncError: row.backend_sync_error }
      : {}),
  });
}

function fromAdminRow(row: {
  id: string;
  email: string;
  password_hash: string;
  totp_secret_ciphertext: string;
  recovery_code_hashes: string[];
  created_at: string;
}): SuperAdminRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    totpSecretCiphertext: row.totp_secret_ciphertext,
    recoveryCodeHashes: row.recovery_code_hashes,
    createdAt: row.created_at,
  };
}
