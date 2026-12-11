// Vercel invokes this for hosted builds. Local development uses npm run build.
const { VERCEL_ENV, VERCEL_TARGET_ENV } = process.env;
const requiredGatewaySettings = [
  "CALIBUGAN_DOCUMENT_GATEWAY_USER_ID",
  "CALIBUGAN_DOCUMENT_GATEWAY_EMAIL",
  "CALIBUGAN_DOCUMENT_GATEWAY_PASSWORD",
];
const mayBuild = VERCEL_ENV === "production"
  ? (!VERCEL_TARGET_ENV || VERCEL_TARGET_ENV === "production") &&
    process.env.CALIBUGAN_STAGE1_RELEASE_ACCEPTED === "true" &&
    requiredGatewaySettings.every((key) => Boolean(process.env[key]?.trim()))
  : VERCEL_TARGET_ENV !== "production" && (VERCEL_ENV === "preview" || VERCEL_ENV === "development");

switch (process.argv[2]) {
  case "ignore":
    // An ignored-build command returns zero to skip, one to continue.
    process.exitCode = mayBuild ? 1 : 0;
    break;
  case "build":
    if (!mayBuild) {
      console.error("Stage 1 deployment is on hold. Check the Vercel target and production release readiness.");
      process.exitCode = 1;
    }
    break;
  default:
    throw new Error("Expected a deployment gate mode of ignore or build.");
}
