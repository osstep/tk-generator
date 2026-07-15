import { describe, it, expect } from "vitest";
import { parseMrUrl } from "./gitlab.service.js";

describe("parseMrUrl", () => {
  it("parses a nested-group URL", () => {
    expect(
      parseMrUrl("https://gitlab.example.com/group/sub/project/-/merge_requests/123"),
    ).toEqual({ projectPath: "group/sub/project", iid: 123 });
  });

  it("parses a URL with a /diffs tail", () => {
    expect(
      parseMrUrl("https://gitlab.example.com/group/project/-/merge_requests/7/diffs"),
    ).toEqual({ projectPath: "group/project", iid: 7 });
  });

  it("parses a URL with a query string after the tail", () => {
    expect(
      parseMrUrl("https://gitlab.example.com/group/project/-/merge_requests/7/diffs?tab=changes"),
    ).toEqual({ projectPath: "group/project", iid: 7 });
  });

  it("parses a URL with a trailing slash", () => {
    expect(
      parseMrUrl("https://gitlab.example.com/team/a/b/c/project/-/merge_requests/42/"),
    ).toEqual({ projectPath: "team/a/b/c/project", iid: 42 });
  });

  it("throws on a URL without a merge request segment", () => {
    expect(() => parseMrUrl("https://gitlab.example.com/group/project")).toThrow(
      /merge request/i,
    );
  });

  it("throws on a non-URL string", () => {
    expect(() => parseMrUrl("not a url")).toThrow(/merge request/i);
  });
});
