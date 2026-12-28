import { testEnv } from "../support/test-env";

export const PORT = 3100;
export const E2E_ENV: Record<string, string> = {
  ...testEnv(process.env.E2E_DATABASE_URL ?? "postgresql://paratus:paratus@localhost:5432/paratus_e2e_test"),
  APP_URL: `http://localhost:${PORT}`, WORKER_INLINE: "true", STORAGE_DIR: "./storage/e2e",
};
