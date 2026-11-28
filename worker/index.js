import handler from "vinext/server/fetch-handler";

export * from "vinext/server/fetch-handler";

export default {
  ...handler,
  async scheduled(controller, env, ctx) {
    const headers = env.CRON_SECRET
      ? { authorization: `Bearer ${env.CRON_SECRET}` }
      : {};
    const request = new Request("https://vcinema.site/api/keepalive", { headers });
    ctx.waitUntil(
      handler.fetch(request, env, ctx).then(async (res) => {
        if (!res.ok) throw new Error(`keepalive ${res.status}: ${await res.text()}`);
      }),
    );
  },
};
