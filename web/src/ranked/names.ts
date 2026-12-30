/**
 * Names for players. Built by us, so nobody can write anything on the big board. A first word for a mood, a metal or the
 * weather, an animal of Alberta, and a number: "Quiet Otter 42".
 *
 * Left out on purpose: words that are also people's names (Amber, Dawn, Robin, Finch, Crane), or that say something
 * unkind or something else as well (Loon, Mule, Trout, Swallow, Cougar), and pairs that sound like made-up Indigenous
 * names (Brave, Eagle, Raven).
 */
export const FIRST = ("Arctic Autumnal Breezy Bright Bubbly Calm Careful Cheerful Chilly Clever Cloudy Cobalt Cosy Crisp Curious Daring Dazzling " +
  "Early Fancy Frosty Gentle Glowing Golden Granite Happy Helpful Hopeful Icy Jolly Kind Lively Lucky Lunar Mellow Merry Mighty Nimble Northern " +
  "Patient Playful Polar Polite Prairie Quick Quiet Silver Sleepy Snowy Solar Sparkly Speedy Steady Sunny Swift Tidy Winter Wise Witty").split(" ");
export const ANIMAL = ("Avocet Badger Bison Bluebird Bobcat Bumblebee Caribou Chickadee Chipmunk Coyote Curlew Dipper Dragonfly Elk Falcon Firefly " +
  "Goldeneye Gopher Grebe Grizzly Grouse Heron Kestrel Kingfisher Ladybug Lynx Magpie Mallard Marmot Meadowlark Moose Muskrat Osprey Otter Owl " +
  "Pelican Pika Plover Porcupine Ptarmigan Puffin Salamander Salmon Sandpiper Siskin Squirrel Sturgeon Tanager Turtle Vole Walleye Warbler Waxwing Wolverine").split(" ");
/** Numbers that carry a second meaning are left out. */
const NUMBERS = Array.from({ length: 98 }, (_, i) => i + 2).filter((n) => ![13, 14, 18, 67, 69, 88].includes(n));
/** Letters, so that a line of the board can hold every name. */
const LONGEST = 18;

export const PAIRS = /* @__PURE__ */ (() => FIRST.flatMap((first) => ANIMAL.map((animal) => `${first} ${animal}`)).filter((pair) => pair.length <= LONGEST))();

/** `random` gives numbers from 0 to 1. The store says whether a name is still free. */
export function drawName(random: () => number): string {
  const pick = <T>(from: T[]): T => from[Math.floor(random() * from.length)]!;
  return `${pick(PAIRS)} ${pick(NUMBERS)}`;
}
