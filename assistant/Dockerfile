ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE}

WORKDIR /app


ARG PIP_INDEX_URL=https://pypi.org/simple
ENV PIP_INDEX_URL=${PIP_INDEX_URL}




ARG APT_MIRROR=https://mirrors.tuna.tsinghua.edu.cn
RUN if [ "${APT_MIRROR}" = "none" ]; then \
      echo "APT_MIRROR=none：跳过系统包升级"; \
    else \
      sed -i "s|http://deb.debian.org|${APT_MIRROR}|g" /etc/apt/sources.list.d/debian.sources \
   && apt-get update \
   && apt-get upgrade -y --no-install-recommends \
   && rm -rf /var/lib/apt/lists/*; \
    fi



COPY pyproject.toml constraints.txt ./
RUN python -c 'import tomllib; print("\n".join(tomllib.load(open("pyproject.toml", "rb"))["project"]["dependencies"]))' \
      > /tmp/requirements.txt \
 && pip install --no-cache-dir -r /tmp/requirements.txt -c constraints.txt \
 && rm /tmp/requirements.txt

COPY . .
RUN pip install --no-cache-dir --no-deps -e . \
 && python -m compileall -q shuzi_assistant evals




RUN groupadd --system --gid 10001 shuzi \
 && useradd --system --uid 10001 --gid shuzi --create-home --home-dir /home/shuzi shuzi \
 && mkdir -p /var/log/shuzi \
 && chown shuzi:shuzi /var/log/shuzi
USER 10001:10001


EXPOSE 8001

CMD ["sh", "-c", "python -m shuzi_assistant.migrate && exec uvicorn shuzi_assistant.app:create_app --factory --host 0.0.0.0 --port 8001"]
