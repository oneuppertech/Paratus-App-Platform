import { testEnv, workerDatabase } from "./test-env";

Object.assign(process.env, testEnv(workerDatabase(process.env.VITEST_POOL_ID ?? 1)));
