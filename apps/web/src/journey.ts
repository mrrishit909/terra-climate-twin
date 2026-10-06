// View states as a deterministic machine (packages/motion). The store asks which view follows an event; the scene animates
// toward that view's camera and layer targets. Reduced motion changes how fast, never where.
import { transition, type MachineDef } from "@terra/motion";
import { STORIES } from "@terra/domain";

export type View = "intro0" | "intro1" | "intro2" | "intro3" | "intro4" | "explore" | "region";
export type JourneyEvent = { type: "CHAPTER"; n: number } | { type: "ENTER" } | { type: "SELECT_CITY" } | { type: "BACK" };

const intro = (n: number): View => (["intro0", "intro1", "intro2", "intro3", "intro4"] as const)[Math.max(0, Math.min(4, n))];
const introOn = { on: { CHAPTER: (e: { n: number }) => intro(e.n), ENTER: "explore" as View, SELECT_CITY: "region" as View } };
export const journey: MachineDef<View, JourneyEvent> = {
  initial: "intro0",
  states: {
    intro0: introOn, intro1: introOn, intro2: introOn, intro3: introOn, intro4: introOn,
    explore: { on: { SELECT_CITY: "region", CHAPTER: (e) => intro(e.n) } },
    region: { on: { SELECT_CITY: "region", BACK: "explore" } },
  },
};
export const next = (v: View, e: JourneyEvent) => transition(journey, v, e);
export const isIntro = (v: View) => v.startsWith("intro");

/** What each scroll chapter shows (from the authored story): the layer the globe morphs to, the flow drawn on top, the year. */
export const CHAPTERS = STORIES["from-orbit"].chapters;
