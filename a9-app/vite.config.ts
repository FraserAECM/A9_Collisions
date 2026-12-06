import { defineConfig } from "vite"

export default defineConfig({
    // Relative paths, so the built site (dist/) works from any folder or host.
    base: "./",
    server: { port: 5173, open: true },
})
