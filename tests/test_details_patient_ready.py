"""Chỉ dùng fake driver: không truy cập EMR hoặc dữ liệu thật."""
from unittest.mock import Mock
import main_worker as core


def test_patient_get_uses_60_seconds_without_stopping_or_reloading(monkeypatch):
    d = Mock()
    d.get.side_effect = core.SeleniumTimeoutException("slow")
    monkeypatch.setenv("SELENIUM_PAGE_LOAD_TIMEOUT", "25")
    assert not core._safe_driver_get(d, "https://example.invalid/patient", patient_detail=True)
    d.set_page_load_timeout.assert_called_once_with(60)
    d.get.assert_called_once()
    d.execute_script.assert_not_called()


def test_nonpatient_get_preserves_timeout_and_stop(monkeypatch):
    d = Mock()
    d.get.side_effect = core.SeleniumTimeoutException("slow")
    monkeypatch.setenv("SELENIUM_PAGE_LOAD_TIMEOUT", "25")
    assert not core._safe_driver_get(d, "https://example.invalid/list")
    d.set_page_load_timeout.assert_called_once_with(25)
    d.execute_script.assert_called_once_with("window.stop();")


def fake_wait(monkeypatch, states, *, orders=False, timeout=60):
    now = [0.0]
    monkeypatch.setattr(core.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(core.time, "sleep", lambda seconds: now.__setitem__(0, now[0] + seconds))
    d = Mock()
    d.timeouts.script = 30
    seq = iter(states)
    last = [None]
    def read(*args):
        last[0] = next(seq, last[0])
        if isinstance(last[0], Exception):
            raise last[0]
        return last[0]
    d.execute_script.side_effect = read
    result = core._wait_patient_detail_ready(d, "TEST001", orders=orders, timeout=timeout)
    d.get.assert_not_called()
    assert d.set_script_timeout.call_args_list[0].args == (5,)
    assert d.set_script_timeout.call_args_list[-1].args == (30,)
    return result, now[0], d


def state(**kw):
    return dict({"ids":["TEST001"],"menu":True,"busy":False,"list":False,"login":False,"rows":0,"empty":False}, **kw)


def test_waits_for_45_second_ajax_load_not_fixed_sleep(monkeypatch):
    r,t,_ = fake_wait(monkeypatch, [state(busy=True)] * 45 + [state(),state()])
    assert r == "ready" and 45 <= t < 60


def test_ready_immediately_finishes_early(monkeypatch):
    r,t,_ = fake_wait(monkeypatch, [state(),state()])
    assert r == "ready" and t == 1


def test_rejects_wrong_missing_or_ambiguous_identity_and_old_list(monkeypatch):
    for bad in [state(ids=["TEST002"]),state(ids=[]),state(ids=["TEST001","TEST002"]),state(list=True)]:
        r,t,_ = fake_wait(monkeypatch, [bad], timeout=3)
        assert r == "timeout" and t == 3


def test_script_timeout_can_recover_without_reload(monkeypatch):
    r,t,_ = fake_wait(monkeypatch, [core.SeleniumTimeoutException("script timeout"),state(),state()])
    assert r == "ready" and t == 2


def test_orders_need_nonbusy_rows_or_explicit_empty(monkeypatch):
    r,_,_ = fake_wait(monkeypatch,[state(rows=2,busy=True),state(rows=2),state(rows=2)],orders=True)
    assert r == "rows"
    r,_,_ = fake_wait(monkeypatch,[state(empty=True),state(empty=True)],orders=True)
    assert r == "empty"
    r,_,_ = fake_wait(monkeypatch,[state()],orders=True,timeout=3)
    assert r == "timeout"


def test_login_does_not_continue_reading(monkeypatch):
    r,t,_ = fake_wait(monkeypatch,[state(login=True)])
    assert r == "login" and t == 0
