/**
 * Where the room lives. The publishable key is meant to ship to browsers:
 * row level security lets it read words and log attempts, nothing more.
 * Override any of these with the NEXT_PUBLIC_* variables to point the app at
 * another backend or home.
 */
export const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://sgxyzknsmtxfpbdzctha.supabase.co";

export const SUPABASE_PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_wF_LMq8N7seNFTMXRRx1FA_7ZBkq7iw";

export const HOME_ID = process.env.NEXT_PUBLIC_HOME_ID || "demo-home";

/** The Realtime channel the glasses, this page and the voice bridge share. */
export const ROOM_TOPIC = `home:${HOME_ID}`;

/** Objects a family member or therapist has tagged in the demo kitchen. */
export const TAGGED_OBJECTS = [
  "kettle",
  "mug",
  "toaster",
  "spoon",
  "scissors",
  "chair",
  "lamp",
  "fork",
  "plate",
  "bowl",
] as const;

/** Five words is a comfortable session; the backend accepts up to twelve. */
export const MAX_WORDS = 5;
