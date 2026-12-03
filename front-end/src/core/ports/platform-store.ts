import type { AccessScope } from "@/core/tenancy/scope";
import type {
  HostConfig,
  HostStatus,
  UpdateHostInput,
} from "@/core/domain/host-config";
import type {
  HostOwner,
  HostOwnerInvite,
  HostStaff,
  TenantOwner,
  TenantOwnerInvite,
  TenantDomainClaim,
  TenantRecord,
  TenantStoreSettings,
  TenantStatus,
  UpdateTenantInput,
  TenantWebhookConfig,
  TenantWebhookDelivery,
  PlatformBillingRecord,
} from "@/core/domain/host-portal";
import type {
  TenantDatabaseProviderConfig,
  TenantRestDataProviderConfig,
  TenantStorageProviderConfig,
} from "@/core/domain/tenant-config";
import type { PlatformSettings } from "@/core/domain/platform-settings";
import type { ProductReview } from "@/core/domain/product-review";
import type {
  CustomerAccount,
  CustomerOrder,
  TenantStaff,
  TenantStaffPermission,
} from "@/core/domain/tenant-identities";
import type {
  HostConfigurationStore,
  TenantConfigurationStore,
} from "@/core/ports/configuration-store";

export type PlatformSetupState = {
  initialized: boolean;
  platformDomain?: string;
  reservedSubdomains: string[];
  settings: PlatformSettings;
};

export type SuperAdminRecord = {
  id: string;
  email: string;
  passwordHash: string;
  totpSecretCiphertext: string;
  recoveryCodeHashes: string[];
  createdAt: string;
};

export type AuditEvent = {
  id: string;
  actorId: string;
  scope: AccessScope;
  action: string;
  resourceType: string;
  resourceId?: string;
  createdAt: string;
};

export type BootstrapInput = {
  setupTokenHash: string;
  platformDomain: string;
  reservedSubdomains: string[];
  settings: PlatformSettings;
  superAdmin: SuperAdminRecord;
};

export type SecretRecord = {
  ref: string;
  tenantId?: string;
  name: string;
  encryptedValue: string;
  createdAt: string;
};

