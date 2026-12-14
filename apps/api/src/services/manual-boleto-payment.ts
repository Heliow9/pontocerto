type Snapshot = { providerChargeId: string; status: string; raw: unknown };

function state(snapshot: Snapshot | null, providerChargeId: string) {
  if (!snapshot || snapshot.providerChargeId !== providerChargeId) return "unknown";
  const raw = snapshot.raw as { status?: string; data?: { status?: string }; response?: { status?: string } } | null;
  const status = String(raw?.response?.status ?? raw?.data?.status ?? raw?.status ?? "").toLowerCase();
  if (snapshot.status === "PAID") return "paid";
  if (snapshot.status === "CANCELED" && ["canceled", "cancelled"].includes(status)) return "canceled";
  if (snapshot.status === "OPEN" && !["in_process", "authorized"].includes(status)) return "open";
  return "unknown";
}

export async function confirmBoletoCancellation<T extends Snapshot>(
  providerChargeId: string,
  lookup: () => Promise<T | null>,
  cancel: () => Promise<void>,
  acceptsMissingAfterSuccess = false,
): Promise<{ status: "canceled" } | { status: "paid"; snapshot: T }> {
  const first = await lookup();
  const initial = state(first, providerChargeId);
  if (initial === "paid" && first) return { status: "paid", snapshot: first };
  if (initial === "canceled") return { status: "canceled" };
  if (initial === "open") {
    let accepted = false;
    try {
      await cancel();
      accepted = true;
    } catch { /* Consulte o estado antes de concluir se houve cancelamento. */ }
    const current = await lookup();
    const confirmed = state(current, providerChargeId);
    if (confirmed === "paid" && current) return { status: "paid", snapshot: current };
    if (confirmed === "canceled" || (current === null && accepted && acceptsMissingAfterSuccess))
      return { status: "canceled" };
  }
  throw Object.assign(new Error(
    "O provedor não confirmou o cancelamento do boleto. Confira a situação no banco antes de tentar novamente.",
  ), { status: 409, code: "PROVIDER_CANCEL_NOT_CONFIRMED" });
}
