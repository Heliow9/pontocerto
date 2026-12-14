import { describe, expect, it, vi } from "vitest";
import { confirmBoletoCancellation } from "../apps/api/src/services/manual-boleto-payment";

const open = { status: "OPEN", providerChargeId: "123", raw: { status: "open" } };
const paid = { ...open, status: "PAID" };
const canceled = { ...open, status: "CANCELED", raw: { status: "cancelled" } };

describe("manual boleto settlement", () => {
  it("consults the provider after requesting cancellation", async () => {
    const lookup = vi.fn().mockResolvedValueOnce(open).mockResolvedValueOnce(canceled);
    const cancel = vi.fn(async () => {});
    expect(await confirmBoletoCancellation("123", lookup, cancel)).toEqual({ status: "canceled" });
    expect(cancel.mock.invocationCallOrder[0]).toBeGreaterThan(lookup.mock.invocationCallOrder[0]);
    expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(lookup.mock.invocationCallOrder[1]);
  });

  it("returns a payment found during cancellation for reconciliation", async () => {
    const lookup = vi.fn().mockResolvedValueOnce(open).mockResolvedValueOnce(paid);
    const cancel = vi.fn().mockRejectedValue(new Error("refused"));
    expect(await confirmBoletoCancellation("123", lookup, cancel)).toEqual({ status: "paid", snapshot: paid });
  });

  it("blocks the manual payment when cancellation remains unconfirmed", async () => {
    const lookup = vi.fn().mockResolvedValue(open);
    await expect(confirmBoletoCancellation("123", lookup, async () => {}))
      .rejects.toMatchObject({ code: "PROVIDER_CANCEL_NOT_CONFIRMED" });
  });

  it("accepts a Cora cancellation acknowledged before the invoice becomes unavailable", async () => {
    const lookup = vi.fn().mockResolvedValueOnce(open).mockResolvedValueOnce(null);
    expect(await confirmBoletoCancellation("123", lookup, async () => {}, true)).toEqual({ status: "canceled" });
    lookup.mockResolvedValueOnce(open).mockResolvedValueOnce(null);
    await expect(confirmBoletoCancellation("123", lookup, async () => { throw new Error("timeout"); }, true))
      .rejects.toMatchObject({ code: "PROVIDER_CANCEL_NOT_CONFIRMED" });
  });

  it("can resume after a confirmed cancellation and refuses a refunded boleto", async () => {
    const cancel = vi.fn();
    expect(await confirmBoletoCancellation("123", async () => canceled, cancel)).toEqual({ status: "canceled" });
    await expect(confirmBoletoCancellation("123", async () => ({ ...canceled, raw: { status: "refunded" } }), cancel))
      .rejects.toMatchObject({ code: "PROVIDER_CANCEL_NOT_CONFIRMED" });
    expect(cancel).not.toHaveBeenCalled();
  });
});
