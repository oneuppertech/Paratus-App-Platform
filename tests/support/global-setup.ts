import { freshDatabase } from "./database";
import { testEnv, workerDatabase, WORKERS } from "./test-env";

export default async function setup() {
  await Promise.all(Array.from({ length: WORKERS }, (_, i) => freshDatabase(testEnv(workerDatabase(i + 1)))));
}
