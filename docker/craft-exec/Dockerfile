






ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE} AS fetch
ARG PIP_INDEX_URL=https://pypi.org/simple
ARG CRAFT_MIRROR=
ARG CRAFT_GITHUB_PROXY=
RUN pip install --no-cache-dir --index-url "${PIP_INDEX_URL}" pyyaml==6.0.2
COPY assistant/craft/versions.yml /src/craft/versions.yml
COPY assistant/scripts/sync_craft_cli.py /src/scripts/sync_craft_cli.py
COPY docker/craft-exec/prefetch.py /src/prefetch.py


RUN if [ -n "${CRAFT_GITHUB_PROXY}" ]; then \
      python /src/prefetch.py /src/craft/versions.yml /opt/craft/downloads "${CRAFT_GITHUB_PROXY}" "${CRAFT_MIRROR}"; fi
RUN CRAFT_MIRROR="${CRAFT_MIRROR}" python /src/scripts/sync_craft_cli.py \
      --versions /src/craft/versions.yml --dest /opt/craft \
 && rm -rf /opt/craft/downloads

FROM ${PYTHON_IMAGE}



ARG APT_MIRROR=
RUN if [ "$APT_MIRROR" = none ]; then echo "APT_MIRROR=none：跳过系统包升级"; else \
      if [ -n "$APT_MIRROR" ]; then \
        sed -i "s#http://deb.debian.org#${APT_MIRROR%/}#g" /etc/apt/sources.list.d/debian.sources; \
      fi; \
      apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*; \
    fi
COPY --from=fetch /opt/craft /opt/craft
COPY assistant/craft/craft_exec.py /app/craft_exec.py

RUN useradd --system --uid 10001 --home-dir /nonexistent --shell /usr/sbin/nologin craft \
 && mkdir -p /run/craft-exec && chown craft /run/craft-exec
USER craft
CMD ["python", "-I", "/app/craft_exec.py", "serve", "--socket", "/run/craft-exec/exec.sock", \
     "--cli-dir", "/opt/craft", "--timeout", "60", "--memory-mb", "2048", "--concurrency", "2"]
