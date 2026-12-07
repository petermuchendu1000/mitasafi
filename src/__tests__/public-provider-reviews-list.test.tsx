import { act, fireEvent, render, screen } from "@testing-library/react";
import { ProviderReviewsList } from "@/components/services/ProviderReviewsList";
import type { ReviewWithReviewer } from "@/types/reviews";

jest.mock("@/components/booking/ReviewHelpfulVote", () => ({
  ReviewHelpfulVote: () => null,
}));
jest.mock("@/components/booking/ReportReviewButton", () => ({
  ReportReviewButton: () => null,
}));

const providerId = "563ad1a2-fa91-43ad-8a9a-5f544f10ca56";
const allReviews = Array.from(
  { length: 52 },
  (_, index) =>
    ({
      id: `review-${index + 1}`,
      title: `Review ${index + 1}`,
      rating: "5",
    }) as ReviewWithReviewer,
);
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

it("keeps the initial server reviews and loads later reviews past the old 50-item limit", async () => {
  const getPage = jest.fn(async (url: string) => {
    const { searchParams } = new URL(url, "https://example.test");
    const page = Number(searchParams.get("page"));
    const pageSize = Number(searchParams.get("pageSize"));
    const start = (page - 1) * pageSize;
    return {
      ok: true,
      json: async () => ({
        data: allReviews.slice(start, start + pageSize),
        pagination: {
          page,
          pageSize,
          total: allReviews.length,
          hasMore: start + pageSize < allReviews.length,
        },
      }),
    };
  });
  global.fetch = getPage as unknown as typeof fetch;
  render(
    <ProviderReviewsList
      providerId={providerId}
      initialReviews={allReviews.slice(0, 6)}
      totalReviews={allReviews.length}
      isAuthenticated
    />,
  );

  for (const remaining of [46, 32, 12]) {
    const loadMore = screen.getByRole("button", {
      name: `Load more reviews (${remaining} remaining)`,
    });
    await act(async () => fireEvent.click(loadMore));
  }

  expect(screen.getByText("Review 52")).toBeInTheDocument();
  expect(screen.getAllByText(/^Review \d+$/)).toHaveLength(52);
  expect(screen.queryByRole("button", { name: /Load more reviews/ })).toBeNull();
  expect(getPage.mock.calls).toEqual(
    [1, 2, 3].map((page) => [
      `/api/services/providers/${providerId}/reviews?page=${page}&pageSize=20&sortBy=newest`,
    ]),
  );
});
