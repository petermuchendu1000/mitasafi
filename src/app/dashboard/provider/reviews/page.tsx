import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Star } from "lucide-react";
import { ReportReviewButton } from "@/components/booking/ReportReviewButton";
import { homeFont } from "@/components/landing/home-font";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import {
  getProviderReviewsWithVotes,
  getProviderReviewSummary,
} from "@/lib/services/reviews";
import type { ReviewSummary, ReviewWithReviewer } from "@/types/reviews";
import header from "../jobs/[id]/job-detail.module.css";
import list from "../jobs/jobs.module.css";
import { ReviewReply } from "./ProviderReviewsClient";
import styles from "./reviews.module.css";

const path = "/dashboard/provider/reviews";
const pageSize = 10;
const ratings = [5, 4, 3, 2, 1] as const;
const orders = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "highest", label: "Highest rated" },
  { value: "lowest", label: "Lowest rated" },
] as const;
type Order = (typeof orders)[number]["value"];
type Rating = (typeof ratings)[number];

const dimensions = [
  { key: "quality", label: "Quality of work" },
  { key: "communication", label: "Communication" },
  { key: "timeliness", label: "Timeliness" },
  { key: "professionalism", label: "Professionalism" },
  { key: "value", label: "Value for money" },
] as const;

const dateFormat = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});

function reviewsHref(order: Order, rating?: Rating, page = 1) {
  const query = new URLSearchParams();
  if (rating) query.set("rating", String(rating));
  if (order !== "newest") query.set("sort", order);
  if (page > 1) query.set("page", String(page));
  return query.size ? `${path}?${query}` : path;
}

