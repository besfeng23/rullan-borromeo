// Validate and normalize references without visiting them or reading Google metadata.
const idPart = "[A-Za-z0-9_-]{10,180}";
const editor = new RegExp(
  "^/(document|spreadsheets|presentation)(?:/u/[0-9]+)?/d/(" +
    idPart +
    ")(?:/(?:edit|view|preview))?/?$",
);
const driveFile = new RegExp(
  "^/file(?:/u/[0-9]+)?/d/(" + idPart + ")(?:/(?:view|preview|edit))?/?$",
);
const driveFolder = new RegExp(
  "^/drive(?:/u/[0-9]+)?/folders/(" + idPart + ")/?$",
);
export const workspaceKind = {
  document: "Google Docs",
  spreadsheets: "Google Sheets",
  presentation: "Google Slides",
  file: "Google Drive file",
  folder: "Google Drive folder",
};
export function googleReference(input) {
  if (
    typeof input !== "string" ||
    input.length > 1600 ||
    !/^https:\/\//i.test(input.trim()) ||
    /[\u0000-\u001f\\]/.test(input)
  )
    return null;
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return null;
  let kind, id, path;
  if (url.hostname === "docs.google.com") {
    const m = url.pathname.match(editor);
    if (!m) return null;
    [, kind, id] = m;
    path = "/" + kind + "/d/" + id + "/edit";
  } else if (url.hostname === "drive.google.com") {
    let m = url.pathname.match(driveFolder);
    if (m) {
      kind = "folder";
      id = m[1];
      path = "/drive/folders/" + id;
    } else {
      m = url.pathname.match(driveFile);
      if (!m) return null;
      kind = "file";
      id = m[1];
      path = "/file/d/" + id + "/view";
    }
  } else return null;
  const keys = url.searchParams.getAll("resourcekey");
  if (
    keys.length > 1 ||
    (keys.length && !/^[A-Za-z0-9_-]{1,200}$/.test(keys[0]))
  )
    return null;
  return {
    kind,
    id,
    url:
      "https://" +
      url.hostname +
      path +
      (keys.length ? "?resourcekey=" + keys[0] : ""),
  };
}
