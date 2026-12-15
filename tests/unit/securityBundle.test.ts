import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("Client Bundle Security Audit", () => {
  it("never references YOUTUBE_API_KEY or SUPABASE_SERVICE_ROLE_KEY inside client components", () => {
    const srcRoot = path.resolve(__dirname, "../../src");
    const files = collectSourceFiles(srcRoot);

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      const isClientComponent = /^["']use client["'];?/m.test(content);
      if (isClientComponent) {
        expect(content, `Client file ${file} must not reference YOUTUBE_API_KEY`).not.toContain(
          "YOUTUBE_API_KEY"
        );
        expect(
          content,
          `Client file ${file} must not reference SERVICE_ROLE`
        ).not.toContain("SERVICE_ROLE");
        expect(
          content,
          `Client file ${file} must not import youtube/server`
        ).not.toContain("@/lib/youtube/server");
        expect(
          content,
          `Client file ${file} must not import security/ssrf`
        ).not.toContain("@/lib/security/ssrf");
        expect(
          content,
          `Client file ${file} must not import games/validate`
        ).not.toContain("@/lib/games/validate");
        expect(
          content,
          `Client file ${file} must not import videos/validate`
        ).not.toContain("@/lib/videos/validate");
      }
    }
  });
});
