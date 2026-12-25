import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Relative, so the same dist runs from a subpath, a file server or Tauri's own root.
  base: "./",
  // Tauri expects a fixed port and no HMR client on the Rust side.
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2024", sourcemap: true },
  test: {
    // Every test lives next to what it tests.
    include: ["{src/core/*,test}/**/*.test.ts"],
    environment: "node",
    // The parity suite spawns LuaJIT and boots PoB.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    isolate: false,
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  fmt: {
    // Generated and captured data.
    ignorePatterns: [
      "**/test/fixtures/**",
      "**/test/parity/**",
      "public/tree/**",
      "src-tauri/gen/**",
      "src-tauri/resources/**",
      "src/core/data/weights.json",
    ],
  },
});
