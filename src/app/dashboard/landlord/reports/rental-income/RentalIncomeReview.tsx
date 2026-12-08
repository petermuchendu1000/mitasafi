import { Download } from "lucide-react";
import { z } from "zod";
import { getCachedUser } from "@/lib/cache/queries";
import { rentalIncomePath } from "@/lib/landlord/rental-income";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatRentAmount, formatRentDate } from "../../../rent/rent-display";
import { RentalIncomeReviewForm } from "./RentalIncomeReviewForm";
import styles from "./rental-income-review.module.css";

const count = z.number().int().nonnegative();
const received = z.number().finite().nonnegative();
const versions = z
  .array(
    z.object({
      id: z.string().uuid(),
      version: z.number().int().positive(),
      reviewed_at: z.string().datetime({ offset: true }),
      received,
      count,
      current: z.boolean(),
      flagged: count.optional(),
      excluded: count.optional(),
      unresolved: count.optional(),
    }),
  )
  .max(20);
const review = z.discriminatedUnion("state", [
  z.object({ state: z.literal("open") }),
  z.object({ state: z.literal("too_large"), versions }),
  z.object({
    state: z.literal("ready"),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    received,
    count,
    flagged: count,
    excluded: count,
    unresolved: count,
    versions,
  }),
]);

function reviewCounts({
  flagged = 0,
  excluded = 0,
  unresolved = 0,
}: {
  flagged?: number;
  excluded?: number;
  unresolved?: number;
}) {
  return [
    flagged ? `${flagged} to review` : null,
    excluded ? `${excluded} excluded` : null,
    unresolved ? `${unresolved} unconfirmed` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

async function readReview(month: string, property: string) {
  try {
    const { user, error } = await getCachedUser();
    if (error || !user) return null;
    const response = await createAdminClient()
      .rpc("get_landlord_erits_review", {
        p_actor_id: user.id,
        p_month: `${month}-01`,
        p_scope: property,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const parsed = review.safeParse(response.data);
    return response.error || !parsed.success ? null : parsed.data;
  } catch {
    return null;
  }
}

export async function RentalIncomeReview({
  month,
  property,
}: {
  month: string;
  property: string;
}) {
  const data = await readReview(month, property);
  if (data?.state === "open") return null;
  const saved = data?.versions ?? [];

  return (
    <section className={styles.panel} aria-labelledby="reviewed-income-title">
      <h2 id="reviewed-income-title">Reviewed worksheet</h2>
      {!data && (
        <p>Couldn’t load the reviewed worksheet. Try reloading this page.</p>
      )}
      {data?.state === "too_large" && (
        <p>This property exceeds the worksheet size limit for this month.</p>
      )}
      {data?.state === "ready" &&
        (saved.some((item) => item.current) ? (
          <p>The latest records match a saved version.</p>
        ) : (
          <>
            <p>
              Save the recorded amounts for reference when reviewing this
              property in eRITS.
            </p>
            {saved.length > 0 && (
              <p>Records have changed since the last matching review.</p>
            )}
            <p className={styles.total}>
              {formatRentAmount(data.received)} from {data.count}{" "}
              {data.count === 1 ? "record" : "records"}
            </p>
            {reviewCounts(data) && <p>{reviewCounts(data)}</p>}
            <RentalIncomeReviewForm
              key={data.revision}
              month={month}
              property={property}
              revision={data.revision}
            />
          </>
        ))}
      {saved.length > 0 && (
        <ul className={styles.versions} aria-label="Saved versions">
          {saved.map((item) => (
            <li key={item.id}>
              <div>
                <h3>Version {item.version}</h3>
                <p>
                  {formatRentAmount(item.received)} ·{" "}
                  <time dateTime={item.reviewed_at}>
                    {formatRentDate(item.reviewed_at)}
                  </time>
                </p>
                {reviewCounts(item) && <p>{reviewCounts(item)}</p>}
              </div>
              <a
                href={`${rentalIncomePath}/export?${new URLSearchParams({ revision: item.id })}`}
                className={styles.link}
              >
                <Download size={16} aria-hidden="true" /> Download
                <span className="sr-only"> version {item.version}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
