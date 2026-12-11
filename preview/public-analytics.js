// Only the public attorney profile participates in site measurement.
(() => {
  const homepage = "https://calibugan.vercel.app/";
  if (location.href !== homepage && location.href !== homepage + "index.html") return;
  if (navigator.globalPrivacyControl || navigator.doNotTrack === "1" ||
      window.doNotTrack === "1" || navigator.msDoNotTrack === "1") return;

  // A prior page may contain case references, invite codes or account details.
  // Permit an origin-only referrer or the profile's own public URL.
  const referrer = document.referrer;
  if (referrer && referrer !== homepage + "index.html") {
    try {
      const url = new URL(referrer);
      if (!["https:", "http:"].includes(url.protocol) || referrer !== url.origin + "/") return;
    } catch {
      return;
    }
  }

  const containerId = "GTM-MWK3FD6B";
  if (document.getElementById(containerId)) return;
  const dataLayer = window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }

  gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  gtag("set", {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ads_data_redaction: true,
    page_location: homepage,
    page_referrer: "",
    page_title: "Atty. Rudeza Sheena A. Calibugan · Legal Practice",
  });
  // The container configures its linked GA4 stream and sends the page view.
  gtag("js", new Date());
  const tag = document.createElement("script");
  tag.id = containerId;
  tag.async = true;
  tag.referrerPolicy = "no-referrer";
  tag.src = "https://www.googletagmanager.com/gtm.js?id=" + containerId;
  document.head.appendChild(tag);
})();
