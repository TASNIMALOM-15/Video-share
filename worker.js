import { onRequest } from './functions/api/[[path]].js';

import { user } from './user.js';
import { bot } from './botapi.js';

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname === '/api/bot/add') return bot(request, env);
    if (new URL(request.url).pathname.startsWith('/api/user/')) return user(request, env);
    if (new URL(request.url).pathname.startsWith('/api/')) return onRequest({ request, env });
    return env.ASSETS.fetch(request);
  }
};
