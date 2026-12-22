// The real Worker in the real runtime, for test/smoke.mjs only: the one difference is that
// Access's certificate address answers with a throwaway key.
import worker from '../worker/index.js';

const real = globalThis.fetch;
export default {
  fetch(request, env, ctx) {
    globalThis.fetch = (input, init) => (String(input?.url ?? input) === `${env.ACCESS_TEAM}/cdn-cgi/access/certs`
      ? Promise.resolve(Response.json({ keys: [JSON.parse(atob(env.SMOKE_KEY))] })) : real(input, init));
    return worker.fetch(request, env, ctx);
  },
};
