import { createInquiryHandler } from "./public-inquiry.mjs";
import { createRullanBorromeoInquiry } from "../app/public-inquiry.mjs";

export default createInquiryHandler({ service: createRullanBorromeoInquiry });
