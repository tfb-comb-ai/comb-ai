
ARG NODE_IMAGE=node:22-alpine
ARG NGINX_IMAGE=nginx:1.30-alpine



FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
WORKDIR /app
ARG NPM_REGISTRY=https://registry.npmjs.org


COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps --registry=${NPM_REGISTRY}
COPY . .




ARG CRAFT_MIRROR=
ENV CRAFT_MIRROR=${CRAFT_MIRROR}

ARG CRAFT_GITHUB_PROXY=
ENV CRAFT_GITHUB_PROXY=${CRAFT_GITHUB_PROXY}
RUN npm run build


FROM ${NGINX_IMAGE}



ARG APK_MIRROR=
RUN if [ "$APK_MIRROR" = none ]; then echo "APK_MIRROR=none：跳过系统包升级"; else \
      if [ -n "$APK_MIRROR" ]; then \
        sed -i -E "s#https?://dl-cdn.alpinelinux.org/alpine#${APK_MIRROR%/}#g" /etc/apk/repositories; \
      fi; \
      apk upgrade --no-cache; \
    fi
COPY --from=build /app/out /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/security-headers.conf

COPY real-ip.sh /docker-entrypoint.d/15-shuzi-real-ip.sh
RUN chmod 755 /docker-entrypoint.d/15-shuzi-real-ip.sh && touch /etc/nginx/real-ip.conf

COPY --from=build /app/craft-csp.conf /etc/nginx/craft-csp.conf

RUN mkdir -p /var/log/shuzi
EXPOSE 80
