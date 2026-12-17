import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockAdmin,
  fakeRequest,
  responseJson,
} from "@/__tests__/helpers";

vi.mock("@/lib/auth", () => ({
  authenticateRequest: vi.fn(),
  isAuthError: (r: unknown) => r instanceof Response,
}));

vi.mock("@/lib/supabase-admin", () => ({
  createAdminClient: vi.fn(),
}));

import { authenticateRequest } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase-admin";
import { POST } from "./route";

const mockAuth = vi.mocked(authenticateRequest);
const mockAdmin = vi.mocked(createAdminClient);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/friends/decline", () => {
  it("returns 404 when the request is not addressed to the caller", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-1" });
    mockAdmin.mockReturnValue(
      createMockAdmin({
        friend_requests: {
          data: { id: "req-1", to_user_id: "other", status: "pending" },
        },
      }) as never,
    );
    const res = await POST(fakeRequest({ requestId: "req-1" }));
    expect(res.status).toBe(404);
  });

  it("declines a pending incoming request", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-1" });
    const admin = createMockAdmin({
      friend_requests: {
        data: { id: "req-1", to_user_id: "user-1", status: "pending" },
      },
    });
    mockAdmin.mockReturnValue(admin as never);

    const res = await POST(fakeRequest({ requestId: "req-1" }));
    expect(res.status).toBe(200);
    const body = (await responseJson(res)) as { ok: boolean };
    expect(body.ok).toBe(true);
    expect(admin._updateFn).toHaveBeenCalledWith(
      expect.objectContaining({ status: "declined" }),
    );
  });
});
