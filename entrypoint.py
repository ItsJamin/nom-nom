"""Container entrypoint supporting configurable HTTP or HTTPS (Gunicorn)."""

import ipaddress
import os
import subprocess
import sys


def _is_truthy(val: str | None) -> bool:
    return (val or "").strip().lower() in ("1", "true", "yes", "on")


def _build_san_list(extra_hosts: str) -> str:
    entries = ["DNS:localhost", "IP:127.0.0.1"]
    for raw in extra_hosts.split(","):
        host = raw.strip()
        if not host:
            continue
        try:
            ipaddress.ip_address(host)
            tag = f"IP:{host}"
        except ValueError:
            tag = f"DNS:{host}"
        if tag not in entries:
            entries.append(tag)
    return ",".join(entries)


def ensure_self_signed_cert(cert_path: str, key_path: str, extra_hosts: str) -> None:
    """Generate a self-signed TLS certificate if none exists at the configured paths."""
    if os.path.isfile(cert_path) and os.path.isfile(key_path):
        return

    os.makedirs(os.path.dirname(os.path.abspath(cert_path)), exist_ok=True)
    os.makedirs(os.path.dirname(os.path.abspath(key_path)), exist_ok=True)
    san = _build_san_list(extra_hosts)
    cmd = [
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key_path,
        "-out",
        cert_path,
        "-days",
        "825",
        "-subj",
        "/CN=nomnom",
        "-addext",
        f"subjectAltName={san}",
    ]
    subprocess.run(cmd, check=True)


def main() -> None:
    port = os.environ.get("PORT", "4949")
    https_enabled = _is_truthy(os.environ.get("NOMNOM_HTTPS"))
    cert_path = os.environ.get("NOMNOM_SSL_CERT", "/data/certs/cert.pem")
    key_path = os.environ.get("NOMNOM_SSL_KEY", "/data/certs/key.pem")
    extra_hosts = os.environ.get("NOMNOM_HTTPS_HOST", "")

    cmd = [
        "gunicorn",
        "--worker-class",
        "gthread",
        "--workers",
        "1",
        "--threads",
        "16",
        "--timeout",
        "120",
        "--bind",
        f"0.0.0.0:{port}",
    ]

    if https_enabled:
        ensure_self_signed_cert(cert_path, key_path, extra_hosts)
        cmd.extend(["--certfile", cert_path, "--keyfile", key_path])

    cmd.append("wsgi:app")
    os.execvp(cmd[0], cmd)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Entrypoint error: {exc}", file=sys.stderr)
        sys.exit(1)
