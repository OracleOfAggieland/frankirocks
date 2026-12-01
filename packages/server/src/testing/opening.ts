/**
 * Test settings for the opening greeting (`../opening.ts`). The greeting is on in every test rig, as it is deployed;
 * a test about what else an open says or writes takes this instead, the way `meetAlreadyHappened` puts the first
 * meeting behind it.
 */
import { TEST_ENV } from "./fakes";

/** FRANKI_SPEAK_FIRST off: an open admits no greeting, so it writes no decision for one and says no hello. */
export const NO_GREETING_ENV: Record<string, string> = { ...TEST_ENV, FRANKI_SPEAK_FIRST: "off" };
