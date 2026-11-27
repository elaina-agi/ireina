// Vercel Fetch handler: the browser never sees the upstream URL or credential.
import { handleArticleViews } from '../src/analytics/article-views-server.mjs';

export default {
  fetch: request => handleArticleViews(request, process.env),
};
