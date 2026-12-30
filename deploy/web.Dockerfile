FROM node:22-slim AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY frontend/ ./
# The live address, for the sitemap and sharing links. HIDDEN=1 keeps a test copy out of search results.
ARG SITE_URL=
ARG HIDDEN=
# Where the videos are served from (deploy/Caddyfile). The page's security policy must allow it.
ARG FILES_URL=
RUN VITE_API_URL=/api VITE_SITE_URL=$SITE_URL VITE_HIDDEN=$HIDDEN npm run build

# The security policy that the build writes into the page allows videos from its own address only. Add the other one.
RUN sed -i "s#media-src 'self'#media-src 'self' $FILES_URL#" dist/index.html && grep -q "media-src 'self' $FILES_URL" dist/index.html

FROM caddy:2
COPY deploy/Caddyfile deploy/Caddyfile.pc deploy/site.caddy /etc/caddy/
COPY --from=build /app/dist /srv
