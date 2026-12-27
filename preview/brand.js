// Shared firm identity configuration for white-label cleanliness.
// Unprovided legal credentials (Roll/IBP number, exact street address) remain
// empty and configurable so no unverified details are ever invented.
export const BRAND = Object.freeze({
  firmName: "Rullan-Borromeo Law",
  wordmark: "RULLAN-BORROMEO LAW",
  wordmarkPeriod: ".",
  subhead: "LEGAL PRACTICE · QUEZON CITY",
  shortSubhead: "LEGAL PRACTICE",
  monogram: "RB",
  deskKicker: "RULLAN-BORROMEO / LEGAL DESK",
  opsEyebrow: "RULLAN-BORROMEO OPERATIONS",
  managingPartner: "Geraldine Rullan-Borromeo",
  established: "2008",
  email: "info@borromeo-rullan-law.com",
  phone: "+63 917 597 0381",
  location: "Quezon City, Philippines",
  // Configurable optional credentials — populate only when verified by the firm.
  rollNumber: "",
  ibpNumber: "",
  streetAddress: "",
  practiceAreas: Object.freeze([
    "Family",
    "Property",
    "Estate",
    "Business",
    "Civil matter",
    "Criminal matter",
    "Other",
  ]),
});
