/**
 * The public statements about what the app shows, kept in one file.
 * /privacy states the display condition from here; /connect says the same
 * in its own words (MEANING in app/connect/page.tsx), so change the two
 * together. There is no product name: the header carries the CODE logo and the
 * pages are titled by what they are.
 */

export const SITE_TITLE = "Leaderboard";

/** Who runs the board. The contact address is configuration, not code. */
export const OPERATOR = {
  name: "CODE Alumni and Friends e.V.",
  contact: () => process.env.OPERATOR_CONTACT?.trim() || null,
};

/** Stated on /privacy; the join page says the same in its own words (MEANING in app/connect/page.tsx). */
export const DISPLAY_CONDITION =
  "Your name, scores and ranks appear on the hall screen and the boards. That is what joining means; you can delete everything from your page at any time.";

/** One device per member. */
export const DEVICE_RULE = "One device per member. Connecting a new one replaces the old, and your history stays with you.";

