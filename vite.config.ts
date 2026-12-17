import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rolldownOptions: {
      input: {
        main: "index.html",
        nanny: "nanny.html",
        eyes: "eyes.html",
        nannyLod: "nanny-lod.html",
      },
    },
  },
});
