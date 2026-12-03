import type { Metadata } from "next";
import { homeFont } from "@/components/landing/home-font";
import { WizardProvider } from "./context";
import { ServiceWizardContent } from "./ServiceWizardContent";

export const metadata: Metadata = {
  title: "Add services | MitaSafi Provider",
  robots: { index: false, follow: false },
};

export default function AddServicesPage() {
  return (
    <WizardProvider>
      <div className={homeFont.variable}>
        <ServiceWizardContent />
      </div>
    </WizardProvider>
  );
}
