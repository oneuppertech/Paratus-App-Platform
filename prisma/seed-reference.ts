import { db, withTx } from "../src/server/db";
import { seedReference } from "./reference";

void withTx(seedReference).then(() => db.$disconnect()).then(() => { console.log("Reference data ready"); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
