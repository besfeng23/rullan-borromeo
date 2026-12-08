import assert from "node:assert/strict";
import test from "node:test";
import { googleReference } from "../preview/ui/google-links.js";
const id = "FictionalWorkspaceId25";
test("Google links preserve Drive resource keys but drop tracking or unrecognized URL fields", () => {
  assert.deepEqual(
    googleReference(
      "https://drive.google.com/drive/u/2/folders/" +
        id +
        "?usp=sharing&resourcekey=0-123a",
    ),
    {
      kind: "folder",
      id,
      url:
        "https://drive.google.com/drive/folders/" + id + "?resourcekey=0-123a",
    },
  );
  for (const kind of ["document", "spreadsheets", "presentation"])
    assert.equal(
      googleReference(
        "https://docs.google.com/" +
          kind +
          "/d/" +
          id +
          "/edit?usp=sharing#heading=h.test",
      ).kind,
      kind,
    );
  assert.equal(
    googleReference("https://drive.google.com/file/d/" + id + "/view").kind,
    "file",
  );
});
test("Reject untrusted hosts, redirects, embedded credentials and non-file paths", () => {
  for (const value of [
    "javascript:alert(1)",
    "http://docs.google.com/document/d/" + id + "/edit",
    "https://docs.google.com.example/document/d/" + id + "/edit",
    "https://someone@docs.google.com/document/d/" + id + "/edit",
    "https://docs.google.com:444/document/d/" + id + "/edit",
    "https://drive.google.com/open?redirect=https://somewhere.example",
    "https://docs.google.com/document/d/" + id + "/edit?resourcekey=bad%0anew",
    "https://docs.google.com/document/d/" +
      id +
      "/edit?resourcekey=first&resourcekey=second",
    "https://docs.google.com/document/d/" + id + "/copy",
  ])
    assert.equal(googleReference(value), null, value);
});
