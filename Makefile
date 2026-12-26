
BACKEND := backend
FRONTEND := frontend
ASSISTANT := assistant
PIP := $(BACKEND)/.venv/bin/pip
IN_BACKEND := cd $(BACKEND) &&
IN_FRONTEND := cd $(FRONTEND) &&
IN_ASSISTANT := cd $(ASSISTANT) &&

PYTEST_WORKERS ?= 4


.DEFAULT_GOAL := help
-include Makefile.internal

.PHONY: help install install-backend install-frontend install-assistant \
	dev preview dev-stop dev-status dev-restart-web dev-restart-assistant dev-restart-office-pro craft-sync craft-cli craft-check heads \
	test test-backend test-frontend test-assistant eval eval-live check fmt lint lint-backend lint-assistant types types-backend types-assistant imports schema schema-backend schema-assistant sync-types agent-skills shots \
	build-frontend migrate rebuild-registry sql db-up db-down db-reset db-adopt codegraph clean \
	production-config-init production-config-check production-config

help:
	@grep -hE '^[a-z-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-16s %s\n", $$1, $$2}'



install: install-backend install-frontend install-assistant ## 安装前后端与助手服务依赖

install-backend: ## 后端：建虚拟环境并装依赖
	python3 -m venv $(BACKEND)/.venv
	$(PIP) install -e "./$(BACKEND)[dev]"

install-frontend: ## 前端依赖
	$(IN_FRONTEND) npm install



PY_311 := import sys; sys.exit(sys.version_info < (3, 11))

install-assistant: ## AI 助手服务：建虚拟环境（Python ≥ 3.11）并装依赖
	@venv=$(ASSISTANT)/.venv; \
	if ! $$venv/bin/python -c '$(PY_311)' 2>/dev/null; then \
	  py=$$(for p in python3 python3.13 python3.12 python3.11; do \
	    command -v $$p >/dev/null && $$p -c '$(PY_311)' && { echo $$p; break; }; done); \
	  [ -n "$$py" ] || { echo "助手服务需要 Python ≥ 3.11（可用 uv python install 3.12）" >&2; exit 1; }; \
	  rm -rf $$venv && $$py -m venv $$venv; \
	fi; \
	$$venv/bin/python -m pip --version >/dev/null 2>&1 || $$venv/bin/python -m ensurepip --upgrade >/dev/null
	$(ASSISTANT)/.venv/bin/python -m pip install -e "./$(ASSISTANT)[dev]" -c $(ASSISTANT)/constraints.txt



dev: ## 起后端 :8000 + 前端 :5173
	bash scripts/devstack.sh start




preview: ## 轻量运行：前端静态构建后托管（不改前端时用，省 5G+ 内存；改前端用 make dev）
	bash scripts/devstack.sh stop
	$(IN_FRONTEND) npm run build && rm -rf .next/dev
	SHUZI_WEB_MODE=preview bash scripts/devstack.sh start

dev-stop: ## 停掉开发服务器
	bash scripts/devstack.sh stop

dev-status: ## 看开发服务器状态
	bash scripts/devstack.sh status

dev-restart-web: ## 只重启前端（装了新依赖、改了 next/postcss 配置后用；后端和调度器不动）
	bash scripts/devstack.sh restart-web

dev-restart-assistant: ## 只重启 AI 助手服务（其他进程不动）
	bash scripts/devstack.sh restart-assistant

craft-sync: ## Craft 套件：规整命令清单、重写技能里的命令分组（改了 assistant/craft/ 之后跑；agent 库里同名命令）
	$(IN_ASSISTANT) .venv/bin/python scripts/craft_commands.py

craft-cli: ## 下载、校验 Craft 官方命令行到 assistant/.cache/craft（开发机上 AI 改 Office 文件用；make dev 会自动跑）
	$(IN_ASSISTANT) .venv/bin/python scripts/sync_craft_cli.py

craft-check: ## Craft 新版本改成 stable 之前的闸：清单 / 下载哈希 / 命令对比 / 命令行 / 执行器 / 真浏览器（APP=gridcraft VERSION=0.20.0 验 trial；NO_BROWSER=1 跳过浏览器）
	$(IN_ASSISTANT) .venv/bin/python scripts/craft_check.py $(if $(APP),--target $(APP)@$(VERSION)) $(if $(NO_BROWSER),--no-browser)

