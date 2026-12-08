// Optional, administrator-enabled read scopes. Existing consent and session
// boundaries remain in the parent Workspace API; no writes are introduced.
const prefix = "https://www.googleapis.com/auth/";
export function extraReadScopes(config = {}) {
  return [config.contacts ? prefix + "contacts.readonly" : "",
    config.tasks ? prefix + "tasks.readonly" : ""].filter(Boolean);
}
const array = (value) => Array.isArray(value) ? value : [];
const bounded = (value, max = 200) => typeof value === "string" ? value.slice(0, max) : "";
const listId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,250}={0,2}$/.test(value);
const day = (value) => {
  if (typeof value !== "string") return "";
  const d = new Date(value);
  return Number.isFinite(+d) ? d.toISOString().slice(0, 10) : "";
};

export function extraReadViews(config, view, get) {
  const off = (key) => Promise.resolve([key, { status: "not_enabled", items: [] }]);
  const contacts = config.contacts ? view("contacts.readonly", "contacts", async () => {
    const response = await get("https://people.googleapis.com/v1/people/me/connections", new URLSearchParams({
      pageSize: "12", personFields: "names,emailAddresses",
      fields: "connections(names(displayName),emailAddresses(value))",
    }));
    return array(response.connections).slice(0, 12).flatMap((person) => {
      const name = bounded(array(person?.names)[0]?.displayName);
      const email = bounded(array(person?.emailAddresses)[0]?.value, 254);
      return name || email ? [{ title: name || email, email, url: "https://contacts.google.com/" }] : [];
    });
  }) : off("contacts");
  const tasks = config.tasks ? view("tasks.readonly", "tasks", async () => {
    const root = "https://tasks.googleapis.com/tasks/v1/";
    const lists = await get(root + "users/@me/lists", new URLSearchParams({
      maxResults: "10", fields: "items(id,title)",
    }));
    // Bounded provider calls and projection. Task notes are never requested.
    const activeLists = array(lists.items).filter((item) => listId(item?.id)).slice(0, 4);
    const groups = await Promise.all(activeLists.map(async (list) => {
      const result = await get(root + "lists/" + encodeURIComponent(list.id) + "/tasks", new URLSearchParams({
        maxResults: "20", showCompleted: "false", showDeleted: "false", showHidden: "false",
        fields: "items(title,due,status,deleted,hidden)",
      }));
      return array(result.items).filter((task) => task && task.status === "needsAction" && !task.deleted && !task.hidden)
        .map((task) => ({ title: bounded(task.title) || "Untitled task", date: day(task.due),
          list: bounded(list.title), url: "https://calendar.google.com/calendar/u/0/r/tasks" }));
    }));
    return groups.flat().sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.title.localeCompare(b.title)).slice(0, 12);
  }) : off("tasks");
  return [contacts, tasks];
}
