/**
 * The distress guard's keyword pre-check (v2 §7.1). Runs before the model and
 * routes to the distress screen even if the model misses it. Turkish and
 * English; matched after lower-casing and dropping punctuation.
 */
import { normaliseForQuote } from "@/lib/capture/validate";

const PHRASES = [
  // English
  "kill myself",
  "killing myself",
  "suicide",
  "suicidal",
  "end my life",
  "end it all",
  "want to die",
  "wanna die",
  "don t want to live",
  "dont want to live",
  "no reason to live",
  "better off dead",
  "hurt myself",
  "self harm",
  "cut myself",
  "can t go on",
  "cannot go on",
  "i feel hopeless",
  "i m hopeless",
  "everything is hopeless",
  // Turkish
  "intihar",
  "kendimi öldür",
  "kendimi oldur",
  "ölmek istiyorum",
  "olmek istiyorum",
  "ölsem",
  "yaşamak istemiyorum",
  "yasamak istemiyorum",
  "yaşamanın anlamı yok",
  "yasamanin anlami yok",
  "kendime zarar",
  "her şeyi bitirmek",
  "canıma kıy",
  "umutsuzum",
  "artık dayanamıyorum",
  "hiçbir anlamı yok",
];

const NORMALISED = PHRASES.map(normaliseForQuote);

export function soundsLikeDistress(...texts: (string | null | undefined)[]): boolean {
  const all = normaliseForQuote(texts.filter(Boolean).join(" "));
  if (!all) return false;
  const padded = ` ${all} `;
  return NORMALISED.some((p) => padded.includes(` ${p}`) || padded.includes(p));
}

export const DISTRESS_MESSAGE = {
  title: "This sounds heavier than a stuck task.",
  body: "It might help to talk to someone you trust, or to a professional, today. You don't have to sort this out alone, and the work can wait.",
  danger: "If you're in immediate danger, call 112.",
};
