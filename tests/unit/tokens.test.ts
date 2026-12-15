import { describe, expect, it } from "vitest";
import {
  motionTokens,
  stitchBorderRadius,
  stitchColors,
  stitchFontFamily,
} from "@/styles/tokens";

describe("Stitch Design Tokens", () => {
  it("uses deep tinted charcoals for dark theme and never pure black (#000000)", () => {
    const darkValues = Object.entries(stitchColors)
      .filter(([key]) => key.startsWith("dark-"))
      .map(([, value]) => value.toUpperCase());

    expect(darkValues).not.toContain("#000000");
    expect(stitchColors["dark-background"]).toBe("#111113");
    expect(stitchColors["dark-shorts-warm-bg"]).toBe("#1B1620");
    expect(stitchColors["dark-videos-cream-bg"]).toBe("#1F1812");
  });

  it("includes exact light theme defaults and section accent tokens", () => {
    expect(stitchColors["light-background"]).toBe("#FAF9F7");
    expect(stitchColors["light-shorts-coral"]).toBe("#FF6B5E");
    expect(stitchColors["light-shorts-magenta"]).toBe("#C2255C");
    expect(stitchColors["light-videos-amber"]).toBe("#B45309");
    expect(stitchColors["light-videos-gold"]).toBe("#F5A524");
    expect(stitchColors["light-games-violet"]).toBe("#6D28D9");
    expect(stitchColors["light-games-teal"]).toBe("#0F766E");
  });

  it("defines 20px card radius and Stitch font families", () => {
    expect(stitchBorderRadius.card).toBe("20px");
    expect(stitchFontFamily.display.join(",")).toContain("Crimson Pro");
    expect(stitchFontFamily.body.join(",")).toContain("Inter");
    expect(stitchFontFamily.mono.join(",")).toContain("Source Code Pro");
  });

  it("defines shared 150 / 250 / 400ms motion durations", () => {
    expect(motionTokens.durations.fast).toBe(0.15);
    expect(motionTokens.durations.medium).toBe(0.25);
    expect(motionTokens.durations.slow).toBe(0.4);
  });
});
