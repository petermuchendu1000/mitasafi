import "server-only";

import { fullChargeCheckout } from "./palpluss-full-charge";

export const {
  read: readDepositCheckout,
  start: startDepositCheckout,
  apply: applyDepositPalplussTransaction,
  recover: recoverPalplussDeposits,
} = fullChargeCheckout("deposit");
