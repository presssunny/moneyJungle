import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5180,
    strictPort: true,
    fs: { allow: ["..", "../frontend"] },
    // WSL on /mnt/c: inotify does not cross the boundary.
    watch: { usePolling: true, interval: 300 },
  },
});
