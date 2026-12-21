"use client";

import type { ComponentType } from "react";
import { useWizard } from "./context";
import { Step1PropertyType } from "./steps/Step1PropertyType";
import { Step2Location } from "./steps/Step2Location";
import { Step3Details } from "./steps/Step3Details";
import { Step4Amenities } from "./steps/Step4Amenities";
import { Step5Photos } from "./steps/Step5Photos";
import { Step6Pricing } from "./steps/Step6Pricing";
import { Step7Review } from "./steps/Step7Review";
import { SalePricing } from "./steps/SalePricing";
import { SaleReview } from "./steps/SaleReview";
import { LandDetails } from "./steps/LandDetails";
import { LandAmenities } from "./steps/LandAmenities";

const RENTAL_STEPS: Record<number, ComponentType> = {
  1: Step1PropertyType,
  2: Step2Location,
  3: Step3Details,
  4: Step4Amenities,
  5: Step5Photos,
  6: Step6Pricing,
  7: Step7Review,
};

export function ResidentialFlowStep({ step }: { step: number }) {
  const { state } = useWizard();
  const { intent, propertyType } = state.formData;

  if (intent === "sale" && step === 6) return <SalePricing />;
  if (intent === "sale" && step === 7) return <SaleReview />;
  if (propertyType === "land" && step === 3) return <LandDetails />;
  if (propertyType === "land" && step === 4) return <LandAmenities />;

  const StepComponent = RENTAL_STEPS[step];
  return StepComponent ? <StepComponent /> : null;
}