dev-restart-office-pro: ## 只重启高阶 Office 开发代理（frontend/.env 的 OFFICE_PRO_TARGET 指向本机端口时；其他进程不动）
	bash scripts/devstack.sh office-pro-proxy restart



test: test-backend test-frontend test-assistant ## 跑前后端与助手服务测试


test-backend: ## 后端测试（并行，每个 worker 落在自己的 <库名>_gwN_test 上）
	$(IN_BACKEND) .venv/bin/pytest -q -n $(PYTEST_WORKERS) $(addprefix tests/,$(TESTS)) $(PYTEST_ARGS)

test-frontend: ## 前端测试（纯逻辑，vitest）
	$(IN_FRONTEND) npm test

test-assistant: ## AI 助手服务测试（agent 库自己的 assistant/tests + 平台这边怎么接它的 tests/assistant）
	$(IN_ASSISTANT) .venv/bin/pytest -q $(addprefix tests/,$(TESTS)) $(PYTEST_ARGS)
	$(IN_ASSISTANT) .venv/bin/pytest -q -p no:cacheprovider ../tests/assistant

eval: ## AI 助手问数 + 写变更评测（回放仓库里的转录，CI 用：不连大模型、不要密钥）
	$(IN_ASSISTANT) .venv/bin/python -m evals.run --replay

assistant-compat: ## 助手整套工具定义经网关发给每个能用的大模型各一次（要 ASSISTANT_COMPAT_TOKEN；新接服务商、加工具后跑）
	$(IN_ASSISTANT) .venv/bin/python scripts/tool_compat_live.py

eval-live: ## AI 助手问数评测（实跑：对起好的栈真实提问；要 ASSISTANT_EVAL_BASE / ASSISTANT_EVAL_TOKEN；写变更题另要 ASSISTANT_EVAL_SPACE）
	$(IN_ASSISTANT) .venv/bin/python -m evals.run --live

check: $(INTERNAL_CHECKS) lint types imports schema heads ## lint + 类型 + 模块依赖方向 + 前后端契约同步 + 迁移单一 head（内部另加 agent 守卫）
	$(IN_FRONTEND) npm run typecheck && npm run format:check && node scripts/sync-craft.mjs --check



lint: lint-backend lint-assistant ## ruff 静态检查

lint-backend:
	$(IN_BACKEND) .venv/bin/ruff check .
	$(IN_BACKEND) .venv/bin/ruff format --check .

lint-assistant:
	$(IN_ASSISTANT) .venv/bin/ruff check .
	$(IN_ASSISTANT) .venv/bin/ruff format --check .

types: types-backend types-assistant ## mypy 类型检查

types-backend:
	$(IN_BACKEND) .venv/bin/mypy contracts core db modules apps ee

types-assistant:
	$(IN_ASSISTANT) .venv/bin/mypy shuzi_assistant evals

imports: ## 校验模块依赖方向没有被破坏
	$(IN_BACKEND) .venv/bin/lint-imports

schema: schema-backend schema-assistant ## 校验前端类型与后端、助手服务契约是否同步

schema-backend:
	$(IN_BACKEND) .venv/bin/python scripts/export_schema.py --check

schema-assistant:
	$(IN_ASSISTANT) .venv/bin/python scripts/export_schema.py --check
	$(IN_ASSISTANT) .venv/bin/python scripts/export_page_kit.py --check
	$(IN_ASSISTANT) .venv/bin/python scripts/craft_commands.py --check





heads: ## 校验数据库迁移只有一个 head
	@$(IN_BACKEND) n=$$(.venv/bin/alembic heads 2>/dev/null | grep -c '(head)'); \
	  if [ "$$n" != "1" ]; then \
	    echo "❌ 数据库迁移有 $$n 个 head，upgrade head 会失败。加一个合并迁移："; \
	    .venv/bin/alembic heads; exit 1; \
	  fi; echo "✅ 数据库迁移只有一个 head"
	@$(IN_ASSISTANT) n=$$(.venv/bin/alembic heads 2>/dev/null | grep -c '(head)'); \
	  if [ "$$n" != "1" ]; then \
	    echo "❌ 助手服务的迁移有 $$n 个 head。加一个合并迁移："; \
	    .venv/bin/alembic heads; exit 1; \
	  fi; echo "✅ 助手服务的迁移只有一个 head"

