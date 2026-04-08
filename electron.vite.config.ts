import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  main: {
    entry: "electron/main.ts",
  },
  preload: {
    input: "electron/preload.ts",
  },
  renderer: {
    resolve: {},
    plugins: [react()],
  },
});

