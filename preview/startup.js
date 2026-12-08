// Independent recovery even if the application module fails to initialize.
setTimeout(() => {
  const initial = document.getElementById("startup-initial");
  if (!initial) return;
  initial.textContent = "The application did not finish loading.";
  const link = document.createElement("a");
  link.className = "btn primary";
  link.href = location.pathname + location.search + location.hash;
  link.textContent = "Reload workspace";
  initial.after(link);
}, 15000);
