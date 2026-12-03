# The seller PWA: the same nginx image serves the local demo or the Firebase build.

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ── build: the Firebase web config is public by design; it comes in as build arguments ──
FROM deps AS build
ARG VITE_MODE=production
ARG VITE_AUTH_MODE=firebase
ARG VITE_KEYCLOAK_URL
ARG VITE_KEYCLOAK_REALM
ARG VITE_KEYCLOAK_CLIENT_ID
ARG VITE_API_URL=http://localhost:4200
ARG VITE_MAPBOX_TOKEN
ARG VITE_FIREBASE_apiKey
ARG VITE_FIREBASE_authDomain
ARG VITE_FIREBASE_projectId
ARG VITE_FIREBASE_storageBucket
ARG VITE_FIREBASE_messagingSenderId
ARG VITE_FIREBASE_appId
ENV VITE_AUTH_MODE=$VITE_AUTH_MODE \
    VITE_KEYCLOAK_URL=$VITE_KEYCLOAK_URL \
    VITE_KEYCLOAK_REALM=$VITE_KEYCLOAK_REALM \
    VITE_KEYCLOAK_CLIENT_ID=$VITE_KEYCLOAK_CLIENT_ID \
    VITE_API_URL=$VITE_API_URL \
    VITE_MAPBOX_TOKEN=$VITE_MAPBOX_TOKEN \
    VITE_FIREBASE_apiKey=$VITE_FIREBASE_apiKey \
    VITE_FIREBASE_authDomain=$VITE_FIREBASE_authDomain \
    VITE_FIREBASE_projectId=$VITE_FIREBASE_projectId \
    VITE_FIREBASE_storageBucket=$VITE_FIREBASE_storageBucket \
    VITE_FIREBASE_messagingSenderId=$VITE_FIREBASE_messagingSenderId \
    VITE_FIREBASE_appId=$VITE_FIREBASE_appId
COPY . .
# The types of the API (../seller-types) are checked in CI (type-check); the image only needs the bundle
RUN ./node_modules/.bin/vite build --mode "$VITE_MODE"

# ── prod ──────────────────────────────────────────────────────────────────────────────────
FROM nginx:1.27-alpine AS prod
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
