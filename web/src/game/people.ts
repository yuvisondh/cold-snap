export const NICKNAME_MIN = 2;
export const NICKNAME_MAX = 16;

/** Refused anywhere inside a name, also with letters repeated, swapped for digits or spaced out. */
const NEVER = ["fuck", "shit", "nigger", "nigga", "faggot", "bitch", "whore", "slut", "rapist", "hitler", "wank", "pussy", "asshole", "retard"];
/** Refused only as a whole word, because they hide inside ordinary names such as Scunthorpe and Cassidy. */
const NOT_ALONE = ["cunt", "ass", "cock", "dick", "cum", "tit", "tits", "fag", "nazi", "rape", "sex", "anal", "porn", "spic", "kike", "chink", "admin", "moderator", "coldsnap", "ucalgary"];
const DIGITS: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b" };

/** Each letter may repeat, so "fuuuck" is caught; double letters must be double, so "Nigeria" is not. */
const stretched = (word: string) => word.replace(/(.)\1*/g, (run, letter: string) => (run.length > 1 ? `${letter}{2,}` : `${letter}+`));
const never = new RegExp(NEVER.map(stretched).join("|"));
const alone = new RegExp(`^(${NOT_ALONE.map(stretched).join("|")})$`);

/** The form a nickname is stored in: one way to write each letter, single spaces. */
export const cleanNickname = (text: string): string => text.normalize("NFKC").replace(/\s+/g, " ").trim();

/** What is wrong with a nickname in one plain sentence, or null when it is fine. A short, basic list: not moderation. */
export function nicknameProblem(text: string): string | null {
  const name = cleanNickname(text);
  const length = [...name].length;
  if (length < NICKNAME_MIN) return `Use at least ${NICKNAME_MIN} characters.`;
  if (length > NICKNAME_MAX) return `Use at most ${NICKNAME_MAX} characters.`;
  if (!/^[\p{L}\p{M}\p{N} _.'-]+$/u.test(name) || /\p{M}{3}/u.test(name)) return "Use only letters, numbers, spaces and . _ ' -";
  if (!/[\p{L}\p{N}]/u.test(name)) return "Use at least one letter or number.";
  const plain = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\d/g, (d) => DIGITS[d] ?? d);
  const words = [...plain.split(/[ _.'-]+/), plain.replace(/[ _.'-]/g, "")];
  if (never.test(words.at(-1)!) || words.some((word) => alone.test(word))) return "Please choose another name.";
  return null;
}

/** No 0, 1, I or O, so a code can be read aloud. 32 letters, so 5 bits each. */
const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const FRIEND_CODE = /^[2-9A-HJ-NP-Z]{8}$/;
export const MAX_FRIENDS = 50;

/** The code a player gives to friends. It follows from the secret id, but the id cannot be worked out from it. */
export async function friendCode(player: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(player)));
  return Array.from(hash.slice(0, 8), (byte) => LETTERS[byte % 32]).join("");
}
