import { afterEach, describe, expect, it, vi } from "vitest";

const { verifyPhonePeCallback } = vi.hoisted(() => ({
  verifyPhonePeCallback: vi.fn(),
}));

vi.mock("@/lib/server/phonepe-payments", () => ({
  verifyPhonePeCallback,
}));

import { POST } from "./route";

describe("POST /api/webhooks/phonepe", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects invalid JSON callbacks", async () => {
    const response = await POST(
      new Request("https://store.example.com/api/webhooks/phonepe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-verify": "test###1",
        },
        body: "{invalid",
      }),
    );

    expect(response.status).toBe(400);
    expect(verifyPhonePeCallback).not.toHaveBeenCalled();
  });

  it("rejects malformed base64 wrapped callbacks", async () => {
    const response = await POST(
      new Request("https://store.example.com/api/webhooks/phonepe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-verify": "test###1",
        },
        body: JSON.stringify({ response: "***" }),
      }),
    );

    expect(response.status).toBe(400);
  });
});
