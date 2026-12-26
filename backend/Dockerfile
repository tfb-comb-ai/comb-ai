ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE}

WORKDIR /app




ARG APT_MIRROR=
RUN if [ "$APT_MIRROR" = none ]; then echo "APT_MIRROR=none：跳过系统包升级"; else \
      if [ -n "$APT_MIRROR" ]; then \
        sed -i "s#http://deb.debian.org#${APT_MIRROR%/}#g" /etc/apt/sources.list.d/debian.sources; \
      fi; \
      apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*; \
    fi





ARG PIP_INDEX_URL=https://pypi.org/simple
ENV PIP_INDEX_URL=${PIP_INDEX_URL}





COPY pyproject.toml ./



RUN python -c 'import tomllib; print("\n".join(tomllib.load(open("pyproject.toml", "rb"))["project"]["dependencies"]))' \
      > /tmp/requirements.txt \
 && pip install --no-cache-dir -r /tmp/requirements.txt \
 && pip uninstall -y asynch \
 && rm /tmp/requirements.txt



ARG SHUZI_REVISION=
ARG SHUZI_VERSION=
ARG SHUZI_BUILT_AT=
ENV SHUZI_REVISION=${SHUZI_REVISION} SHUZI_VERSION=${SHUZI_VERSION} SHUZI_BUILT_AT=${SHUZI_BUILT_AT}

COPY . .


RUN pip install --no-cache-dir --no-deps -e . \
 && python -m compileall -q apps contracts core db modules scripts





RUN groupadd --system --gid 10001 shuzi \
 && useradd --system --uid 10001 --gid shuzi --create-home --home-dir /home/shuzi shuzi \
 && mkdir -p /data /exports /code /app/plugins /var/log/shuzi \
 && chown shuzi:shuzi /data /exports /code /app/plugins /var/log/shuzi


ENV DATA_ROOT=/data
VOLUME ["/data"]

USER 10001:10001

EXPOSE 8000
CMD ["uvicorn", "apps.api.main:app", "--host", "0.0.0.0", "--port", "8000"]
