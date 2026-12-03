"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useWizard } from "./context";
import { WIZARD_STEPS, TOTAL_STEPS } from "./types";
import {
  Step1Category,
  Step2Services,
  Step3Pricing,
  Step4ServiceAreas,
  Step5DescriptionImages,
  Step6Review,
} from "./steps";
import { addProviderServices } from "../actions";
import styles from "./wizard.module.css";

const servicesPath = "/dashboard/provider/services";
const stepContent = [
  Step1Category,
  Step2Services,
  Step3Pricing,
  Step4ServiceAreas,
];

export function ServiceWizardContent() {
  const router = useRouter();
  const { state, nextStep, prevStep, goToStep, canProceed } = useWizard();
  const { currentStep, formData } = state;
  const [isPending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [saveError, setSaveError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(currentStep);
  const lastStep = currentStep === TOTAL_STEPS;
  const step = WIZARD_STEPS[currentStep - 1];
  const StepContent = stepContent[currentStep - 1];
  const busy = isPending || uploading;

  useEffect(() => {
    if (previousStep.current === currentStep) return;
    previousStep.current = currentStep;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [currentStep]);

  function continueWizard() {
    if (busy || !canProceed()) return;
    if (!lastStep) {
      nextStep();
      return;
    }

    setSaveError("");
    startTransition(async () => {
      try {
        const result = await addProviderServices({
          services: formData.selectedServices.map((service) => ({
            serviceId: service.serviceId,
            customPrice: service.customPrice,
            priceType: service.priceType,
            description: service.description,
            experienceYears: service.experienceYears,
            imageUrls:
              formData.serviceImages?.[service.serviceId]?.imageUrls || [],
          })),
          serviceAreas: { bulk: formData.serviceAreas?.bulk },
        });
        if (result.success) {
          router.push(servicesPath);
          return;
        }
        if (result.data?.servicesSaved) {
          setSaveError(
            "Your services were saved, but we couldn’t save the areas. Try again to finish.",
          );
          return;
        }
      } catch {
        // Keep the current selections available for another attempt.
      }
      setSaveError(
        "We couldn’t save your services. Your selections are still here. Try again.",
      );
    });
  }

  return (
    <article className={styles.page} aria-labelledby="add-services">
      <header>
        <Link className={styles.backLink} href={servicesPath}>
          <ArrowLeft size={16} aria-hidden="true" /> My services
        </Link>
        <h1 id="add-services">Add services</h1>
        <ol className={styles.progress} aria-label="Listing progress">
          {WIZARD_STEPS.map(({ id, shortTitle }) => (
            <li
              key={id}
              aria-current={id === currentStep ? "step" : undefined}
              data-complete={id <= currentStep}
            >
              <span>{shortTitle}</span>
            </li>
          ))}
        </ol>
      </header>

      <section
        className={styles.step}
        key={currentStep}
        aria-labelledby="wizard-step"
      >
        <p className={styles.stepCount}>
          Step {currentStep} of {TOTAL_STEPS}
        </p>
        <h2 id="wizard-step" tabIndex={-1} ref={heading}>
          {step.title}
        </h2>
        <p className={styles.intro}>{step.description}</p>

        {StepContent && <StepContent />}
        {currentStep === 5 && <Step5DescriptionImages onBusy={setUploading} />}
        {lastStep && <Step6Review onEdit={goToStep} disabled={busy} />}
      </section>

      {saveError && lastStep && (
        <p role="alert" className={styles.error}>
          {saveError}
        </p>
      )}
      <footer className={styles.footer}>
        <div>
          {currentStep > 1 && (
            <button
              className={styles.secondary}
              type="button"
              disabled={busy}
              onClick={() => {
                setSaveError("");
                prevStep();
              }}
            >
              <ArrowLeft size={17} aria-hidden="true" /> Back
            </button>
          )}
          <button
            className={`${styles.primary} action-primary`}
            type="button"
            disabled={busy || !canProceed()}
            onClick={continueWizard}
          >
            {isPending
              ? "Saving…"
              : uploading
                ? "Uploading…"
                : lastStep
                  ? "Add services"
                  : "Continue"}
            {!busy && <ArrowRight size={17} aria-hidden="true" />}
          </button>
        </div>
      </footer>
    </article>
  );
}
