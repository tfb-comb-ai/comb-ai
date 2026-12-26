










ARG NODE_IMAGE=node:22.12.0-alpine3.21
FROM ${NODE_IMAGE}


ARG APK_MIRROR=
RUN if [ -n "$APK_MIRROR" ] && [ "$APK_MIRROR" != none ]; then \
      sed -i -E "s#https?://dl-cdn.alpinelinux.org/alpine#${APK_MIRROR%/}#g" /etc/apk/repositories; \
    fi; \
    if [ "$APK_MIRROR" = none ]; then echo "APK_MIRROR=none：跳过系统包升级"; else apk upgrade --no-cache; fi; \
    apk add --no-cache docker-cli docker-cli-compose
COPY cube/runtime/agent.mjs cube/runtime/start.sh cube/runtime/init.sh cube/cube.js /shuzi/files/
RUN chmod -R a+rX /shuzi/files
ENV SHUZI_SEED_FROM=/shuzi/files
ENTRYPOINT ["node", "/shuzi/files/agent.mjs"]
