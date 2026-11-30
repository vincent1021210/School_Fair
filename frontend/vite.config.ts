import { defineConfig } from "vite";

const base = process.env.VITE_BASE || "/";

export default defineConfig({
  base,
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:5000",
    },
  },
  preview: {
    host: true,
    port: 4173,
    proxy: {
      "/api": "http://127.0.0.1:5000",
    },
  },
});
