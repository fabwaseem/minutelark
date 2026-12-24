// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  clearScreen: false,
  server: {
    port: 1432,
    strictPort: true,
    host: "localhost",
    watch: { ignored: ["**/src-tauri/**", "**/.fixtures/**", "**/docs/**"] },
  },
  build: { target: "chrome120", chunkSizeWarningLimit: 900 },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    // The first import can be slow on a busy PC.
    testTimeout: 30_000,
    restoreMocks: true,
  },
});
