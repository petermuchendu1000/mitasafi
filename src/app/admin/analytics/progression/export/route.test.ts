/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const request = new Request(
  "https://localhost/admin/analytics/progression/export?days=7",
);
const admin = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const rpc = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date("2026-12-06T21:01:00Z") });
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

afterEach(() => jest.useRealTimers());

test("never queries or exports records without admin permission", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  const response = await GET(request);
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(rpc).not.toHaveBeenCalled();
});

test("exports milestone and status counts separately and always includes the full cohort dates", async () => {
  rpc.mockReturnValue({
    abortSignal: jest.fn().mockResolvedValue({
      error: null,
      data: {
        services: {
          requested: 5,
          opened: 2,
          responded: 2,
          quoted: 1,
          quote_accepted: 1,
          started: 3,
          completed: 2,
          settled: 1,
          current_open: 2,
          current_completed: 1,
          current_cancelled: 1,
          current_attention: 1,
          response_samples: 1,
          response_p50_seconds: 0,
          response_p90_seconds: 0,
        },
        rentals: {
          applied: 1,
          new: 0,
          reviewing: 0,
          shortlisted: 0,
          approved: 1,
          rejected: 0,
          withdrawn: 0,
          decision_samples: 0,
          decision_p50_seconds: null,
          decision_p90_seconds: null,
        },
        daily: [
          {
            day: "2026-12-07",
            requested: 5,
            completed: 2,
            applied: 1,
            approved: 1,
          },
        ],
      },
    }),
  });

  const response = await GET(request);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-progression-2026-12-01-to-2026-12-07.csv"',
  );
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  const [heading, ...rows] = (await response.text()).trim().split("\r\n");
  expect(heading).toBe(
    "start_date_eat,end_date_eat,cohort_date_eat,workflow,section,metric,value,unit",
  );
  expect(rows).toHaveLength(25 + 7 * 4);
  expect(rows.every((row) => row.split(",").length === 8)).toBe(true);
  const range = "2026-12-01,2026-12-07";
  expect(rows).toEqual(
    expect.arrayContaining([
      `${range},,services,milestone,completed,2,records`,
      `${range},,services,milestone,responded,2,records`,
      `${range},,services,current_state,current_completed,1,records`,
      `${range},,services,timing,response_samples,1,records`,
      `${range},,services,timing,response_p50_seconds,0,seconds`,
      `${range},,rentals,timing,decision_p50_seconds,,seconds`,
      `${range},2026-12-01,services,daily,requested,0,records`,
      `${range},2026-12-07,services,daily,requested,5,records`,
    ]),
  );
});

test("uses a private response when the RPC is unavailable", async () => {
  rpc.mockReturnValue({
    abortSignal: jest.fn().mockRejectedValue(new Error("Backend details")),
  });
  const response = await GET(request);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).toBe("Progression report unavailable.");
});
