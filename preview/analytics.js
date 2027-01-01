// Built by scripts/build-nomothea.mjs. Only public analytics identifiers belong here.
(() => {
  const config = { ga4: "", posthogKey: "", posthogHost: "" }; // analytics-config

  if (window.__rullanBorromeoAnalytics) return;
  window.__rullanBorromeoAnalytics = true;

  function cleanUrl(value) {
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) ? url.origin + url.pathname : "";
    } catch {
      return "";
    }
  }

  // Portal URLs can contain invitation, recovery and matter references.
  const pageLocation = location.origin + location.pathname;
  const referrer = cleanUrl(document.referrer) ? new URL(document.referrer).origin + "/" : "";
  const privatePage = location.pathname === "/portal.html" || location.pathname === "/consultation.html";
  const pageTitle = document.title;

  function load(src, onload) {
    const script = document.createElement("script");
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = src;
    script.onerror = () => {};
    if (onload) script.onload = () => {
      try { onload(); } catch { /* Analytics must not interrupt the application. */ }
    };
    document.head.appendChild(script);
  }

  if (typeof config.ga4 === "string" && /^G-[A-Z0-9]+$/.test(config.ga4)) {
    try {
      const dataLayer = window.dataLayer = window.dataLayer || [];
      window.gtag = window.gtag || function gtag() { dataLayer.push(arguments); };
      const gtag = window.gtag;
      gtag("consent", "default", {
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
      const page = {
        page_location: pageLocation,
        page_referrer: referrer,
        page_title: pageTitle,
      };
      gtag("set", page);
      gtag("js", new Date());
      gtag("config", config.ga4, {
        ...page,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      });
      load("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(config.ga4));
    } catch { /* Analytics must not interrupt the application. */ }
  }

  if (typeof config.posthogKey === "string" && /^phc_[A-Za-z0-9_-]+$/.test(config.posthogKey) &&
      typeof config.posthogHost === "string" && config.posthogHost) {
    try {
      const host = new URL(config.posthogHost);
      if (host.protocol !== "https:" || host.username || host.password ||
          host.pathname !== "/" || host.search || host.hash) return;
      const assets = {
        "https://us.i.posthog.com": "https://us-assets.i.posthog.com",
        "https://eu.i.posthog.com": "https://eu-assets.i.posthog.com",
      };
      const assetHost = assets[host.origin] || host.origin;

      function sanitize(value) {
        if (typeof value === "string") {
          if (/^https?:\/\//i.test(value)) return cleanUrl(value);
          return value;
        }
        if (Array.isArray(value)) return value.map(sanitize);
        if (value && typeof value === "object" &&
            Object.prototype.toString.call(value) === "[object Object]") {
          const clean = {};
          for (const [key, item] of Object.entries(value)) {
            if (key === "__proto__") continue;
            clean[key] = sanitize(item);
          }
          return clean;
        }
        return value;
      }

      load(assetHost + "/static/array.js", () => {
        const posthog = window.posthog;
        if (!posthog || typeof posthog.init !== "function") return;
        posthog.init(config.posthogKey, {
          api_host: host.origin,
          disable_session_recording: true,
          mask_all_text: true,
          mask_all_element_attributes: true,
          autocapture: !privatePage,
          disable_surveys: true,
          enable_heatmaps: false,
          capture_performance: false,
          person_profiles: "identified_only",
          before_send: event => {
            try {
              if (!event) return event;
              const clean = sanitize(event);
              if (clean.properties) {
                clean.properties.$current_url = pageLocation;
                clean.properties.$referrer = referrer || "$direct";
                if ("title" in clean.properties) clean.properties.title = pageTitle;
              }
              return clean;
            } catch {
              return null;
            }
          },
        });
      });
    } catch { /* Analytics must not interrupt the application. */ }
  }
})();
