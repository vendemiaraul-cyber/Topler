# Topler's Linux server: SearXNG with JSON answers and CORS so the Topler page can read results directly.
FROM searxng/searxng:latest
COPY settings.yml /etc/searxng/settings.yml
EXPOSE 8080
