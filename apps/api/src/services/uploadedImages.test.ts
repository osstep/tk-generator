import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { GenerateRequestSchema } from "@tk/shared";
import { framesFromUploadedImages } from "./figma.service.js";

async function makePngDataUrl(width: number, color = "#3366ff"): Promise<string> {
  const buf = await sharp({
    create: { width, height: width, channels: 3, background: color },
  })
    .png()
    .toBuffer();
  return `data:image/png;base64,${buf.toString("base64")}`;
}

describe("GenerateRequestSchema — jira url|text refine", () => {
  it("rejects when neither jiraUrl nor jiraText is provided", () => {
    const res = GenerateRequestSchema.safeParse({});
    expect(res.success).toBe(false);
  });

  it("accepts a jiraUrl alone", () => {
    const res = GenerateRequestSchema.safeParse({
      jiraUrl: "https://jira.example.com/browse/AB-1",
    });
    expect(res.success).toBe(true);
  });

  it("accepts pasted jiraText alone (no URL)", () => {
    const res = GenerateRequestSchema.safeParse({ jiraText: "Сделать форму." });
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.jiraUrl).toBeUndefined();
  });

  it("accepts uploaded figmaImages and rejects a non-image dataUrl", () => {
    const ok = GenerateRequestSchema.safeParse({
      jiraText: "x",
      figmaImages: [{ name: "a.png", dataUrl: "data:image/png;base64,AAAA" }],
    });
    expect(ok.success).toBe(true);

    const bad = GenerateRequestSchema.safeParse({
      jiraText: "x",
      figmaImages: [{ name: "a.txt", dataUrl: "data:text/plain;base64,AAAA" }],
    });
    expect(bad.success).toBe(false);
  });
});

describe("framesFromUploadedImages", () => {
  it("resizes wide images down to maxWidth and keeps the name", async () => {
    const dataUrl = await makePngDataUrl(400);
    const frames = await framesFromUploadedImages(
      [{ name: "mockup.png", dataUrl }],
      100,
    );
    expect(frames).toHaveLength(1);
    expect(frames[0]!.name).toBe("mockup.png");
    expect(frames[0]!.dataUrl.startsWith("data:image/png;base64,")).toBe(true);

    const b64 = frames[0]!.dataUrl.split(",")[1]!;
    const meta = await sharp(Buffer.from(b64, "base64")).metadata();
    expect(meta.width).toBe(100);
  });

  it("drops entries whose dataUrl is not a base64 image", async () => {
    const frames = await framesFromUploadedImages(
      [{ name: "bad", dataUrl: "not-a-data-url" }],
      100,
    );
    expect(frames).toHaveLength(0);
  });

  it("caps the number of processed images at 8", async () => {
    const dataUrl = await makePngDataUrl(20);
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `m${i}.png`, dataUrl }));
    const frames = await framesFromUploadedImages(many, 20);
    expect(frames).toHaveLength(8);
  });
});
