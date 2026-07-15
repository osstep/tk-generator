import { describe, it, expect } from "vitest";
import { buildChangeMap, isProductFile } from "./changeMap.service.js";
import type { MrDiffFile } from "./gitlab.service.js";

function makeFile(partial: Partial<MrDiffFile> & { newPath: string }): MrDiffFile {
  return {
    oldPath: partial.oldPath ?? partial.newPath,
    newPath: partial.newPath,
    diff: partial.diff ?? "",
    newFile: partial.newFile ?? false,
    deletedFile: partial.deletedFile ?? false,
    renamedFile: partial.renamedFile ?? false,
    generatedFile: partial.generatedFile ?? false,
    tooLarge: partial.tooLarge ?? false,
  };
}

const META = { title: "MR title", description: "MR description", headSha: "abc123" };

// GitLab-style unidiff strings: only @@ hunks, no `diff --git` / `---` / `+++`.
const GREET_SOURCE = [
  "export function greet(name: string): string {",
  '  return "hi " + name;',
  "}",
].join("\n");

const GREET_DIFF = [
  "@@ -1,3 +1,3 @@",
  "-export function greet(name) {",
  '-  return "hi";',
  "-}",
  "+export function greet(name: string): string {",
  '+  return "hi " + name;',
  "+}",
].join("\n");

const ACCOUNT_SOURCE = [
  "export class Account {",
  "  balance: number = 0;",
  "  deposit(amount: number): void {",
  "    this.balance += amount;",
  "  }",
  "}",
].join("\n");

const ACCOUNT_DIFF = [
  "@@ -1,2 +1,6 @@",
  " export class Account {",
  "+  balance: number = 0;",
  "+  deposit(amount: number): void {",
  "+    this.balance += amount;",
  "+  }",
  " }",
].join("\n");

const sources: Record<string, string> = {
  "src/greet.ts": GREET_SOURCE,
  "src/account.ts": ACCOUNT_SOURCE,
  // "src/missing.ts" intentionally absent → getFileSource returns null.
};

const getFileSource = async (path: string): Promise<string | null> => sources[path] ?? null;

describe("isProductFile", () => {
  it("drops generated, too-large, lock and asset paths, keeps source", () => {
    expect(isProductFile(makeFile({ newPath: "src/app.ts" }))).toBe(true);
    expect(isProductFile(makeFile({ newPath: "src/app.ts", generatedFile: true }))).toBe(false);
    expect(isProductFile(makeFile({ newPath: "src/big.ts", tooLarge: true }))).toBe(false);
    expect(isProductFile(makeFile({ newPath: "package-lock.json" }))).toBe(false);
    expect(isProductFile(makeFile({ newPath: "pnpm-lock.yaml" }))).toBe(false);
    expect(isProductFile(makeFile({ newPath: "libs/vendor/thing.lock" }))).toBe(false);
    expect(isProductFile(makeFile({ newPath: "public/logo.svg" }))).toBe(false);
    expect(isProductFile(makeFile({ newPath: "node_modules/x/index.js" }))).toBe(false);
  });
});

describe("buildChangeMap", () => {
  it("(a) drops generated + lockfiles and reports correct stats", async () => {
    const files = [
      makeFile({ newPath: "src/app.ts", diff: GREET_DIFF }),
      makeFile({ newPath: "src/generated.ts", diff: GREET_DIFF, generatedFile: true }),
      makeFile({ newPath: "package-lock.json", diff: "@@ -1,1 +1,2 @@\n a\n+b" }),
    ];
    const map = await buildChangeMap({ meta: META, files, maxDiffChars: 60000, getFileSource });

    expect(map.stats).toEqual({ totalFiles: 3, productFiles: 1, droppedFiles: 2 });
    expect(map.files.map((f) => f.path)).toEqual(["src/app.ts"]);
    expect(map.truncated).toBe(false);
    expect(map.mr).toEqual({ title: "MR title", description: "MR description" });
  });

  it("(b) parse-diff yields merged added/removed line ranges", async () => {
    const diff = [
      "@@ -1,4 +1,6 @@",
      " context1",
      "+add1",
      "+add2",
      " context2",
      " context3",
      "+add3",
    ].join("\n");
    const files = [makeFile({ newPath: "src/util.txt", diff })];
    const map = await buildChangeMap({ meta: META, files, maxDiffChars: 60000, getFileSource });

    expect(map.files).toHaveLength(1);
    const hunk = map.files[0]!.hunks[0]!;
    expect(hunk.header).toBe("@@ -1,4 +1,6 @@");
    expect(hunk.addedLineRanges).toEqual([
      [2, 3],
      [6, 6],
    ]);
    expect(hunk.removedLineRanges).toEqual([]);
  });

  it("(c) maps a changed function and a changed field onto named symbols", async () => {
    const files = [
      makeFile({ newPath: "src/greet.ts", diff: GREET_DIFF }),
      makeFile({ newPath: "src/account.ts", diff: ACCOUNT_DIFF }),
    ];
    const map = await buildChangeMap({ meta: META, files, maxDiffChars: 60000, getFileSource });

    const greet = map.files.find((f) => f.path === "src/greet.ts")!;
    expect(greet.language).toBe("typescript");
    const fn = greet.symbols.find((s) => s.name === "greet");
    expect(fn).toBeDefined();
    expect(fn!.kind).toBe("function");
    expect(fn!.changeKind).toBe("modified");
    expect(fn!.lineRange).toEqual([1, 3]);
    expect(fn!.signature).toContain("greet");

    const account = map.files.find((f) => f.path === "src/account.ts")!;
    const field = account.symbols.find((s) => s.name === "balance");
    expect(field).toBeDefined();
    expect(field!.kind).toBe("field");
    // The method on the same class should also be captured.
    expect(account.symbols.some((s) => s.name === "deposit" && s.kind === "method")).toBe(true);
  }, 30000);

  it("(d) a file without a grammar (.md) yields no symbols and does not throw", async () => {
    const files = [
      makeFile({ newPath: "README.md", diff: "@@ -1,1 +1,2 @@\n # Title\n+New line" }),
    ];
    const map = await buildChangeMap({ meta: META, files, maxDiffChars: 60000, getFileSource });

    expect(map.files).toHaveLength(1);
    expect(map.files[0]!.language).toBe("markdown");
    expect(map.files[0]!.symbols).toEqual([]);
  });

  it("(e) getFileSource → null yields no symbols and does not throw", async () => {
    const files = [
      makeFile({
        newPath: "src/missing.ts",
        diff: "@@ -1,1 +1,2 @@\n export const x = 1;\n+export const y = 2;",
      }),
    ];
    const map = await buildChangeMap({ meta: META, files, maxDiffChars: 60000, getFileSource });

    expect(map.files).toHaveLength(1);
    expect(map.files[0]!.language).toBe("typescript");
    expect(map.files[0]!.symbols).toEqual([]);
  }, 30000);

  it("marks the map truncated when the product diff budget is exceeded", async () => {
    const files = [
      makeFile({ newPath: "src/a.ts", diff: GREET_DIFF }),
      makeFile({ newPath: "src/b.ts", diff: GREET_DIFF }),
    ];
    const map = await buildChangeMap({ meta: META, files, maxDiffChars: 1, getFileSource });

    // First product file is always emitted; the rest are cut.
    expect(map.files).toHaveLength(1);
    expect(map.truncated).toBe(true);
    expect(map.stats.productFiles).toBe(2);
  }, 30000);
});
