import "server-only";

import { fullChargeCheckout } from "./palpluss-full-charge";

export {
  collectionPaymentAmount as utilityPaymentAmount,
  collectionReceiptCode as utilityReceiptCode,
} from "./palpluss-full-charge";

export const {
  read: readUtilityCheckout,
  start: startUtilityCheckout,
  apply: applyUtilityPalplussTransaction,
  recover: recoverPalplussUtilities,
} = fullChargeCheckout("utility");
