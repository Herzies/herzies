// The Lil Prince: a small traveller who has been round the universe and
// heard most of what's played in it, and lives at the back of Town now, in
// the rocket he crashed there. He carries a lute, a stick and a cymbal, and
// he's who a herzie goes to for its class.

import {
  CLASS_DEFS,
  CLASS_STAGE,
  type HerzieClass,
  needsClassChoice,
} from "./classes.js";
import { levelForStage } from "./leveling.js";

/** His name, in Town and on his panel. */
export const LIL_PRINCE_NAME = "The Lil Prince";

/** What opens his panel in Town (a card's openKey) and keys his spot on the
 * map. */
export const LIL_PRINCE_KEY = "lil_prince";

/** The longest a line of his gets, with the longest name a herzie can have:
 * they're typed out in a small speech bubble. */
export const LIL_PRINCE_LINE_MAX = 90;

/** What he has to say about each class, to a herzie who chose it. */
const CLASS_LINES: Record<HerzieClass, (name: string) => string[]> = {
  bard: (name) => [
    `Play at dusk, ${name}. Roses pretend not to listen, but they do.`,
    "A lamplighter I met hummed along to a lute. He had no time for more.",
  ],
  record_slinger: () => [
    "Your discs spin like a planet I knew. Its whole day lasted a minute.",
    "I never learned to throw one. Mine all sailed off to other stars.",
  ],
  percussionist: () => [
    "Strike early. A baobab is easy while it's small, and so is trouble.",
    "On a quiet planet, one cymbal is weather. Here it's only very loud.",
  ],
};

/** What he says to this herzie: sent off kindly until it's old enough for
 * a class, shown the three roads while it can choose, and talked to about
 * its own once it has. The first line is what he opens with: where the
 * herzie stands. */
export function lilPrinceLines(herzie: {
  name: string;
  level: number;
  stage: number;
  class?: HerzieClass | null;
}): string[] {
  const { name } = herzie;
  if (herzie.class) {
    const cls = CLASS_DEFS[herzie.class].name;
    return [
      `A ${cls}, ${name}! I've heard that played on planets far from here.`,
      `Every planet has its own ${cls}s. I'm glad this one has you.`,
      ...CLASS_LINES[herzie.class](name),
      "Grown-ups count the notes. That isn't the same as hearing them.",
      "I know a well in a desert that sings when you draw from it. You'd like it.",
      `You chose well, ${name}. The stars sound different now, don't they?`,
    ];
  }
  if (needsClassChoice(herzie)) {
    return [
      `It's time, ${name}. Three roads, and you may only walk one.`,
      `This lute mends what it sings to. A ${CLASS_DEFS.bard.name} keeps friends standing.`,
      `I carry no discs, but I've heard them fly. A ${CLASS_DEFS.record_slinger.name} never misses.`,
      `Stick and cymbal: a ${CLASS_DEFS.percussionist.name} stands in front and takes the noise.`,
      `Lute, discs, or stick and cymbal. Choose by ear, ${name}.`,
      "I never could choose, so I carry nearly all of it. Don't do as I did.",
      "A fox I know would sniff all three and pick the one that smelled of home.",
    ];
  }
  const classLevel = levelForStage(CLASS_STAGE);
  return [
    `Come back when you're level ${classLevel}, ${name}.`,
    `You're still small, ${name}. So am I, mostly. It's no bad thing.`,
    `Level ${herzie.level}? Grown-ups would ask that first. I only wanted your name.`,
    "My planet was no bigger than this rocket, and it took me years to hear it all.",
    `Listen a while longer. At level ${classLevel} your ears will know what they want.`,
    "I left a rose at home. She'd say you aren't ready, but she says that to everyone.",
    "No hurry. I once moved my chair all day to keep hold of one sunset.",
  ];
}
