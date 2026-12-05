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

2. Start the container in the background:

   ```bash
   docker compose up -d --build
   ```

   This builds the image, initializes the SQLite database at `/data/nomnom.db` inside the persistent `nomnom_data` volume, and exposes the app on port **4949**.

3. Open NomNom in your browser:

   - Locally: `http://localhost:4949`
   - On your network: `http://<server-ip>:4949`

   On mobile, you can install it as a PWA via your browser's "Add to Home Screen"** / **"Install App" menu. (Note: for service workers and PWA installation over a LAN IP, HTTPS via a reverse proxy such as Caddy, Traefik, or Nginx is recommended.)

4. Check status / logs if needed:

   ```bash
   docker compose ps
   docker compose logs -f
   ```

### Configuration (Optional)

In [docker-compose.yml](docker-compose.yml), you can customize:

- Port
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
