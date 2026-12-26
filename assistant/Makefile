



PY := .venv/bin/python
PY_311 := import sys; sys.exit(sys.version_info < (3, 11))

.PHONY: help install lock test lint fmt types migrate dev eval craft-sync craft-cli craft-check check deck-deps

help: ## 列出命令
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-10s %s\n", $$1, $$2}'

install: ## 建 .venv（Python ≥ 3.11）并装依赖
	@if ! $(PY) -c '$(PY_311)' 2>/dev/null; then \
	  py=$$(for p in python3 python3.13 python3.12 python3.11; do \
	    command -v $$p >/dev/null && $$p -c '$(PY_311)' && { echo $$p; break; }; done); \
	  [ -n "$$py" ] || { echo "需要 Python ≥ 3.11" >&2; exit 1; }; \
	  rm -rf .venv && $$py -m venv .venv; \
	fi
	$(PY) -m pip install -e ".[dev]" -c constraints.txt

lock: ## 把当前 .venv 里的版本写回 constraints.txt（手动升级依赖之后跑）
	@{ sed -n '/^#/p' constraints.txt; $(PY) -m pip freeze --exclude-editable | grep -viE '^(pip|setuptools|wheel|shuzi[-_]assistant)=='; } > constraints.txt.new && mv constraints.txt.new constraints.txt

test: ## pytest（集成用例要 PostgreSQL）
	.venv/bin/pytest -q

lint: ## ruff
	.venv/bin/ruff check .
	.venv/bin/ruff format --check .

fmt: ## 格式化
	.venv/bin/ruff format .
	.venv/bin/ruff check . --fix

types: ## mypy
	.venv/bin/mypy shuzi_assistant evals

migrate: ## 跑助手自己的迁移（assistant schema）
	$(PY) -m shuzi_assistant.migrate

dev: ## 起 :8001（平台地址见 .env 的 ASSISTANT_PLATFORM_URL）
	$(PY) -m shuzi_assistant.migrate
	.venv/bin/uvicorn shuzi_assistant.app:create_app --factory --host 127.0.0.1 --port 8001 --reload --reload-dir shuzi_assistant

eval: ## 问数评测回放（不连大模型）
	$(PY) -m evals.run --replay

craft-sync: ## Craft：规整命令清单、重写技能里的命令分组（改了 craft/ 之后跑）
	$(PY) scripts/craft_commands.py

craft-cli: ## 下载、校验 Craft 官方命令行到 .cache/craft（执行器的用例和 make dev 的 Office AI 改动用）
	$(PY) scripts/sync_craft_cli.py

deck-deps: ## 新建演示的构建器依赖（craft/deck，PptxGenJS；按 package-lock.json 的哈希装，要 Node ≥ 20）
	cd craft/deck && npm ci --ignore-scripts --no-audit --no-fund

craft-check: ## Craft 新版本的闸（这里跑前四步；网页包和真浏览器要在平台主库跑）：APP=gridcraft VERSION=0.20.0
	$(PY) scripts/craft_check.py $(if $(APP),--target $(APP)@$(VERSION)) --no-browser

check: lint types test eval ## CI 跑的全部
	$(PY) scripts/craft_commands.py --check
