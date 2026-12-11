"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordDepositsPath,
  tenantDepositsPath,
} from "@/lib/landlord/lease-deposits";
import {
  landlordMoveOutPath,
  moveOutDraftScope,
  moveOutId,
  moveOutItem,
  moveOutMaxItems,
  moveOutNoteMaxLength,
  tenantMoveOutPath,
} from "@/lib/landlord/lease-move-out";
import { createAdminClient } from "@/lib/supabase/admin";

export type MoveOutPublishState = { success?: true; error?: string };

const payload = z.object({
  lease: moveOutId,
  draftScope: moveOutDraftScope,
  previous: z.union([z.literal("").transform(() => null), moveOutId]),
  held: z.number().finite().positive(),
  note: z.string().trim().max(moveOutNoteMaxLength),
  items: z.array(moveOutItem).max(moveOutMaxItems),
});

const result = z.object({
  outcome: z.enum([
    "proposed",
    "duplicate",
    "conflict",
    "changed",
    "invalid",
    "unavailable",
  ]),
  id: moveOutId.optional(),
});

const uncertain = {
  error:
    "Couldn’t confirm that this statement was shared. Refresh to check its latest status.",
};

export async function publishMoveOutStatement(
  _state: MoveOutPublishState,
  form: FormData,
): Promise<MoveOutPublishState> {
  const raw = form.getAll("statement");
  if (raw.length !== 1 || typeof raw[0] !== "string" || raw[0].length > 16_000)
    return { error: "Open the statement and review the deductions again." };

  let parsed;
  try {
    parsed = payload.safeParse(JSON.parse(raw[0]));
  } catch {
    return { error: "Open the statement and review the deductions again." };
  }
  if (!parsed.success)
    return { error: "Check the deductions and the deposit balance." };

  const { lease, draftScope, previous, held, items, note } = parsed.data;
  const cents = Math.round(held * 100);
  if (
    items.reduce((total, item) => total + Math.round(item.amount * 100), 0) >
    cents
  )
    return { error: "Deductions exceed the deposit held." };

  try {
    const [session, roles] = await Promise.all([
      getCachedUser(),
      getCachedRoles(),
    ]);
    if (
      session.error ||
      !session.user ||
      roles.error ||
      !hasRole(roles.roles, "landlord")
    )
      return { error: "Sign in as the landlord to share a statement." };

    const response = await createAdminClient()
      .rpc("publish_lease_move_out_settlement", {
        p_actor_id: session.user.id,
        p_lease_id: lease,
        p_draft_scope: draftScope,
        p_expected_held: held,
        p_items: items,
        ...(note ? { p_note: note } : {}),
        ...(previous ? { p_previous_id: previous } : {}),
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const mutation = result.safeParse(response.data);
    if (response.error || !mutation.success) return uncertain;
    switch (mutation.data.outcome) {
      case "changed":
        return {
          error:
            "The lease or deposit details changed. Refresh and review the statement again.",
        };
      case "conflict":
        return { error: "A newer statement is on record. Refresh to see it." };
      case "invalid":
        return {
          error:
            "Check the deductions and their evidence references before sharing.",
        };
      case "unavailable":
        return {
          error:
            "This lease is no longer eligible. Refresh to see its current status.",
        };
      case "proposed":
      case "duplicate":
        if (!mutation.data.id) return uncertain;
        revalidatePath(landlordMoveOutPath);
        revalidatePath(tenantMoveOutPath);
        return { success: true };
    }
  } catch {
    return uncertain;
  }
}

const deductionsResult = z.object({
  outcome: z.enum(["posted", "duplicate", "changed", "unavailable"]),
  statement_id: moveOutId.optional(),
});

export async function postMoveOutDeductions(
  _state: MoveOutPublishState,
  form: FormData,
): Promise<MoveOutPublishState> {
  const statements = form.getAll("statement");
  const statement = moveOutId.safeParse(statements[0]);
  if (statements.length !== 1 || !statement.success)
    return { error: "Refresh the agreed statement and try again." };

  const uncertain = {
    error:
      "Couldn’t confirm the deduction. Refresh to check the deposit ledger.",
  };
  try {
    const [session, roles] = await Promise.all([
      getCachedUser(),
      getCachedRoles(),
    ]);
    if (
      session.error ||
      !session.user ||
      roles.error ||
      !hasRole(roles.roles, "landlord")
    )
      return { error: "Sign in as the landlord to record these deductions." };

    const response = await createAdminClient()
      .rpc("post_lease_deposit_deductions", {
        p_actor_id: session.user.id,
        p_statement_id: statement.data,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const mutation = deductionsResult.safeParse(response.data);
    if (response.error || !mutation.success) return uncertain;
    if (mutation.data.outcome === "changed")
      return {
        error:
          "Review the current deposit and payment records before recording the deductions.",
      };
    if (mutation.data.outcome === "unavailable")
      return { error: "This move-out statement is unavailable." };
    if (mutation.data.statement_id !== statement.data) return uncertain;

    revalidatePath(landlordMoveOutPath);
    revalidatePath(tenantMoveOutPath);
    revalidatePath(landlordDepositsPath);
    revalidatePath(tenantDepositsPath);
    return { success: true };
  } catch {
    return uncertain;
  }
}
