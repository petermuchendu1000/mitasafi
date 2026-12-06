"use client";

import { useState, useTransition } from "react";
import { Star, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ReviewHelpfulVote } from "@/components/booking/ReviewHelpfulVote";
import { ReportReviewButton } from "@/components/booking/ReportReviewButton";
import type { PaginatedResponse } from "@/types/service-providers";
import type { ReviewWithReviewer } from "@/types/reviews";
import { fromRatingEnum } from "@/types/reviews";

// =============================================================================
// TYPES
// =============================================================================

interface ProviderReviewsListProps {
  /** The provider's UUID — used to build the API URL. */
  providerId: string;
  /** Server-rendered first page of reviews. */
  initialReviews: ReviewWithReviewer[];
  /** Total number of reviews for this provider. */
  totalReviews: number;
  /** Whether the current viewer is authenticated (for vote/report buttons). */
  isAuthenticated: boolean;
}

const pageSize = 20;

export function ProviderReviewsList(props: ProviderReviewsListProps) {
  const firstPageIds = props.initialReviews.map(({ id }) => id).join(",");
  return (
    <ReviewPages
      key={`${props.providerId}:${props.totalReviews}:${firstPageIds}`}
      {...props}
    />
  );
}

function ReviewPages({
  providerId,
  initialReviews,
  totalReviews,
  isAuthenticated,
}: ProviderReviewsListProps) {
  const [additional, setAdditional] = useState<ReviewWithReviewer[]>([]);
  const [pagination, setPagination] =
    useState<PaginatedResponse<ReviewWithReviewer>["pagination"]>();
  const [endOfResults, setEndOfResults] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [fetchError, setFetchError] = useState<string | null>(null);

  const initialIds = new Set(initialReviews.map(({ id }) => id));
  const reviews = [
    ...initialReviews,
    ...additional.filter(({ id }) => !initialIds.has(id)),
  ];
  const remaining = Math.max(0, (pagination?.total ?? totalReviews) - reviews.length);
  const hasMore = remaining > 0 && !endOfResults && (pagination?.hasMore ?? true);

  function loadMoreReviews() {
    if (isPending) return;
    setFetchError(null);

    startTransition(async () => {
      try {
        // The first API page can overlap the initial server-rendered reviews.
        const page = pagination
          ? pagination.page + 1
          : Math.floor(initialReviews.length / pageSize) + 1;
        const res = await fetch(
          `/api/services/providers/${providerId}/reviews?page=${page}&pageSize=${pageSize}&sortBy=newest`,
        );
        if (res.status === 416) {
          setEndOfResults(true);
          return;
        }
        if (!res.ok) {
          throw new Error(`Failed to load reviews (HTTP ${res.status})`);
        }

        const result = (await res.json()) as PaginatedResponse<ReviewWithReviewer>;
        setAdditional((previous) => [
          ...new Map([...previous, ...result.data].map((review) => [review.id, review])).values(),
        ]);
        setPagination(result.pagination);
      } catch (err) {
        console.error("[ProviderReviewsList] loadMoreReviews error:", err);
        setFetchError("Unable to load reviews. Please try again.");
      }
    });
  }

  if (reviews.length === 0 && !hasMore) {
    return <p className="text-sm text-gray-400 py-4">No reviews yet</p>;
  }

  return (
    <div className="space-y-6">
      {reviews.map((review) => (
        <ReviewCard
          key={review.id}
          review={review}
          isAuthenticated={isAuthenticated}
        />
      ))}

      {hasMore && (
        <button
          type="button"
          onClick={loadMoreReviews}
          disabled={isPending}
          className={cn(
            "min-h-11 text-sm font-semibold text-gray-900 underline underline-offset-4 hover:text-teal-700 transition-colors",
            isPending && "opacity-60 cursor-wait"
          )}
        >
          {isPending ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" aria-hidden="true" />
              Loading reviews…
            </span>
          ) : (
            `Load more reviews (${remaining} remaining)`
          )}
        </button>
      )}

      {fetchError && (
        <p className="text-xs text-red-600" role="alert">{fetchError}</p>
      )}
    </div>
  );
}

// =============================================================================
// REVIEW CARD (extracted sub-component)
// =============================================================================

/**
 * Single review card — identical markup to the original inline render in the
 * provider page, extracted for reuse by both the SSR list and fetched list.
 */
function ReviewCard({
  review,
  isAuthenticated,
}: {
  review: ReviewWithReviewer;
  isAuthenticated: boolean;
}) {
  const numericRating = fromRatingEnum(review.rating) ?? 0;

  return (
    <div className="pb-6 border-b border-gray-100 last:border-0 last:pb-0">
      {/* Reviewer avatar & name */}
      <div className="flex items-center gap-3 mb-2">
        <div className="w-10 h-10 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center font-medium text-sm flex-shrink-0">
          {review.reviewer?.full_name?.charAt(0) || "?"}
        </div>
        <div>
          <p className="text-sm font-medium text-gray-900">
            {review.reviewer?.full_name || "Anonymous"}
          </p>
          <p className="text-xs text-gray-400">
            {review.created_at
              ? new Date(review.created_at).toLocaleDateString("en-KE", {
                  month: "long",
                  year: "numeric",
                })
              : ""}
          </p>
        </div>
      </div>

      {/* Star rating */}
      <div className="flex items-center gap-0.5 mb-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Star
            key={i}
            className={cn(
              "w-3 h-3",
              i < numericRating
                ? "text-gray-900 fill-gray-900"
                : "text-gray-200"
            )}
          />
        ))}
      </div>

      {/* Title & body */}
      {review.title && (
        <p className="text-sm font-medium text-gray-800 mb-1">{review.title}</p>
      )}
      {review.review_text && (
        <p className="text-sm text-gray-600 leading-relaxed">{review.review_text}</p>
      )}

      {/* Provider response */}
      {review.provider_response && (
        <div className="mt-3 ml-4 pl-4 border-l-2 border-gray-200">
          <p className="text-xs font-medium text-gray-500 mb-1">Provider response</p>
          <p className="text-sm text-gray-600">{review.provider_response}</p>
        </div>
      )}

      {/* Actions: helpful vote + report */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ReviewHelpfulVote
          reviewId={review.id}
          helpfulCount={review.helpful_count}
          unhelpfulCount={review.unhelpful_count}
          currentUserVote={review.current_user_vote ?? null}
          isAuthenticated={isAuthenticated}
        />
        <ReportReviewButton
          reviewId={review.id}
          isAuthenticated={isAuthenticated}
        />
      </div>
    </div>
  );
}
