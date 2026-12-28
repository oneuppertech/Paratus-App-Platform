import { db } from "@/server/db";
import { runForever } from "./handlers";

const signal = { stopped: false };
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { signal.stopped = true; });
console.log("Paratus worker started");
void runForever(signal).then(() => db.$disconnect()).then(() => process.exit(0));
