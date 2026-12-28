import { freshDatabase } from "../support/database";
import { E2E_ENV } from "./env";

/** Runs before the server starts, because the server needs its tables. */
void freshDatabase(E2E_ENV).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
