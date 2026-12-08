# NomNom

Self-hosted, offline-first grocery shopping list and recipe manager with a universal icon-only PWA interface, real-time household sync (SSE + IndexedDB), Schema.org Recipe JSON-LD support, rule-based item categorization, and usage history export.

## How to Install

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/) (`docker compose` v2)

### Setup via Docker Compose

1. Clone or copy the project onto your server/machine and move into the directory:

   ```bash
   git clone <your-repo-url> nom-nom
   cd nom-nom
   ```

2. Rename `example-compose.yml` to `docker-compose.yml`

3. Start the container in the background:

   ```bash
   docker compose up -d --build
   ```

   This builds the image, initializes the SQLite database at `/data/nomnom.db` inside the persistent `nomnom_data` volume, and exposes the app on port **4949**.

4. Open NomNom in your browser:

   - Locally: `http://localhost:4949`
   - On your network: `http://<server-ip>:4949` (or `https://<server-ip>:4949` when HTTPS is enabled)

### Enabling HTTPS (Required for PWA Install over LAN)

Browsers require HTTPS (a trusted secure context) to register the Service Worker and allow installing the app as a PWA when accessed via a LAN IP or domain instead of `localhost`.

You have two options:

1. Built-in HTTPS in the container:

   Start with `NOMNOM_HTTPS=true` (and optionally `NOMNOM_HTTPS_HOST` for your server's IP/hostname):

   ```bash
   NOMNOM_HTTPS=true docker compose up -d --build
   ```

   Or set `NOMNOM_HTTPS=true` directly in [docker-compose.yml](docker-compose.yml).

   - If `/data/certs/cert.pem` and `/data/certs/key.pem` exist, NomNom uses them automatically.
   - Otherwise, it generates a self-signed certificate on startup (including SANs from `NOMNOM_HTTPS_HOST`, e.g. `nomnom.local,192.168.1.50`).
   - **Tip for mobile PWA install**: Mobile browsers (Android Chrome / iOS Safari) usually require a *trusted* certificate to offer full PWA install. Generate a local CA-signed cert with [mkcert](https://github.com/FiloSottile/mkcert), install the `mkcert` root CA on your phone, and mount your cert/key into the container at `/data/certs/cert.pem` and `/data/certs/key.pem` (or configure `NOMNOM_SSL_CERT` / `NOMNOM_SSL_KEY`).

2. HTTPS via a Reverse Proxy (Caddy, Traefik, Nginx):

   Keep `NOMNOM_HTTPS=false` and terminate TLS in your reverse proxy forwarding to `http://<host>:4949`. NomNom respects `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-Prefix` headers via `ProxyFix`.

   If you host NomNom under a subpath (e.g. `https://domain.com/example_prefix/`), set `NOMNOM_URL_PREFIX=/example_prefix` in [docker-compose.yml](docker-compose.yml) (this works whether your reverse proxy strips `/example_prefix` or forwards it intact):

   - Caddy:

     ```caddyfile
     domain.com {
       redir /example_prefix /example_prefix/
       handle_path /example_prefix/* {
         reverse_proxy nomnom:4949
       }
     }
     ```

   - Nginx:

     ```nginx
     location = /example_prefix {
       return 301 /example_prefix/;
     }
     location /example_prefix/ {
       proxy_pass http://127.0.0.1:4949/;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-Prefix /example_prefix;
       proxy_buffering off;
     }
     ```

4. Check status / logs if needed:

   ```bash
   docker compose ps
   docker compose logs -f
   ```

### Configuration (Optional)

In [docker-compose.yml](docker-compose.yml), you can customize:

- Port: Change `"4949:4949"` to `"<host-port>:4949"` to expose a different host port.
- Subpath / Reverse Proxy Prefix: Set `NOMNOM_URL_PREFIX=/example_prefix` when serving under `https://domain.com/example_prefix/`.
- HTTPS: Set `NOMNOM_HTTPS=true`, optional `NOMNOM_HTTPS_HOST`, and optional `NOMNOM_SSL_CERT` / `NOMNOM_SSL_KEY`.
- Database path: `NOMNOM_DB_PATH` (default: `/data/nomnom.db` inside the `nomnom_data` volume).
- Custom categorizer rules: Uncomment `NOMNOM_RULES_DIR=/rules` and mount a host directory containing additional `*.json` rule files (same schema as `app/categorizer/rules/de.json`) to extend auto-categorization to other languages or custom items.

### Updating & Backups

- Update after pulling new changes:

  ```bash
  git pull
  docker compose up -d --build
  ```

- Backup the SQLite database cleanly from the running volume:

  ```bash
  docker compose exec nomnom python -c "import sqlite3; src=sqlite3.connect('/data/nomnom.db'); dst=sqlite3.connect('/tmp/nomnom-backup.db'); src.backup(dst); dst.close(); src.close()"
  docker compose cp nomnom:/tmp/nomnom-backup.db ./nomnom-backup.db
  ```
