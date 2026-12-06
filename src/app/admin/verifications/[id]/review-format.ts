const documentNames: Record<string, string> = {
  national_id: "National ID",
  selfie_with_id: "Selfie with ID",
  business_registration: "Business registration",
  kra_certificate: "KRA PIN certificate",
  professional_license: "Professional licence",
};

const dateFormatter = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function documentName(type: string): string {
  return documentNames[type] ?? "Verification document";
}

export function reviewDate(value: string): string {
  return dateFormatter.format(new Date(value));
}