export interface PlatformStore
  extends HostConfigurationStore, TenantConfigurationStore {
  getSetupState(): Promise<PlatformSetupState>;
  updatePlatformSettings(
    settings: PlatformSettings,
    auditEvent: AuditEvent,
  ): Promise<PlatformSettings>;
  getBootstrapAdmin(
    setupTokenHash: string,
    email: string,
  ): Promise<SuperAdminRecord | null>;
  createInitialSuperAdmin(input: BootstrapInput): Promise<void>;
  getSuperAdminByEmail(email: string): Promise<SuperAdminRecord | null>;
  getSuperAdminById(id: string): Promise<SuperAdminRecord | null>;
  listSuperAdmins(): Promise<SuperAdminRecord[]>;
  createSuperAdminAccount(input: {
    superAdmin: SuperAdminRecord;
    auditEvent: AuditEvent;
  }): Promise<SuperAdminRecord>;
  resetSuperAdminAccount(input: {
    id: string;
    passwordHash: string;
    totpSecretCiphertext: string;
    recoveryCodeHashes: string[];
    auditEvent: AuditEvent;
  }): Promise<SuperAdminRecord | null>;
  deleteSuperAdminAccount(
    id: string,
    auditEvent: AuditEvent,
  ): Promise<"deleted" | "not_found" | "last_account">;
  consumeRecoveryCode(adminId: string, codeHash: string): Promise<boolean>;
  completeBootstrap(input: {
    setupTokenHash: string;
    email: string;
    recoveryCodeHashes: string[];
    auditEvent: AuditEvent;
  }): Promise<void>;
  appendAuditEvent(event: AuditEvent): Promise<void>;
  listAuditEvents(input?: {
    scope?: AccessScope;
    limit?: number;
  }): Promise<AuditEvent[]>;
  listHosts(): Promise<HostConfig[]>;
  listPlatformBillingRecords(): Promise<PlatformBillingRecord[]>;
  getPlatformBillingRecord(
    hostId: string,
  ): Promise<PlatformBillingRecord | null>;
  upsertPlatformBillingRecord(
    record: PlatformBillingRecord,
  ): Promise<PlatformBillingRecord>;
  createHost(host: HostConfig, auditEvent: AuditEvent): Promise<void>;
  updateHostStatus(
    id: string,
    status: HostStatus,
    updatedAt: string,
    auditEvent: AuditEvent,
  ): Promise<HostConfig | null>;
  updateHost(
    id: string,
    input: UpdateHostInput,
    updatedAt: string,
    auditEvent: AuditEvent,
  ): Promise<HostConfig | null>;
  deleteHost(
    id: string,
    auditEvent: AuditEvent,
  ): Promise<"deleted" | "not_found" | "host_has_tenants">;
  createHostOwnerInvite(
    invite: HostOwnerInvite,
    auditEvent: AuditEvent,
  ): Promise<void>;
  getHostOwnerInvite(
    tokenHash: string,
    now: string,
  ): Promise<HostOwnerInvite | null>;
  acceptHostOwnerInvite(input: {
    tokenHash: string;
    passwordHash: string;
    now: string;
    auditEvent: AuditEvent;
  }): Promise<HostOwner | null>;
  getHostOwnerByEmail(email: string): Promise<HostOwner | null>;
  getHostOwnerById(id: string): Promise<HostOwner | null>;
  listHostStaff(hostId: string): Promise<HostStaff[]>;
  createHostStaff(input: {
    id: string;
    hostId: string;
    email: string;
    passwordHash: string;
    permissions: HostStaff["permissions"];
    active: boolean;
    createdAt: string;
  }): Promise<HostStaff>;
  getHostStaffForHost(
    staffId: string,
    hostId: string,
  ): Promise<HostStaff | null>;
  getHostStaffByEmail(hostId: string, email: string): Promise<HostStaff | null>;
  updateHostStaff(input: {
    staffId: string;
    hostId: string;
    active?: boolean;
    passwordHash?: string;
    permissions?: HostStaff["permissions"];
  }): Promise<HostStaff | null>;
  deleteHostStaff(staffId: string, hostId: string): Promise<boolean>;
  createTenantOwnerInvite(
    invite: TenantOwnerInvite,
    auditEvent: AuditEvent,
  ): Promise<void>;
  getTenantOwnerInvite(
    tokenHash: string,
    now: string,
  ): Promise<TenantOwnerInvite | null>;
  acceptTenantOwnerInvite(input: {
    tokenHash: string;
    passwordHash: string;
    now: string;
    auditEvent: AuditEvent;
  }): Promise<TenantOwner | null>;
  getTenantOwnerByEmail(email: string): Promise<TenantOwner | null>;
  getTenantOwnerByTenant(tenantId: string): Promise<TenantOwner | null>;
  getTenantOwnerForTenant(
    ownerId: string,
    tenantId: string,
  ): Promise<TenantOwner | null>;
  listTenantStaff(
    tenantId: string,
  ): Promise<Omit<TenantStaff, "passwordHash">[]>;
  createTenantStaff(input: {
    id: string;
    tenantId: string;
    hostId: string;
    email: string;
    passwordHash: string;
    permissions: TenantStaffPermission[];
    createdAt: string;
  }): Promise<TenantStaff>;
  updateTenantStaff(input: {
    staffId: string;
    tenantId: string;
    active?: boolean;
    passwordHash?: string;
    permissions?: TenantStaffPermission[];
  }): Promise<TenantStaff | null>;
  deleteTenantStaff(staffId: string, tenantId: string): Promise<boolean>;
  getTenantStaffByEmail(
    tenantId: string,
    email: string,
  ): Promise<TenantStaff | null>;
  getTenantStaffForTenant(
    staffId: string,
    tenantId: string,
  ): Promise<TenantStaff | null>;
  getCustomerAccountByEmail(
    tenantId: string,
    email: string,
  ): Promise<CustomerAccount | null>;
  getCustomerAccountForTenant(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerAccount | null>;
  createCustomerAccount(input: {
    id: string;
    tenantId: string;
    email: string;
    passwordHash: string;
    createdAt: string;
  }): Promise<CustomerAccount>;
  deleteCustomerAccount(tenantId: string, customerId: string): Promise<boolean>;
  createCustomerPasswordReset(input: {
    id: string;
    tenantId: string;
    customerId: string;
    tokenHash: string;
    expiresAt: string;
    createdAt: string;
  }): Promise<void>;
  consumeCustomerPasswordReset(input: {
    tenantId: string;
    tokenHash: string;
    passwordHash: string;
    now: string;
  }): Promise<CustomerAccount | null>;
  createProductReview(review: ProductReview): Promise<ProductReview>;
  listProductReviews(
    tenantId: string,
    productId: string,
  ): Promise<ProductReview[]>;
  createCustomerOrder(
    order: CustomerOrder,
  ): Promise<{ order: CustomerOrder; created: boolean }>;
  getCustomerOrder(
    tenantId: string,
    customerId: string,
    orderId: string,
  ): Promise<CustomerOrder | null>;
  prepareCustomerOrderPayment(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
  }): Promise<{ order: CustomerOrder; attempt: number } | null>;
  saveCustomerOrderPaymentSession(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    attempt: number;
    sessionId: string;
  }): Promise<CustomerOrder | null>;
  updateCustomerOrderPayment(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    sessionId: string;
    status: CustomerOrder["paymentStatus"];
    paymentIntentId?: string;
    refundedAmount?: number;
    refundIds?: string[];
  }): Promise<CustomerOrder | null>;
  updateCustomerOrderSync(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    status: CustomerOrder["backendSyncStatus"];
    error?: string;
  }): Promise<CustomerOrder | null>;
  updateCustomerOrderStatus(input: {
    tenantId: string;
    orderId: string;
    status: CustomerOrder["status"];
    fulfillment?: CustomerOrder["fulfillment"];
  }): Promise<CustomerOrder | null>;
  cancelCustomerCodOrder(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
  }): Promise<CustomerOrder | null>;
  listCustomerOrders(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerOrder[]>;
  listTenantOrders(tenantId: string): Promise<CustomerOrder[]>;
  listTenantCashOnDeliveryOrders(input: {
    tenantId: string;
    page: number;
    limit: number;
  }): Promise<{
    data: CustomerOrder[];
    meta: { page: number; limit: number; total: number };
  }>;
  markCustomerOrderCashOnDeliveryCollected(input: {
    tenantId: string;
    orderId: string;
    auditEvent: AuditEvent;
  }): Promise<CustomerOrder | null>;
  reserveDiscountRedemption(input: {
    tenantId: string;
    orderId: string;
    code: string;
    now: string;
  }): Promise<boolean>;
  releaseDiscountRedemption(tenantId: string, orderId: string): Promise<void>;
  commitDiscountRedemption(tenantId: string, orderId: string): Promise<void>;
  cancelDiscountRedemption(tenantId: string, orderId: string): Promise<void>;
  getTenantStoreSettings(
    tenantId: string,
    hostId: string,
    tenantName: string,
  ): Promise<TenantStoreSettings>;
  updateTenantStoreSettings(input: {
    tenantId: string;
    hostId: string;
    settings: TenantStoreSettings;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantStoreSettings | null>;
  getTenantWebhookConfig(
    tenantId: string,
    hostId: string,
  ): Promise<TenantWebhookConfig | null>;
  upsertTenantWebhookConfig(
    config: TenantWebhookConfig,
  ): Promise<TenantWebhookConfig>;
  deleteTenantWebhookConfig(tenantId: string, hostId: string): Promise<boolean>;
  createTenantWebhookDelivery(
    delivery: TenantWebhookDelivery,
  ): Promise<TenantWebhookDelivery>;
  updateTenantWebhookDelivery(
    delivery: TenantWebhookDelivery,
  ): Promise<TenantWebhookDelivery | null>;
  getTenantWebhookDelivery(
    tenantId: string,
    hostId: string,
    deliveryId: string,
  ): Promise<TenantWebhookDelivery | null>;
  listTenantWebhookDeliveries(
    tenantId: string,
    hostId: string,
    limit?: number,
  ): Promise<TenantWebhookDelivery[]>;
  getTenantRestConnection(
    tenantId: string,
    hostId: string,
  ): Promise<TenantRestDataProviderConfig | null>;
  updateTenantRestConnection(input: {
    tenantId: string;
    hostId: string;
    config: TenantRestDataProviderConfig;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRestDataProviderConfig | null>;
  getTenantDatabaseProvider(
    tenantId: string,
    hostId: string,
  ): Promise<TenantDatabaseProviderConfig | null>;
  updateTenantDatabaseProvider(input: {
    tenantId: string;
    hostId: string;
    config: TenantDatabaseProviderConfig;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantDatabaseProviderConfig | null>;
  deleteTenantDatabaseProvider(input: {
    tenantId: string;
    hostId: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<boolean>;
  getTenantStorageProvider(
    tenantId: string,
    hostId: string,
  ): Promise<TenantStorageProviderConfig | null>;
  updateTenantStorageProvider(input: {
    tenantId: string;
    hostId: string;
    config: TenantStorageProviderConfig;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantStorageProviderConfig | null>;
  deleteTenantStorageProvider(input: {
    tenantId: string;
    hostId: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<boolean>;
  listTenantsForHost(hostId: string): Promise<TenantRecord[]>;
  listTenantDomainClaims(hostId: string): Promise<TenantDomainClaim[]>;
  createTenantDomainClaim(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    verificationToken: string;
    createdAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantDomainClaim | null>;
  completeTenantDomainClaim(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    verificationToken: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRecord | null>;
  removeTenantDomainClaim(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    auditEvent: AuditEvent;
  }): Promise<boolean>;
  removeTenantDomain(input: {
    hostId: string;
    tenantId: string;
    domain: string;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRecord | null>;
  createTenantForHost(
    tenant: TenantRecord,
    auditEvent: AuditEvent,
  ): Promise<void>;
  updateTenantStatus(input: {
    hostId: string;
    tenantId: string;
    status: TenantStatus;
    updatedAt: string;
    auditEvent: AuditEvent;
  }): Promise<TenantRecord | null>;
  updateTenantDetails(
    hostId: string,
    tenantId: string,
    input: UpdateTenantInput,
    updatedAt: string,
    auditEvent: AuditEvent,
  ): Promise<TenantRecord | null>;
  deleteTenantForHost(
    hostId: string,
    tenantId: string,
    auditEvent: AuditEvent,
  ): Promise<"deleted" | "not_found">;
  putSecretRecord(record: SecretRecord): Promise<void>;
  getSecretRecord(ref: string): Promise<SecretRecord | null>;
  deleteSecretRecord(ref: string): Promise<void>;
  consumeRateLimit(input: {
    key: string;
    limit: number;
    windowMs: number;
    now: number;
  }): Promise<boolean>;
}
