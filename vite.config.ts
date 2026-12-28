import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev: Vite serves the client on :5173 and proxies API + cached card
// images to the Node server on :3000. Production: `vite build` emits
// client/dist, which the Node server serves directly (npm start).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "client/dist",
    emptyOutDir: true,
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
      "/blobs": "http://localhost:3000",
    },
  },
});
