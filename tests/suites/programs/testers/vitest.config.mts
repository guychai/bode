import { defineConfig } from "vitest/config"; export default defineConfig({ test: { include: ["vitest/*.test.ts"], coverage: { include: ["src/**"], reporter: ["text", "json-summary"] } } });
