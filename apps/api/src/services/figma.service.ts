import sharp from "sharp";
import pLimit from "p-limit";
import type { Config } from "../config.js";

export interface FigmaFrame {
  name: string;
  dataUrl: string;
}

export interface FigmaUrlParts {
  fileKey: string;
  nodeIds: string[];
}

/**
 * Accepts:
 *   https://www.figma.com/file/<key>/<slug>?node-id=1%3A2
 *   https://www.figma.com/design/<key>/<slug>?node-id=1-2
 *   https://www.figma.com/proto/<key>/<slug>?node-id=1-2
 */
export function parseFigmaUrl(url: string): FigmaUrlParts {
  const u = new URL(url);
  const m = u.pathname.match(/\/(?:file|design|proto)\/([^/]+)/);
  if (!m || !m[1]) throw new Error(`Не удалось распознать ключ Figma-файла из URL: ${url}`);
  const fileKey = m[1];
  const nodeParam = u.searchParams.get("node-id");
  const nodeIds = nodeParam ? [normalizeNodeId(decodeURIComponent(nodeParam))] : [];
  return { fileKey, nodeIds };
}

function normalizeNodeId(raw: string): string {
  // Figma URLs use "1-2" or "1:2" interchangeably; API expects "1:2".
  return raw.replace(/-/g, ":");
}

interface FetchOpts {
  config: Pick<Config, "FIGMA_TOKEN" | "FIGMA_MAX_WIDTH">;
}

interface FigmaTopFrame {
  id: string;
  name: string;
}

export async function fetchFigmaFrames(url: string, opts: FetchOpts): Promise<FigmaFrame[]> {
  const { FIGMA_TOKEN, FIGMA_MAX_WIDTH } = opts.config;
  if (!FIGMA_TOKEN) {
    throw new Error("Figma не сконфигурирован: задайте FIGMA_TOKEN.");
  }
  const { fileKey, nodeIds } = parseFigmaUrl(url);
  const headers = { "X-Figma-Token": FIGMA_TOKEN };

  const frames = nodeIds.length > 0
    ? await fetchNodesByIds(fileKey, nodeIds, headers)
    : await fetchTopLevelFrames(fileKey, headers);

  if (frames.length === 0) return [];

  // Limit to first 8 to keep prompt size sane.
  const selected = frames.slice(0, 8);
  const idsParam = selected.map((f) => f.id).join(",");

  const imgRes = await fetch(
    `https://api.figma.com/v1/images/${fileKey}?ids=${encodeURIComponent(idsParam)}&format=png&scale=2`,
    { headers },
  );
  if (!imgRes.ok) {
    throw new Error(`Figma Images API ${imgRes.status}: ${await imgRes.text()}`);
  }
  const imgData = (await imgRes.json()) as { images: Record<string, string | null> };

  const limit = pLimit(4);
  const results = await Promise.all(
    selected.map((frame) =>
      limit(async () => {
        const remoteUrl = imgData.images[frame.id];
        if (!remoteUrl) return null;
        const resp = await fetch(remoteUrl);
        if (!resp.ok) return null;
        const buf = Buffer.from(await resp.arrayBuffer());
        const resized = await sharp(buf)
          .resize({ width: FIGMA_MAX_WIDTH, withoutEnlargement: true })
          .png({ compressionLevel: 9 })
          .toBuffer();
        const dataUrl = `data:image/png;base64,${resized.toString("base64")}`;
        return { name: frame.name, dataUrl } satisfies FigmaFrame;
      }),
    ),
  );
  return results.filter((x): x is FigmaFrame => x !== null);
}

async function fetchNodesByIds(
  fileKey: string,
  nodeIds: string[],
  headers: Record<string, string>,
): Promise<FigmaTopFrame[]> {
  const res = await fetch(
    `https://api.figma.com/v1/files/${fileKey}/nodes?ids=${encodeURIComponent(nodeIds.join(","))}`,
    { headers },
  );
  if (!res.ok) throw new Error(`Figma nodes API ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    nodes: Record<string, { document?: { id: string; name: string } } | null>;
  };
  const out: FigmaTopFrame[] = [];
  for (const id of nodeIds) {
    const entry = data.nodes[id];
    const doc = entry?.document;
    if (doc) out.push({ id: doc.id, name: doc.name });
  }
  return out;
}

async function fetchTopLevelFrames(
  fileKey: string,
  headers: Record<string, string>,
): Promise<FigmaTopFrame[]> {
  const res = await fetch(`https://api.figma.com/v1/files/${fileKey}`, { headers });
  if (!res.ok) throw new Error(`Figma file API ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    document: { children: { children?: { id: string; name: string; type: string }[] }[] };
  };
  const out: FigmaTopFrame[] = [];
  for (const page of data.document.children) {
    for (const child of page.children ?? []) {
      if (child.type === "FRAME") out.push({ id: child.id, name: child.name });
    }
  }
  return out;
}
