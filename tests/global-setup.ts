import { TEST_OWNER_URL } from "./env";
import { resetDatabase } from "../scripts/reset";

/** Rebuilds the test database from the migrations and loads the demo data. */
export default async function setup() {
  await resetDatabase(TEST_OWNER_URL, true, () => {});
}
