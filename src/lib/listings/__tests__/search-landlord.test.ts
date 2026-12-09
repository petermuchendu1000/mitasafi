/**
 * The landlordId filter on searchListings.
 *
 * /landlords/[id] is the only caller, and it is the only thing stopping that
 * page from showing every landlord's homes under one person's name. A silent
 * regression here is a privacy bug, not a cosmetic one, so the filter is
 * pinned rather than left to the page's own end-to-end behaviour.
 */

import { searchListings } from "@/lib/listings/search";

type Call = { method: string; args: unknown[] };

/**
 * A stand-in for the PostgREST builder. Every method records itself and
 * returns the same object, so the chain can be any length and in any order;
 * awaiting it yields an empty result set.
 */
function builderSpy() {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(_target, prop) {
      if (prop === "then") {
        return (resolve: (value: unknown) => unknown) =>
          resolve({ data: [], error: null, count: 0 });
      }
      return (...args: unknown[]) => {
        calls.push({ method: String(prop), args });
        return proxy;
      };
    },
  };
  const proxy = new Proxy(builder, handler);
  return {
    calls,
    client: {
      from: (table: string) => {
        calls.push({ method: "from", args: [table] });
        return proxy;
      },
    },
  };
}

function eqCalls(calls: Call[]) {
  return calls.filter((call) => call.method === "eq");
}

describe("searchListings landlordId", () => {
  it("filters to that landlord when the id is given", async () => {
    const { calls, client } = builderSpy();

    await searchListings(
      { landlordId: "3492c11d-64eb-4a0f-b8cf-dc9a8fbb0c94" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client as any,
    );

    expect(eqCalls(calls)).toContainEqual({
      method: "eq",
      args: ["landlord_id", "3492c11d-64eb-4a0f-b8cf-dc9a8fbb0c94"],
    });
  });

  it("adds no landlord filter when the id is absent", async () => {
    const { calls, client } = builderSpy();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await searchListings({ area: "Kasarani" }, client as any);

    expect(eqCalls(calls).map((call) => call.args[0])).not.toContain(
      "landlord_id",
    );
  });

  it("adds no landlord filter for an empty id", async () => {
    const { calls, client } = builderSpy();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await searchListings({ landlordId: "" }, client as any);

    expect(eqCalls(calls).map((call) => call.args[0])).not.toContain(
      "landlord_id",
    );
  });

  it("keeps the other filters alongside it", async () => {
    const { calls, client } = builderSpy();

    await searchListings(
      { landlordId: "abc", verified: true, availableNow: true },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client as any,
    );

    const fields = eqCalls(calls).map((call) => call.args[0]);
    expect(fields).toContain("landlord_id");
    expect(fields).toContain("is_verified");
    expect(fields).toContain("available_now");
  });
});