function ScoreOverview({
  summary,
  order,
}: {
  summary: ReviewSummary;
  order: Order;
}) {
  const details = dimensions.filter(
    ({ key }) => summary.averageDimensions[key] != null,
  );
  return (
    <section className={styles.overview} aria-labelledby="rating-overview">
      <div>
        <h2 id="rating-overview">Overall rating</h2>
        <p className={styles.score}>
          <Star size={24} fill="currentColor" aria-hidden="true" />
          <strong>{summary.averageRating.toFixed(1)}</strong>
          <span>/ 5</span>
        </p>
        <p className={styles.muted}>
          {summary.totalReviews}{" "}
          {summary.totalReviews === 1 ? "review" : "reviews"}
        </p>
      </div>
      <details className={styles.details}>
        <summary>Rating breakdown</summary>
        <ul className={styles.distribution} aria-label="Reviews by star rating">
          {ratings.map((rating) => {
            const count = summary.ratingDistribution[rating];
            const percent = (count / summary.totalReviews) * 100;
            return (
              <li key={rating}>
                <Link
                  href={reviewsHref(order, rating)}
                  aria-label={`${rating} ${rating === 1 ? "star" : "stars"}, ${count} ${count === 1 ? "review" : "reviews"}`}
                >
                  <span>
                    {rating} <Star size={13} aria-hidden="true" />
                  </span>
                  <div className={styles.track} aria-hidden="true">
                    <div style={{ width: `${percent}%` }} />
                  </div>
                  <span>{count}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        {details.length > 0 && (
          <dl
            className={styles.dimensions}
            aria-label="Average detailed ratings"
          >
            {details.map(({ key, label }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{summary.averageDimensions[key]?.toFixed(1)}/5</dd>
              </div>
            ))}
          </dl>
        )}
      </details>
    </section>
  );
}

function ReviewRow({ review }: { review: ReviewWithReviewer }) {
  const reviewer = review.reviewer?.full_name?.trim() || "Customer";
  const date = review.created_at ? new Date(review.created_at) : null;
  const scores = dimensions.flatMap(({ key, label }) =>
    review[`${key}_rating`] ? [{ label, value: review[`${key}_rating`] }] : [],
  );
  const photoPrefix = `/api/services/review-photos/${encodeURIComponent(review.id)}/`;
  const photos =
    review.review_photos?.map((url) =>
      url.startsWith(photoPrefix) &&
      /^(0|[1-9]\d*)$/.test(url.slice(photoPrefix.length))
        ? url
        : null,
    ) ?? [];
  const reviewTitle = `review-${review.id}`;

  return (
    <article className={styles.review} aria-labelledby={reviewTitle}>
      <header className={styles.reviewHeader}>
        <div>
          <h3 id={reviewTitle}>{reviewer}</h3>
          <p className={styles.byline}>
            {date && Number.isFinite(date.getTime()) && (
              <time dateTime={review.created_at ?? undefined}>
                {dateFormat.format(date)}
              </time>
            )}
            {review.is_verified_booking && <span>Verified booking</span>}
          </p>
        </div>
        <p className={styles.reviewScore}>
          <Star size={16} fill="currentColor" aria-hidden="true" />
          <span>
            {review.rating}
            <span className="sr-only"> out of 5 stars</span>
          </span>
        </p>
      </header>
      {review.title && <p className={styles.reviewTitle}>{review.title}</p>}
      {review.review_text && (
        <p className={styles.text}>{review.review_text}</p>
      )}
      {(photos.length > 0 || scores.length > 0) && (
        <details className={styles.details}>
          <summary>
            {photos.length && scores.length
              ? "Ratings and photos"
              : photos.length
                ? "Review photos"
                : "Detailed ratings"}
          </summary>
          {scores.length > 0 && (
            <dl className={styles.dimensions} aria-label="Detailed ratings">
              {scores.map(({ label, value }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}/5</dd>
                </div>
              ))}
            </dl>
          )}
          {photos.length > 0 && (
            <ul className={styles.photos} aria-label="Review photos">
              {photos.map((url, index) => (
                <li key={`${url ?? "unavailable"}-${index}`}>
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open review photo ${index + 1} in a new tab`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={`Review photo ${index + 1}`}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    </a>
                  ) : (
                    <p className={styles.muted}>Photo unavailable</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {review.helpful_count > 0 && (
        <p className={styles.muted}>
          {review.helpful_count} found this helpful
        </p>
      )}
      <ReviewReply
        reviewId={review.id}
        reviewer={reviewer}
        response={review.provider_response}
        respondedAt={review.provider_responded_at}
      />
      <div className="min-w-0">
        <ReportReviewButton reviewId={review.id} isAuthenticated />
      </div>
    </article>
  );
}

export const metadata: Metadata = {
  title: "Reviews | Provider dashboard | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function ProviderReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{
    rating?: string | string[];
    sort?: string | string[];
    page?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const rating = ratings.find((value) => String(value) === query.rating);
  const order =
    orders.find(({ value }) => value === query.sort)?.value ?? "newest";
  const rawPage =
    typeof query.page === "string" && /^[1-9]\d*$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = Number.isSafeInteger(rawPage * pageSize) ? rawPage : 1;

  const { user } = await getCachedUser();
  if (!user)
    redirect(
      `/login?redirectTo=${encodeURIComponent(reviewsHref(order, rating, page))}`,
    );
  const { providerId } = await getCachedProviderId();
  if (!providerId) redirect("/dashboard");

  const [{ data: reviews, pagination, errorCode }, summary] = await Promise.all(
    [
      getProviderReviewsWithVotes(
        { providerId, page, pageSize, sortBy: order, ratingFilter: rating },
        true,
      ),
      getProviderReviewSummary(providerId),
    ],
  );
  const lastPage = Math.max(1, pagination.totalPages);
  if (errorCode === "PGRST103" && page > 1)
    redirect(reviewsHref(order, rating));
  if (!errorCode && page > lastPage)
    redirect(reviewsHref(order, rating, lastPage));

  return (
    <article
      className={`${homeFont.variable} ${header.page} ${styles.page}`}
      aria-labelledby="provider-reviews"
    >
      <header className={header.heading}>
        <Link href="/dashboard/provider" className={header.back}>
          <ArrowLeft size={17} aria-hidden="true" /> Dashboard
        </Link>
        <h1 id="provider-reviews">Reviews</h1>
      </header>
      {summary.totalReviews > 0 && (
        <ScoreOverview summary={summary} order={order} />
      )}

      <section className={styles.feedback} aria-labelledby="customer-feedback">
        <h2 id="customer-feedback">Customer feedback</h2>
        {(summary.totalReviews > 0 ||
          reviews.length > 0 ||
          rating ||
          order !== "newest") && (
          <form className={styles.filters} action={path}>
            <div>
              <label htmlFor="review-rating">Rating</label>
              <select
                id="review-rating"
                name="rating"
                defaultValue={rating ?? ""}
                key={rating ?? "all"}
              >
                <option value="">All ratings</option>
                {ratings.map((value) => (
                  <option key={value} value={value}>
                    {value} {value === 1 ? "star" : "stars"}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="review-sort">Sort by</label>
              <select
                id="review-sort"
                name="sort"
                defaultValue={order}
                key={order}
              >
                {orders.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className={styles.secondary}>
              Apply
            </button>
          </form>
        )}
        {errorCode ? (
          <div className={styles.empty}>
            <h3>We couldn’t load your reviews</h3>
            <a className={list.action} href={reviewsHref(order, rating, page)}>
              Reload reviews
            </a>
          </div>
        ) : reviews.length ? (
          reviews.map((review) => <ReviewRow key={review.id} review={review} />)
        ) : (
          <div className={styles.empty}>
            <h3>{rating ? `No ${rating}-star reviews` : "No reviews yet"}</h3>
            {rating ? (
              <Link className={list.action} href={reviewsHref(order)}>
                View all ratings
              </Link>
            ) : (
              <p>
                Customer feedback will appear here after a completed job is
                rated.
              </p>
            )}
          </div>
        )}

        {!errorCode && pagination.totalPages > 1 && (
          <nav className={list.pagination} aria-label="Review pages">
            {page > 1 && (
              <Link
                href={reviewsHref(order, rating, page - 1)}
                className={list.previous}
                rel="prev"
              >
                <ChevronLeft size={16} aria-hidden="true" /> Previous
              </Link>
            )}
            <span>
              Page {page} of {lastPage}
            </span>
            {pagination.hasMore && (
              <Link
                href={reviewsHref(order, rating, page + 1)}
                className={list.next}
                rel="next"
              >
                Next <ChevronRight size={16} aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </section>
    </article>
  );
}
