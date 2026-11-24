# 🍃 Leafnote

A **private, self-hosted Markdown notepad** you can run on any Linux or Windows
VPS and reach from anywhere. It compiles to a **single static binary** with **zero
runtime dependencies** — no Node, no Python, no database. The entire web UI is
embedded inside the binary, and all of your notes live in one portable JSON file.

> Built with **Go + the standard library only** (no third-party packages) and a
> dependency-free frontend (plain HTML/CSS/JS, no build step).

## ✨ Features

- 📝 **Markdown editor** with live preview (Edit / Split / Preview modes)
- 🔍 **Full-text search** across titles, content, and tags (as you type)
- 🏷️ **Tags** with a sidebar tag cloud and one-click filtering
- 📌 **Pin** important notes · 🗂️ **Archive** · 🗑️ delete with undo-safe confirm
- 🔗 **Publish** any note to a public, read-only `/share/<token>` link
- 💾 **Autosave** with a live "Saving… / Saved" indicator
- 🌗 **Dark / light themes** and 8 accent colors
- ⌨️ **Command palette** (`Ctrl+K`) and keyboard shortcuts (`Ctrl+N`, `Ctrl+S`, `Ctrl+F`)
- ⬇️⬆️ **Export / import** backups (JSON or Markdown `.zip`)
- 🔐 **Password-protected** with salted PBKDF2 hashing and signed sessions
- 📱 **Responsive** layout (collapses gracefully on phones)

## 🚀 Quick start

Requires **Go 1.22+** to build (the server needs *no* Go installed to run).

```bash
# 1. Build (or cross-compile for your server — see setup.md)
go build -o leafnote .

# 2. Run
./leafnote
```

Open <http://localhost:8080>. On first run the console prints a **setup code**;
enter it (together with a username/password) in the browser to create your account.

See **[setup.md](setup.md)** for full VPS install, domain + HTTPS, and Docker guides.

## 🗂️ Project structure

```
leafnote/
├── main.go          # entry point, routing, embedded static server
├── store.go         # JSON file store (atomic writes, in-memory cache)
├── auth.go          # PBKDF2 password hashing + signed session tokens
├── handlers.go      # REST API + export/import
├── web/             # embedded frontend (HTML/CSS/JS, no build step)
│   ├── index.html
│   ├── app.css
│   ├── app.js
│   ├── markdown.js  # small XSS-safe Markdown renderer
│   ├── manifest.json
│   └── icon.svg
├── deploy/          # systemd unit + nginx example
├── Dockerfile
├── docker-compose.yml
├── Makefile
├── build.sh / build.ps1   # cross-compile helpers
└── setup.md
```

## ⚙️ Configuration

| Flag | Env var | Default | Purpose |
|------|---------|---------|---------|
| `-addr` | `LEAFNOTE_ADDR` | `:8080` | Listen address (e.g. `127.0.0.1:8080`) |
| `-data` | `LEAFNOTE_DATA` | `./leafnote-data.json` | Data file path |
| `-setup-token` | `LEAFNOTE_SETUP_TOKEN` | *(random)* | First-run setup code |
| `-secure-cookies` | `LEAFNOTE_SECURE_COOKIES=true` | `false` | Set `Secure` flag on cookies (enable behind HTTPS) |

## 📄 License

MIT — see [LICENSE](LICENSE). Open source, free for personal and commercial use.
