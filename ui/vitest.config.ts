import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Test config is kept separate from vite.config.ts so the dev/build pipeline
// (and its Tailwind plugin, which the tests don't need) stays untouched.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
