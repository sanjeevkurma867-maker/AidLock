import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  server: {
    port: 4601,
    proxy: { "/api": "http://127.0.0.1:4600", "/rpc": "http://127.0.0.1:4600" },
  },
});
