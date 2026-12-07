export type RentRowStatus = "paid" | "partial" | "upcoming" | "due" | "late";

export interface RentRow {
  leaseId: string;
  billId?: string;
  unitId: string;
  unitNumber: string;
  buildingId: string | null;
  buildingName: string | null;
  tenantId: string | null;
  tenantName: string;
  tenantPhone: string | null;
  currency: string | null;
  due: number;
  paid: number;
  creditApplied?: number;
  availableCredit?: number;
  heldCredit?: number;
  balance: number;
  status: RentRowStatus;
  daysLate: number;
  dueDate: string;
  graceEndsOn: string;
  leaseEnded: boolean;
}

export interface RentMonth {
  key: string;
  label: string;
  buildingId: string | null;
  currency: string;
  expected: number;
  collected: number;
}

export interface RentDeposit {
  buildingId: string | null;
  currency: string;
  amount: number;
}

export interface RentOverview {
  periodLabel: string;
  asOf: string;
  billingStartsOn?: string | null;
  unissuedCurrentBills?: number;
  rows: RentRow[];
  history: RentMonth[];
  properties: { id: string; name: string }[];
  deposits: RentDeposit[];
}
