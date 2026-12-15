import type { Config } from "tailwindcss";
import {
  stitchBorderRadius,
  stitchColors,
  stitchFontFamily,
  stitchFontSize,
  stitchSpacing,
  stitchTransitionDuration,
  stitchTransitionTimingFunction,
} from "./src/styles/tokens";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: stitchColors,
      borderRadius: stitchBorderRadius,
      spacing: stitchSpacing,
      fontFamily: stitchFontFamily,
      fontSize: stitchFontSize,
      transitionDuration: stitchTransitionDuration,
      transitionTimingFunction: stitchTransitionTimingFunction,
    },
  },
  plugins: [],
};

export default config;