fmt: ## 格式化前后端代码
	$(IN_BACKEND) .venv/bin/ruff format .
	$(IN_BACKEND) .venv/bin/ruff check . --fix
	$(IN_FRONTEND) npm run format

agent-skills: ## 把 backend/agent_skills 的技能各打成一个 zip（豆包工作等后台上传用），放在 integrations/agent-skills/dist/
	backend/.venv/bin/python scripts/build_agent_skills.py

sync-types: ## 后端与助手服务契约变更后重新生成前端类型
	$(IN_BACKEND) .venv/bin/python scripts/export_schema.py
	$(IN_FRONTEND) npm run gen-types
	$(IN_ASSISTANT) .venv/bin/python scripts/export_schema.py
	$(IN_FRONTEND) npm run gen-assistant-types
	$(IN_ASSISTANT) .venv/bin/python scripts/export_page_kit.py

shots: ## 逐页截图（需先 make dev；首次需 cd frontend && npx playwright install chromium）
	$(IN_FRONTEND) node scripts/screenshot.mjs



build-frontend: ## 前端类型检查 + 静态导出到 frontend/out（先停掉 make dev）
	$(IN_FRONTEND) npm run typecheck && npm run build



production-config-init: ## 创建私有生产统一参数文件（已有文件不覆盖）
	python3 scripts/production_config.py --init

production-config-check: ## 校验统一生产参数及生成结果（不改运行配置）
	python3 scripts/production_config.py --check

production-config: ## 从 production.env 生成四份私有运行配置（保留密钥，失败恢复）
	python3 scripts/production_config.py --apply

rebuild-registry: ## 从磁盘 manifest 重建版本注册表（先 --dry-run 看看）
	$(IN_BACKEND) .venv/bin/python scripts/rebuild_registry.py --dry-run

demo-seed: ## 只读等待 scheduler 完成三个演示空间（需 DEMO_MODE + 查询引擎与副本库）
	$(IN_BACKEND) .venv/bin/python scripts/seed_demo.py

migrate: ## 应用数据库迁移（平台，加助手服务自己的 schema）
	@bash scripts/devstack.sh jwt-key
	$(IN_BACKEND) .venv/bin/alembic upgrade head
	@# 助手服务的库地址：环境变量优先，没有就沿用 backend/.env（开发时与平台同库，助手只用自己的 assistant schema）。
	@# 加密库地址的密钥同理回退到平台的 SECRET_ENCRYPTION_KEY；管理员配了独立数据库的话，连它一起升级
	$(IN_ASSISTANT) ASSISTANT_DATABASE_URL="$${ASSISTANT_DATABASE_URL:-$$(grep -E '^DATABASE_URL=' ../backend/.env | head -1 | cut -d= -f2-)}" \
	  ASSISTANT_SECRET_KEY="$${ASSISTANT_SECRET_KEY:-$$(grep -E '^SECRET_ENCRYPTION_KEY=' ../backend/.env | head -1 | cut -d= -f2-)}" \
	  .venv/bin/python -m shuzi_assistant.migrate

sql: ## 只渲染迁移 SQL，不连数据库（用于 code review）
	$(IN_BACKEND) .venv/bin/alembic upgrade head --sql

db-up: ## 起本地 PostgreSQL（Docker 容器，和生产同一个镜像）
	$(IN_BACKEND) .venv/bin/python scripts/devdb.py start

db-down: ## 停掉本地 PostgreSQL（数据卷保留）
	$(IN_BACKEND) .venv/bin/python scripts/devdb.py stop

db-reset: ## 删库重建（会丢数据）
	$(IN_BACKEND) .venv/bin/python scripts/devdb.py reset

db-adopt: ## 把老的 pgserver 库搬进容器（逐表对行数，对不上就停）
	$(IN_BACKEND) .venv/bin/python scripts/devdb.py adopt



codegraph: ## 启用 CodeGraph：建索引（已有则增量同步），并让 pull / 切分支 / 变基后自动同步
	git config core.hooksPath .githooks
	@if [ -d .codegraph ]; then codegraph sync .; else codegraph init . --yes; fi

clean:
	find $(BACKEND) -type d -name __pycache__ -prune -exec rm -rf {} +
	rm -rf $(BACKEND)/.pytest_cache $(BACKEND)/.mypy_cache $(BACKEND)/.ruff_cache
	rm -rf $(FRONTEND)/.next $(FRONTEND)/out
