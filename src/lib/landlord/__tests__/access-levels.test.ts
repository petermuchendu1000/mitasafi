/**
 * The access model's two couplings, and the rule that nothing is granted by
 * accident. These are warnings the landlord sees BEFORE they save, so they
 * have to be right — a wrong warning is worse than none.
 */

import {
  accessWarnings,
  choicesFor,
  describeLateFeeRule,
  effectiveStaffLevel,
  ROLE_PRESETS,
  ACCESS_MODULES,
  STAFF_ACCESS_MODULES,
} from "../settings-schema";

const allNone = () => {
  const l: Record<string, string> = {};
  for (const m of ACCESS_MODULES) l[m.key] = "none";
  return l;
};

describe("warnings", () => {
  it("warns that tenant access cannot be limited to selected blocks", () => {
    const l = { ...allNone(), access_tenant: "view" };
    expect(accessWarnings(l, false)).toEqual([
      "Tenant records require an all-properties assignment.",
    ]);
    expect(accessWarnings(l, true)).toEqual([]);
  });

  it("warns that invoices without leases show nothing", () => {
    const l = { ...allNone(), access_invoice: "all" };
    expect(accessWarnings(l, true)).toEqual([
      "Invoices and payments require at least View only for Leases.",
    ]);
    const ok = { ...l, access_lease: "view" };
    expect(accessWarnings(ok, true)).toEqual([]);
  });

  it("says plainly when a person has been granted nothing", () => {
    expect(accessWarnings(allNone(), false).join(" ")).toMatch(
      /no team permissions selected/i,
    );
  });

  it("ignores dormant permissions when determining effective access", () => {
    const l = { ...allNone(), access_report: "all" };
    expect(accessWarnings(l, true).join(" ")).toMatch(
      /no team permissions selected/i,
    );
  });
});

describe("the presets", () => {
  it("gives Maintenance Staff access to maintenance alone", () => {
    const p = ROLE_PRESETS.find((r) => r.value === "caretaker")!;
    const enforcedGrants = ACCESS_MODULES.filter(
      (m) => m.enforced && p.levels![m.key] && p.levels![m.key] !== "none",
    ).map((m) => m.key);
    expect(enforcedGrants).toEqual(["access_maintenance"]);
  });

  it("offers no choices for dormant modules", () => {
    for (const dormant of ACCESS_MODULES.filter((module) => !module.enforced)) {
      expect(choicesFor(dormant)).toEqual([]);
      expect(effectiveStaffLevel(dormant, "all")).toBe("none");
    }
  });

  it("offers editing only for properties, maintenance and leases", () => {
    const editable = STAFF_ACCESS_MODULES.filter((module) =>
      choicesFor(module).some((choice) => choice.value === "all"),
    );
    expect(editable.map((module) => module.key)).toEqual([
      "access_property",
      "access_maintenance",
      "access_lease",
    ]);
    const payments = STAFF_ACCESS_MODULES.find(
      (module) => module.key === "access_invoice",
    )!;
    expect(choicesFor(payments).map((choice) => choice.value)).toEqual([
      "view",
      "none",
    ]);
    expect(effectiveStaffLevel(payments, "all")).toBe("view");
  });

  it("pairs payment visibility with lease visibility in every preset", () => {
    for (const p of ROLE_PRESETS) {
      if (!p.levels) continue;
      if (p.levels.access_invoice !== "none") {
        expect(p.levels.access_lease).not.toBe("none");
      }
    }
  });

  it("marks every preset that grants tenants as portfolio-wide", () => {
    // Otherwise the preset would produce a configuration that shows nobody.
    for (const p of ROLE_PRESETS) {
      if (!p.levels) continue;
      if (p.levels.access_tenant !== "none") {
        expect(p.allProperties).toBe(true);
      }
    }
  });

  it("produces no warnings for any preset as shipped", () => {
    for (const p of ROLE_PRESETS) {
      if (!p.levels) continue;
      const w = accessWarnings(p.levels, p.allProperties ?? false);
      expect({ role: p.value, warnings: w }).toEqual({
        role: p.value,
        warnings: [],
      });
    }
  });

  it("offers Custom with no levels of its own", () => {
    expect(ROLE_PRESETS.find((r) => r.value === "custom")!.levels).toBeNull();
  });
});

describe("the late fee summary line", () => {
  it("describes a percentage rule the way Innago prints it", () => {
    expect(
      describeLateFeeRule({
        fee_type: "percentage",
        percentage: 10,
        amount: null,
        grace_period_days: 5,
      }),
    ).toBe("10% of the total amount with a grace period of 5 days.");
  });

  it("describes a fixed rule in shillings", () => {
    expect(
      describeLateFeeRule({
        fee_type: "fixed",
        percentage: null,
        amount: 1000,
        grace_period_days: 1,
      }),
    ).toBe("KES 1,000 with a grace period of 1 day.");
  });

  it("says 'no grace period' rather than '0 days'", () => {
    expect(
      describeLateFeeRule({
        fee_type: "daily",
        percentage: null,
        amount: 200,
        grace_period_days: 0,
      }),
    ).toBe("KES 200 per day late with no grace period.");
  });
});
