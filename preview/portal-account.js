const e=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const heading=(title,copy)=>'<div class="portal-intro"><p class="eyebrow">PRIVATE PRACTICE</p><h1>'+e(title)+'</h1><p>'+e(copy)+'</p></div>';
const returnDestination=v=>v==="office"?"office":"client";
const message='<output id="portal-message" role="status"></output>';
const passwordFields='<label>New password<input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="72" required aria-describedby="password-help"></label><p class="fine" id="password-help">Use at least 12 characters. A longer, memorable passphrase works well.</p><label>Confirm new password<input type="password" name="confirmation" autocomplete="new-password" minlength="12" maxlength="72" required></label>';

export function accountPage(account={},returnTo="client"){
  const name=account.displayName||account.name||"";
  return heading("Account details","Choose how your name appears in this portal.")+'<section class="auth-panel"><form id="profile-form" data-account-form="profile"><label>Display name<input name="displayName" autocomplete="name" maxlength="80" required value="'+e(name===account.email?"":name)+'"></label><div class="account-email-detail"><span>Sign-in email</span><strong>'+e(account.email)+'</strong><p class="fine">Your name does not change your sign-in email or practice access.</p></div><button type="submit" class="primary">Save name</button>'+message+'</form><a class="office-link" href="#recover/'+returnDestination(returnTo)+'" data-account-start>Reset password</a></section>';
}

export function recoveryRequestPage({email="",emailReady=false,returnTo="client"}={}){
  return heading("Reset your password","Use the email address linked to your approved account.")+'<section class="auth-panel">'+(emailReady?'<form id="recovery-form" data-account-form="recovery"><label>Email address<input type="email" name="email" autocomplete="username" maxlength="254" required value="'+e(email)+'"></label><button type="submit" class="primary">Send recovery email</button>'+message+'</form>':'<h2>Email recovery is not available yet.</h2><p class="auth-note">The practice’s email delivery has not been activated. Your existing password still works.</p>'+message)+'<a class="office-link" href="#'+returnDestination(returnTo)+'">Return to sign in</a></section>';
}

export function invitationPage({available=false,emailReady=false,mode="existing",email=""}={}){
  if(!available)return heading("Open your invitation","Use the complete private link your attorney shared with you.")+'<section class="auth-panel"><p>An invitation is required to activate client access. Reopen that link to continue.</p><a class="office-link" href="#client">Sign in to an existing account</a>'+message+'</section>';
  return heading("Your client access","Activate the account approved for you by your attorney.")+'<section class="auth-panel"><div class="account-mode" aria-label="Account setup"><button type="button" data-account-mode="existing" aria-pressed="'+(mode==="existing")+'">I have an account</button><button type="button" data-account-mode="new" aria-pressed="'+(mode==="new")+'">Create my account</button></div>'+
    (mode==="new"&&!emailReady?'<h2>New-account email delivery is not available yet.</h2><p class="auth-note">The practice must activate email delivery before a new account can verify its address. If you already have an account, use your password to accept this invitation.</p>'+message:
    '<form id="invitation-form" data-account-form="invitation" data-mode="'+mode+'"><label>Invited email address<input name="email" type="email" autocomplete="username" maxlength="254" required value="'+e(email)+'"></label>'+(mode==="existing"?'<label>Password<input name="password" type="password" autocomplete="current-password" maxlength="512" required></label><label>Your name<input name="displayName" autocomplete="name" maxlength="80" required></label>':'<p class="auth-note">We’ll verify your email address first. You’ll then choose your own password.</p>')+'<label class="approval"><input type="checkbox" name="consent" required><span>I am activating client access for my own email address.</span></label><button type="submit" class="primary">'+(mode==="existing"?'Sign in and accept':'Verify my email')+'</button>'+message+'</form>')+'<p class="fine">Only records expressly shared with this account will appear in the client portal.</p></section>';
}

export function emailPendingPage(flow={}){
  return heading("Check your email",flow.flow==="invitation"?"Continue from the verification link to finish setting up your account.":"If the account is eligible, a recovery email will let you choose a new password.")+'<section class="auth-panel"><h2>Continue in this browser</h2><p class="auth-note">Open the link from your email in this same browser. It is private and expires after a short time.</p>'+(flow.email?'<p class="auth-email">'+e(flow.email)+'</p>':'')+'<p class="fine">If it does not arrive, check your spam folder. A new request replaces the previous browser verification flow.</p><a class="office-link" data-account-start href="'+(flow.flow==="invitation"?'#activate':'#recover/'+returnDestination(flow.returnTo))+'">Back</a>'+message+'</section>';
}

export function passwordSetupPage(flow={}){
  const invitation=flow.flow==="invitation";
  return heading(invitation?"Finish your account":"Choose a new password",invitation?"Your email is verified. Set the password you’ll use for the client portal.":"Your recovery link is verified. Choose a password for your account.")+'<section class="auth-panel"><p class="auth-email">'+e(flow.email)+'</p><form id="password-setup-form" data-account-form="password" data-flow="'+(invitation?'invitation':'recovery')+'">'+(invitation?'<label>Your name<input name="displayName" autocomplete="name" maxlength="80" required></label>':'')+passwordFields+(invitation?'<label class="approval"><input type="checkbox" name="consent" required><span>Activate client access for my verified email address.</span></label>':'')+'<button type="submit" class="primary">'+(invitation?'Activate my account':'Save new password')+'</button>'+message+'</form></section>';
}

export function invitationReadyPage(result={}){
  const date=new Date(result.expiresAt);
  const expiry=Number.isFinite(+date)?new Intl.DateTimeFormat("en-PH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Manila"}).format(date):"the stated expiry";
  return '<h2>Invitation ready</h2><p class="auth-note">Share this private link with <strong>'+e(result.email)+'</strong> through your agreed contact channel. Access stays tied to that email address.</p><p class="fine">Expires '+e(expiry)+' · Manila time. Creating the link does not send an email.</p><div class="office-button-row"><button type="button" class="primary" data-op="copy-invitation">Copy invitation</button><button type="button" class="secondary" data-op="open-invitation">Open invitation</button></div><p class="fine">The link is shown only for this invitation. Revoke it if it is no longer needed.</p>';
}
