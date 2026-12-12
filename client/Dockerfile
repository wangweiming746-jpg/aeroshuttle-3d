# Stage 1: Build Vite + Three.js production bundle
FROM node:20-alpine AS builder
WORKDIR /app

ARG VITE_WS_URL=
ENV VITE_WS_URL=${VITE_WS_URL}

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci --ignore-scripts

COPY tsconfig.base.json ./
COPY shared ./shared
COPY client ./client

RUN npm run build --workspace=@aeroshuttle/shared && npm run build --workspace=@aeroshuttle/client

# Stage 2: Nginx Alpine Static Server
FROM nginx:alpine AS runtime
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/client/dist /usr/share/nginx/html

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
