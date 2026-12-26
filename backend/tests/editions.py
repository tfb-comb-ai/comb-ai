from __future__ import annotations

import importlib
import importlib.util

MULTI_TENANT = importlib.util.find_spec("ee.multi_tenant") is not None


WAREHOUSE_DIRECT = importlib.util.find_spec("ee.warehouse_direct") is not None


DIRECTORY_SYNC = importlib.util.find_spec("ee.directory_sync") is not None


BUNDLED_JDBC = hasattr(importlib.import_module("ee"), "register")
