FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Login Google: configuração pública do Firebase, embutida no build (mesmos valores do Admin)
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_APP_ID
ENV VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY
ENV VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN
ENV VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID
ENV VITE_FIREBASE_APP_ID=$VITE_FIREBASE_APP_ID
RUN npm run build

FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
# Processado pelo entrypoint do nginx (envsubst): ${LOCAL_BACKEND_URL} e ${LOCAL_API_KEY} vêm do compose
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
# Cabe�alhos comuns do proxy (gera /etc/nginx/conf.d/pdv-proxy.inc)
COPY pdv-proxy.inc.template /etc/nginx/templates/pdv-proxy.inc.template
EXPOSE 80
