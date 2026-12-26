def test_parsing_reuses_one_connection_per_thread(monkeypatch) -> None:

    import threading

    import duckdb

    from core import sql_gate

    opened: list[object] = []
    real = duckdb.connect
    monkeypatch.setattr(sql_gate.duckdb, "connect", lambda *a, **k: opened.append(1) or real())

    def run() -> None:
        for _ in range(20):
            sql_gate.assert_single_select("select 1 as x")

    thread = threading.Thread(target=run)
    thread.start()
    thread.join()
    assert len(opened) == 1
