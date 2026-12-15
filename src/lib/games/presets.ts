export interface CuratedGamePreset {
  id: string;
  provider: string;
  title: string;
  subtitle: string;
  url: string;
  launchMode: "external_tab";
}

export const CURATED_GAME_PRESETS: ReadonlyArray<CuratedGamePreset> = [
  {
    id: "nyt-connections",
    provider: "NYT Games",
    title: "Connections",
    subtitle: "Group sixteen words into four hidden themes.",
    url: "https://www.nytimes.com/games/connections",
    launchMode: "external_tab",
  },
  {
    id: "nyt-wordle",
    provider: "NYT Games",
    title: "Wordle",
    subtitle: "Six-guess daily five-letter puzzle.",
    url: "https://www.nytimes.com/games/wordle/index.html",
    launchMode: "external_tab",
  },
  {
    id: "poki-2048",
    provider: "Poki",
    title: "2048",
    subtitle: "Classic sliding tile puzzle on Poki.",
    url: "https://poki.com/en/g/2048",
    launchMode: "external_tab",
  },
  {
    id: "poki-sudoku",
    provider: "Poki",
    title: "Sudoku",
    subtitle: "Bounded daily logic number grid on Poki.",
    url: "https://poki.com/en/g/sudoku",
    launchMode: "external_tab",
  },
];

export const CURATED_GAME_PRESET_HOSTS: ReadonlyArray<string> = Array.from(
  new Set(
    CURATED_GAME_PRESETS.map((preset) =>
      new URL(preset.url).hostname.toLowerCase().replace(/^www\./, "")
    )
  )
);

/**
 * Returns true only for curated game preset domains whose opened tab handle
 * may be retained for automatic closing when a 10-minute session expires.
 * All custom pasted URLs return false and must open with noopener,noreferrer.
 */
export function isCuratedGameHost(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return CURATED_GAME_PRESET_HOSTS.some(
      (curatedHost) => host === curatedHost || host.endsWith(`.${curatedHost}`)
    );
  } catch {
    return false;
  }
}
