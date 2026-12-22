const escape = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const identifier = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxRawQrLength = 1024 * 1024;
// The provider's ASCII SVG can expand to three URI characters per source
// character. Keep the encoded form bounded too, including its MIME prefix.
const maxQrDataUriLength = maxRawQrLength * 3 + 64;

// Enrollment material stays in this page's memory and DOM. It is never a link,
// a request to an image service, browser storage, or an automatically copied key.
export function normalizeMfaEnrollment(value) {
  if (!value || !identifier.test(value.factorId || "") || typeof value.secret !== "string" ||
      !/^[A-Z2-7]{16,256}={0,6}$/i.test(value.secret) || typeof value.qrCode !== "string" || value.qrCode.length > maxQrDataUriLength)
    throw Error("Authenticator setup was incomplete. Cancel and sign in again to restart safely.");
  let qrCode = value.qrCode;
  // GoTrue's SVG encoder includes an XML declaration and generator comment.
  // Match its complete image envelope, keeping it inside a non-executable img.
  if (qrCode.length <= maxRawQrLength && /^\s*(?:<\?xml\b[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(qrCode))
    qrCode = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qrCode);
  if (!/^data:image\/svg\+xml(?:;(?:charset=)?utf-8)?(?:;base64)?,/i.test(qrCode))
    throw Error("Authenticator setup was incomplete. Cancel and sign in again to restart safely.");
  return { factorId: value.factorId, secret: value.secret.toUpperCase(), qrCode };
}

export function mfaCode(value) {
  const code = String(value ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) throw Error("Enter the six-digit code from your authenticator app.");
  return code;
}

const codeInput = '<label for="mfa-code">Authenticator code<input id="mfa-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required aria-describedby="mfa-code-help" placeholder="000000"></label><p id="mfa-code-help" class="mfa-hint">Use the current six-digit code shown for Rullan-Borromeo Law in your authenticator app.</p>';
const help = '<details class="mfa-help"><summary>Can’t access your authenticator?</summary><p>If another authenticator is listed, use that device. Otherwise, contact the practice through a channel you already trust so your identity can be checked. Your records stay locked during recovery. Resetting your password does not remove this verification.</p></details>';
const cancel = '<button type="button" class="text-button mfa-cancel" data-mfa-action="cancel">Cancel and sign out</button>';
const status = '<output id="portal-message" role="status" aria-live="polite"></output>';

export function mfaPage(state, { enrollment = null, selectedFactor = "", enrollmentBlocked = false } = {}) {
  const factors = Array.isArray(state?.mfa?.factors) ? state.mfa.factors.filter(factor => identifier.test(factor?.id || "")) : [];
  if (state?.state !== "mfa_required" || !["enroll", "challenge"].includes(state?.mfa?.stage) ||
      typeof state?.account?.email !== "string" || !state.account.email ||
      state.mfa.stage === "challenge" && factors.length === 0)
    throw Error("Your authenticator step could not be verified. Cancel and sign in again.");
  const challenge = state.mfa.stage === "challenge";
  const proof = ["recovery", "invitation"].includes(state.flow);
  if(proof && !challenge)throw Error("Your email verification requires an existing authenticator. Reopen the verification flow.");
  const title = proof ? "Confirm your authenticator" : challenge ? "Verify your sign-in" : "Protect your account";
  const description = proof ? (state.flow === "recovery" ? "Verify the authenticator already linked to this account before choosing a new password." : "Verify the authenticator already linked to this account before completing client access.") : challenge ? "Enter a code from your authenticator to open your private workspace." : "Set up an authenticator to continue. This extra step protects every attorney and client account.";
  const heading = '<div class="portal-intro mfa-intro"><p class="eyebrow">TWO-STEP VERIFICATION</p><h1 tabindex="-1" id="mfa-heading">' + title + '</h1><p>' + description + '</p></div>';
  const identity = state?.account?.email ? '<p class="mfa-identity">' + escape(state.account.email) + '</p>' : "";
  if (challenge) {
    const chosen = factors.some(factor => factor.id === selectedFactor) ? selectedFactor : factors[0].id;
    const picker = factors.length > 1 ? '<label for="mfa-factor">Authenticator<select id="mfa-factor" name="factorId">' + factors.map((factor, index) => '<option value="' + escape(factor.id) + '"' + (factor.id === chosen ? ' selected' : '') + '>' + escape(factor.friendlyName || "Authenticator " + (index + 1)) + '</option>').join("") + '</select></label>' : '<input name="factorId" type="hidden" value="' + escape(chosen) + '">';
    return heading + '<section class="auth-panel mfa-panel mfa-challenge" aria-labelledby="mfa-heading">' + identity + '<form id="mfa-form" data-mfa-form="verify"' + (proof ? ' data-mfa-context="proof"' : '') + '>' + picker + codeInput + '<button class="primary" type="submit">Verify and continue</button>' + status + '</form>' + help + cancel + '</section>';
  }
  if (!enrollment) {
    const restart = identifier.test(state.mfa.pendingFactorId || "");
    return heading + '<section class="auth-panel mfa-panel mfa-start" aria-labelledby="mfa-heading">' + identity + '<h2>' + (enrollmentBlocked ? 'Setup is paused' : restart ? 'Continue with a new setup key' : 'Keep an authenticator ready') + '</h2><p class="mfa-copy">' + (enrollmentBlocked ? 'Your account has reached the limit for authenticator setup attempts. Contact the practice through a channel you already trust for help. Your records remain locked.' : restart ? 'This page no longer has your private setup key. Start again to get a new QR code, then confirm the new entry in your authenticator.' : 'Use an authenticator app on a device you control. You’ll add Rullan-Borromeo Law, then enter a code to confirm it works.') + '</p>' + (enrollmentBlocked ? '' : '<p class="mfa-hint">If you’re using the same device for both apps, you can enter a setup key instead of scanning a QR code.</p><button class="primary" type="button" data-mfa-action="enroll">' + (restart ? 'Start again' : 'Set up authenticator') + '</button>') + status + cancel + '</section>';
  }
  const setup = normalizeMfaEnrollment(enrollment);
  return heading + '<section class="auth-panel mfa-panel mfa-enrollment" aria-labelledby="mfa-heading">' + identity + '<div class="mfa-setup-grid"><section class="mfa-add" aria-labelledby="mfa-add-title"><p class="mfa-step">01 · ADD RULLAN-BORROMEO LAW</p><h2 id="mfa-add-title">Scan with your authenticator</h2><p class="mfa-copy">Open your authenticator app, choose to add an account, and scan this code.</p><div class="mfa-qr"><img src="' + escape(setup.qrCode) + '" width="208" height="208" alt="Private authenticator setup QR code"></div><details class="mfa-manual"><summary>Can’t scan? Use a setup key</summary><p>Add an account manually, choose a time-based code, and enter this key.</p><code class="mfa-secret" aria-label="Private authenticator setup key">' + escape(setup.secret) + '</code><p class="mfa-hint">Keep this key private. It can generate your sign-in codes.</p></details></section><section class="mfa-confirm" aria-labelledby="mfa-confirm-title"><p class="mfa-step">02 · CONFIRM IT WORKS</p><h2 id="mfa-confirm-title">Enter your first code</h2><p class="mfa-copy">Your account is protected once the code is verified.</p><form id="mfa-form" data-mfa-form="verify"><input name="factorId" type="hidden" value="' + escape(setup.factorId) + '">' + codeInput + '<button class="primary" type="submit">Confirm authenticator</button>' + status + '</form><p class="mfa-hint mfa-device-note">Keep the authenticator entry. You’ll use it each time you sign in.</p></section></div>' + cancel + '</section>';
}
