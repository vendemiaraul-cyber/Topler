# Topler

The server where every Topler search goes. It runs [SearXNG](https://docs.searxng.org) on Linux and
answers in JSON, so the Topler page at https://topler.vercel.app can show results in its own design.

- `Dockerfile`: the official SearXNG image plus Topler's settings.
- `settings.yml`: JSON answers on, bot limiter off (private server), CORS header for the Topler page.
- Set `SEARXNG_SECRET` to a long random string on the host, and `PORT=8080`.

Fan project, not affiliated with SearXNG or Linux.
