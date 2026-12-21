import { bindings, defineConfig, defineWorker } from "cf/config";
import { createWorkersResponseStoreServiceBindingConfig } from "@vinext/cloudflare/cache/config";

const responseStore = await createWorkersResponseStoreServiceBindingConfig({
  worker: {
    name: "vcinema-response-store",
    compatibilityDate: "2026-10-21",
    compatibilityFlags: ["nodejs_compat"],
  },
  bucket: "vcinema-response-store-cache-bodies",
});

export const responseStoreServiceBinding = responseStore.serviceBindingWorker;

export default defineConfig({
  worker: defineWorker({
    ...responseStore.applicationWorker,
    name: "vcinema",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-10-21",
    compatibilityFlags: ["nodejs_compat"],
    domains: ["vcinema.site"],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ...responseStore.applicationWorker.env,
      ASSETS: bindings.assets(),
      DB: bindings.d1({
        id: "eb48f0c4-3cb2-4981-9ee7-3cb1b8d48b5e",
        name: "vcinema-db",
      }),
      AVATARS: bindings.r2({ name: "vcinema-avatars" }),
      PUBLIC_MEDIA_URL: bindings.text("https://media.vcinema.site"),
      OMDB_API_KEY: bindings.secret(),
      TMDB_READ_TOKEN: bindings.secret(),
      DEEPSEEK_API_KEY: bindings.secret(),
      AUTH_SECRET: bindings.secret(),
      RESEND_API_KEY: bindings.secret(),
    },
  }),
});
