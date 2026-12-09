"""Unit tests for docker/fetch_exchange_rates.py, offline (run: python tools/test_fetch_exchange_rates.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker"))
import fetch_exchange_rates as fx  # noqa: E402

ECB = """Date,USD,JPY,CYP,BRL,MXN,
2026-12-08,1.08,174.25,N/A,6.25,21.6,
2026-12-05,1.10,175.00,N/A,6.00,22.0,
2024-01-02,1.09,155.0,N/A,5.30,18.6,
"""


def test_converts_per_eur_rates_to_usd_per_unit():
    rates = fx.parse_ecb(ECB, days=30)
    assert abs(rates[("2026-12-08", "BRL")] - 1.08 / 6.25) < 1e-12
    assert abs(rates[("2026-12-05", "MXN")] - 1.10 / 22.0) < 1e-12
    assert rates[("2026-12-08", "EUR")] == 1.08


def test_skips_retired_currencies_and_old_days():
    rates = fx.parse_ecb(ECB, days=30)
    assert not any(code == "CYP" for _, code in rates)
    assert not any(day == "2024-01-02" for day, _ in rates)
    assert not any(code == "USD" for _, code in rates)


def test_deployment_rates_and_bad_rows():
    own = fx.parse_rates("rate_date,currency,usd_rate\n2026-12-08,cop,0.00025\n2026-12-08,COP,-1\nnot-a-date,ARS,0.001\n")
    assert own == {("2026-12-08", "COP"): 0.00025}
    assert fx.parse_rates("day,code,rate\n2026-12-08,COP,1\n") == {}


def test_render_round_trips():
    rates = {("2026-11-01", "BRL"): 0.2, ("2026-11-02", "BRL"): 0.21}
    assert fx.parse_rates(fx.render(rates)) == rates


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)
