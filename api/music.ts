import { musicResponse } from "../src/lib/music.js";

export const config = { runtime: "edge" };

export default function handler() {
  return musicResponse(process.env.STATSFM_USER_ID);
}
