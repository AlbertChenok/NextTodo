import { expect, test } from "vitest";
import { type Accent, nearestPreset } from "./accent";

test("the app icon following a colour of the user's own takes the preset of the nearest hue", () => {
  const accents: Accent[] = ["emerald", "cyan", "gray", "#e53935", "#ff9800", "#00a86b", "#2196f3", "#808080", "#f5f5f0"];
  // A preset is itself. Red (hue 24) is nearest pink across 0; orange (64) lime; a green of hue 161 emerald
  // (169) rather than lime (120); grays have next to no chroma.
  expect(accents.map(nearestPreset)).toEqual(["emerald", "cyan", "gray", "pink", "lime", "emerald", "blue", "gray", "gray"]);
});
