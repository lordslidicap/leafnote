# Leafnote — Installation & Deployment Guide

This guide walks you through installing **Leafnote** on a Linux or Windows VPS,
securing it, and pointing a live domain at it so you can reach it from anywhere.

Leafnote is a **single static binary**: once built, the server needs **no Go, no
Node, no Python, no database, and no package manager**. Your notes live in one
JSON file (`leafnote-data.json`) that is trivial to back up.

---

## 0. Requirements

**To build** (only on the machine that compiles the binary):

- [Go 1.22 or newer](https://go.dev/dl/) — *or* skip building entirely and use a
  pre-built release binary.

**To run** (on your VPS):

- Nothing. Just the compiled binary.

---

## 1. Quick local test

```bash
# On any machine with Go installed:
git clone <your-repo-url> leafnote && cd leafnote
go build -o leafnote .
./leafnote
```

Then open **http://localhost:8080**. The terminal prints a **setup code**; enter
it (with a username + password) in the browser to create your account.

> The setup code is a security feature: it prevents a stranger who finds your
> fresh public instance *before* you do from creating the account first.

---

## 2. Linux VPS (Ubuntu / Debian / etc.) — recommended

### 2.1 Build the binary

**Option A — build on the VPS:**

```bash
sudo apt update && sudo apt install -y golang-go git   # Debian/Ubuntu
# (For Fedora/RHEL: sudo dnf install golang git)

git clone <your-repo-url> leafnote && cd leafnote
CGO_ENABLED=0 go build -ldflags "-s -w" -o leafnote .
```

**Option B — cross-compile on your own machine, then copy the file:**

```bash
# On your local machine:
./build.sh                 # Linux/macOS  (or build.ps1 on Windows)
# Produces bin/leafnote-linux-amd64

# Copy to the VPS:
scp bin/leafnote-linux-amd64 user@YOUR_SERVER:/tmp/leafnote
```

### 2.2 Install the binary and create a data directory

```bash
ssh user@YOUR_SERVER

sudo install -m 0755 /tmp/leafnote /usr/local/bin/leafnote
sudo useradd --system --home /var/lib/leafnote --shell /usr/sbin/nologin leafnote
sudo mkdir -p /var/lib/leafnote
sudo chown leafnote:leafnote /var/lib/leafnote
```

### 2.3 Create the systemd service

Create `/etc/systemd/system/leafnote.service`:

```ini
[Unit]
Description=Leafnote notepad
After=network.target

[Service]
Type=simple
User=leafnote
Group=leafnote
WorkingDirectory=/var/lib/leafnote
ExecStart=/usr/local/bin/leafnote -addr 127.0.0.1:8080 -data /var/lib/leafnote/leafnote-data.json
Restart=on-failure
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

> A ready-to-use copy is in [`deploy/leafnote.service`](deploy/leafnote.service).

Start it and check it is healthy:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now leafnote
systemctl status leafnote
curl -s http://127.0.0.1:8080/api/health
```

### 2.4 Get the first-run setup code

```bash
sudo journalctl -u leafnote -n 50 --no-pager | grep -i "setup code"
```

You'll see a line like `Setup code:  Xr7kQp2z`. Open your server's IP in a browser
(via SSH tunnel or after opening the firewall), and enter that code.

> Prefer to choose the code yourself? Set `Environment=LEAFNOTE_SETUP_TOKEN=your-code`
> in the unit file, then `sudo systemctl daemon-reload && sudo systemctl restart leafnote`.

### 2.5 Open the firewall (optional, before nginx)

```bash
# If you want to test on port 8080 directly (not recommended for production):
sudo ufw allow 8080/tcp
```

**For production you should NOT expose 8080 publicly** — run Leafnote bound to
`127.0.0.1` (as above) and put nginx in front (see §5).

## 3. Windows VPS / Windows Server

### 3.1 Get a Windows binary

**Option A — build on the Windows VPS** (install Go from <https://go.dev/dl/>):

```powershell
git clone <your-repo-url> leafnote
cd leafnote
$env:CGO_ENABLED = "0"
go build -ldflags "-s -w" -o leafnote.exe .
```

**Option B — cross-compile elsewhere** and copy `bin/leafnote-windows-amd64.exe`
to the server (via RDP, `scp`, or a file share).

### 3.2 Run it

**Quick test (foreground):**

```powershell
.\leafnote.exe -addr 127.0.0.1:8080 -data C:\leafnote\leafnote-data.json
```

**Run as a background Windows service (recommended).** Use
[NSSM](https://nssm.cc/) (the Non-Sucking Service Manager):

```powershell
# Download nssm.exe, then:
nssm install Leafnote "C:\leafnote\leafnote.exe" -addr 127.0.0.1:8080 -data C:\leafnote\leafnote-data.json
nssm set Leafnote AppDirectory C:\leafnote
nssm set Leafnote AppStdout C:\leafnote\leafnote.log
nssm set Leafnote AppStderr C:\leafnote\leafnote.log
nssm start Leafnote
```

Or use **Task Scheduler** with "Run whether user is logged on or not" and a
trigger "At startup" pointing at `leafnote.exe` with the same arguments.

The **setup code** is printed to the log file (NSSM `AppStdout`) or console.

### 3.3 Reverse proxy on Windows (optional)

Point IIS (with ARR + URL Rewrite) or a standalone nginx at `127.0.0.1:8080` the
same way as the Linux nginx example in §5.

---

## 4. Docker (any VPS)

```bash
# From the project directory:
docker compose up -d --build

# First-run setup code:
docker compose logs leafnote | grep -i "setup code"
```

Customize the data volume, port, and (optionally) a fixed setup token in
[`docker-compose.yml`](docker-compose.yml). Notes are stored in the
`leafnote-data` volume (`/data/leafnote-data.json`).

---

## 5. Put it on a live domain (with HTTPS)

### 5.1 Point your domain at the server

At your DNS provider, create an **A record**:

```
Type: A     Name: notes     Value: YOUR_SERVER_IP
```

(Replace `notes` with your subdomain, or use `@` for the bare domain.)

### 5.2 Install nginx + Certbot

```bash
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx
```

### 5.3 Configure nginx

Create `/etc/nginx/sites-available/leafnote`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name notes.example.com;   # <-- your domain

    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
```

Enable it:

```bash
sudo ln -s /etc/nginx/sites-available/leafnote /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

### 5.4 Get a free SSL certificate

```bash
sudo certbot --nginx -d notes.example.com
```

Certbot edits your nginx config to add HTTPS and auto-redirect HTTP → HTTPS.

### 5.5 Enable secure cookies (important!)

Because sessions are now served over HTTPS, tell Leafnote to mark cookies `Secure`:

```bash
sudo systemctl edit leafnote
# add:
#   [Service]
#   Environment=LEAFNOTE_SECURE_COOKIES=true

sudo systemctl restart leafnote
```

(Or add `-secure-cookies` to `ExecStart`, or set `LEAFNOTE_SECURE_COOKIES=true`
in `docker-compose.yml`.)

**Done.** Visit `https://notes.example.com` from any device.

> **Cloudflare tip:** if you proxy through Cloudflare (orange cloud), set SSL mode
> to **Full (strict)** and you can skip Certbot on the origin.

## 6. Configuration reference

All settings can be passed as **flags** or **environment variables** (flags win).

| Flag | Environment variable | Default | Description |
|------|----------------------|---------|-------------|
| `-addr` | `LEAFNOTE_ADDR` | `:8080` | Listen address. Use `127.0.0.1:8080` when behind a proxy. |
| `-data` | `LEAFNOTE_DATA` | `./leafnote-data.json` | Path to the data file. |
| `-setup-token` | `LEAFNOTE_SETUP_TOKEN` | random | First-run setup code. |
| `-secure-cookies` | `LEAFNOTE_SECURE_COOKIES=true` | `false` | Mark session cookies `Secure` (use behind HTTPS). |

Examples:

```bash
leafnote -addr 127.0.0.1:8080 -data /var/lib/leafnote/leafnote-data.json -secure-cookies
```

---

## 7. Backup & restore

Your entire notebook is **one JSON file**. Back it up by copying that file.

**Backup (Linux):**

```bash
sudo cp /var/lib/leafnote/leafnote-data.json ~/leafnote-backup-$(date +%F).json
```

**Restore:**

```bash
sudo systemctl stop leafnote
sudo cp ~/leafnote-backup-2026-01-01.json /var/lib/leafnote/leafnote-data.json
sudo chown leafnote:leafnote /var/lib/leafnote/leafnote-data.json
sudo systemctl start leafnote
```

You can also use the in-app **Export** button (sidebar ⬇) to download a JSON
backup or a `.zip` of Markdown files, and **Import** (sidebar ⬆) to restore it.
Notes are merged by ID on import; tick "Replace all" for a clean restore.

> The backup file contains your notes **but not your password hash**, so a
> restored file keeps your existing login.

---

## 8. Upgrading

```bash
# 1. Build the new binary (or download the new release), then:
sudo systemctl stop leafnote
sudo install -m 0755 /tmp/leafnote /usr/local/bin/leafnote
sudo systemctl start leafnote
```

Your data file is forward-compatible; the app normalizes missing fields on load.

---

## 9. Security checklist

- [ ] Bind to `127.0.0.1` (not `0.0.0.0`) when using a reverse proxy.
- [ ] Serve over HTTPS and enable `LEAFNOTE_SECURE_COOKIES=true`.
- [ ] Use a strong password (≥ 8 chars; longer is better).
- [ ] Keep the `leafnote-data.json` file readable only by the `leafnote` user
      (the installer already chmods it `0600`).
- [ ] Set up your account **immediately** after first launch so no one else
      can claim the setup code.

---

## 10. Troubleshooting

| Problem | Fix |
|---------|-----|
| Can't find the setup code | `sudo journalctl -u leafnote -n 100 \| grep -i "setup code"` (Docker: `docker compose logs leafnote`). |
| `bind: address already in use` | Something else is on the port. Change `-addr :8081` or stop the other process. |
| 401 after enabling HTTPS | You turned on `-secure-cookies` but are visiting over `http://`. Use `https://`. |
| Notes not saving | Check disk space and that the `leafnote` user can write to the data directory. |
| Import fails | Import expects a `.json` backup (an array of notes or a `{ "notes": [...] }` object). |
| Forgot password | Stop the service, and either restore a backup or delete the `"user"` object from `leafnote-data.json` to re-run setup (this resets the account, not your notes). |

---

## 11. Pushing to a live site (summary)

1. **Build** → `./build.sh` (or `build.ps1`) to make `bin/leafnote-linux-amd64`.
2. **Upload** → `scp`/RDP the binary to your VPS.
3. **Install** → binary in `/usr/local/bin`, data dir owned by a service user.
4. **Run** → systemd (Linux) or NSSM (Windows), bound to `127.0.0.1:8080`.
5. **Expose** → nginx reverse proxy on your domain (see §5).
6. **Secure** → Certbot HTTPS + `LEAFNOTE_SECURE_COOKIES=true`.
7. **Access** → `https://notes.yourdomain.com` from anywhere.

---

**Enjoy your private, anywhere-accessible notebook!** 🍃
