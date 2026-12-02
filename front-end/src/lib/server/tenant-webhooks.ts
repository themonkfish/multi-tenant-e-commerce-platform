import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import type {
  TenantWebhookDelivery,
  TenantWebhookEvent,
} from "@/core/domain/host-portal";
import { getPlatformStore, getSecretVault } from "./platform";
import { enqueueBackgroundEvent } from "./inngest";

const MAX_WEBHOOK_ATTEMPTS = 6;

export type TenantWebhookPayload = {
  id: string;
  tenantId: string;
  event: TenantWebhookEvent;
  createdAt: string;
  data: Record<string, unknown>;
};

export function buildWebhookSignature(
  payloadJson: string,
  secret: string,
): string {
  return `sha256=${createHmac("sha256", secret)
    .update(payloadJson, "utf8")
    .digest("hex")}`;
}

export async function emitTenantWebhook(input: {
  tenantId: string;
  hostId: string;
  event: TenantWebhookEvent;
  data: Record<string, unknown>;
  queueRetries?: boolean;
}): Promise<void> {
  try {
    const store = getPlatformStore();
    if (
      typeof store.getTenantWebhookConfig !== "function" ||
      typeof store.createTenantWebhookDelivery !== "function"
    ) {
      return;
    }
    const config = await store.getTenantWebhookConfig(
      input.tenantId,
      input.hostId,
    );
    if (!config?.active || !config.events.includes(input.event)) return;

    const now = new Date().toISOString();
    const payload: TenantWebhookPayload = {
      id: randomUUID(),
      tenantId: input.tenantId,
      event: input.event,
      createdAt: now,
      data: input.data,
    };
    const delivery = await store.createTenantWebhookDelivery({
      id: randomUUID(),
      tenantId: input.tenantId,
      hostId: input.hostId,
      webhookId: config.id,
      eventType: input.event,
      payload: payload as unknown as Record<string, unknown>,
      status: "pending",
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    });

    if (input.queueRetries === false) {
      await deliverTenantWebhook({
        tenantId: input.tenantId,
        hostId: input.hostId,
        deliveryId: delivery.id,
        queueRetries: false,
      });
    } else {
      const queued = await enqueueBackgroundEvent({
        name: "webhook/delivery.requested",
        data: {
          tenantId: input.tenantId,
          hostId: input.hostId,
          deliveryId: delivery.id,
        },
      });
      if (!queued) {
        await deliverTenantWebhook({
          tenantId: input.tenantId,
          hostId: input.hostId,
          deliveryId: delivery.id,
          queueRetries: false,
        });
      }
    }
  } catch {
    // Webhooks are an asynchronous side effect and must not invalidate a checkout.
  }
}

export async function deliverTenantWebhook(input: {
  tenantId: string;
  hostId: string;
  deliveryId: string;
  queueRetries?: boolean;
}): Promise<{ ok: boolean; statusCode?: number; error?: string }> {
  const store = getPlatformStore();
  const delivery = await store.getTenantWebhookDelivery(
    input.tenantId,
    input.hostId,
    input.deliveryId,
  );
  if (!delivery) return { ok: false, error: "delivery_not_found" };
  const config = await store.getTenantWebhookConfig(
    input.tenantId,
    input.hostId,
  );
  if (!config?.active || config.id !== delivery.webhookId) {
    return { ok: false, error: "webhook_not_active" };
  }

  let secret: string;
  try {
    secret = await getSecretVault().getSecret(config.secretRef);
  } catch {
    return { ok: false, error: "webhook_secret_unavailable" };
  }

  const payloadJson = JSON.stringify(delivery.payload);
  const attempt = delivery.attempts + 1;
  const now = new Date();
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Webhook-Event": delivery.eventType,
        "X-Webhook-ID": delivery.id,
        "X-Webhook-Signature": buildWebhookSignature(payloadJson, secret),
      },
      body: payloadJson,
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      await store.updateTenantWebhookDelivery({
        ...delivery,
        status: "succeeded",
        attempts: attempt,
        lastStatusCode: response.status,
        lastError: undefined,
        nextRetryAt: undefined,
        updatedAt: now.toISOString(),
      });
      return { ok: true, statusCode: response.status };
    }

    const exhausted = attempt >= MAX_WEBHOOK_ATTEMPTS;
    const retryAt = exhausted
      ? undefined
      : new Date(
          now.getTime() +
            Math.min(60_000 * 2 ** Math.min(attempt - 1, 4), 900_000),
        );
    await store.updateTenantWebhookDelivery({
      ...delivery,
      status: "failed",
      attempts: attempt,
      lastStatusCode: response.status,
      lastError: `HTTP ${response.status}`,
      nextRetryAt: retryAt?.toISOString(),
      updatedAt: now.toISOString(),
    });
    if (!exhausted && input.queueRetries !== false) {
      await enqueueBackgroundEvent({
        name: "webhook/delivery.requested",
        data: {
          tenantId: input.tenantId,
          hostId: input.hostId,
          deliveryId: delivery.id,
        },
      });
    }
    return {
      ok: false,
      statusCode: response.status,
      error: `HTTP ${response.status}`,
    };
  } catch (error) {
    const exhausted = attempt >= MAX_WEBHOOK_ATTEMPTS;
    const retryAt = exhausted
      ? undefined
      : new Date(
          now.getTime() +
            Math.min(60_000 * 2 ** Math.min(attempt - 1, 4), 900_000),
        );
    await store.updateTenantWebhookDelivery({
      ...delivery,
      status: "failed",
      attempts: attempt,
      lastError:
        error instanceof Error ? error.message.slice(0, 500) : "Request failed",
      nextRetryAt: retryAt?.toISOString(),
      updatedAt: now.toISOString(),
    });
    if (!exhausted && input.queueRetries !== false) {
      await enqueueBackgroundEvent({
        name: "webhook/delivery.requested",
        data: {
          tenantId: input.tenantId,
          hostId: input.hostId,
          deliveryId: delivery.id,
        },
      });
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Request failed",
    };
  }
}
