package main

import (
	"archive/zip"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func readJSON(r *http.Request, v interface{}) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 20<<20))
	return dec.Decode(v)
}

func containsFold(items []string, v string) bool {
	for _, it := range items {
		if strings.EqualFold(it, v) {
			return true
		}
	}
	return false
}

func sanitizeFilename(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return "untitled"
	}
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == ' ':
			b.WriteByte('-')
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_':
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "untitled"
	}
	return b.String()
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"ok": "true", "app": "leafnote", "version": version})
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"configured": s.store.configured()})
}

func (s *Server) handleSetup(w http.ResponseWriter, r *http.Request) {
	s.setupMu.Lock()
	defer s.setupMu.Unlock()

	if s.store.configured() {
		writeError(w, http.StatusConflict, "account already configured")
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Token    string `json:"token"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if len(req.Username) < 3 || len(req.Username) > 32 {
		writeError(w, http.StatusBadRequest, "username must be 3-32 characters")
		return
	}
	if len(req.Password) < 8 {
		writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	if s.setupToken == "" || subtle.ConstantTimeCompare([]byte(req.Token), []byte(s.setupToken)) != 1 {
		writeError(w, http.StatusForbidden, "invalid setup code")
		return
	}
	salt, hash, iter := hashPassword(req.Password)
	u := &User{Username: req.Username, PasswordHash: hash, Salt: salt, Iterations: iter}
	if err := s.store.setUser(u); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save account")
		return
	}
	s.setupToken = ""
	s.setSessionCookie(w, s.signSession(req.Username))
	writeJSON(w, http.StatusOK, map[string]string{"username": req.Username})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	u := s.store.user()
	if u == nil {
		writeError(w, http.StatusBadRequest, "account not set up yet")
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	userOK := subtle.ConstantTimeCompare([]byte(req.Username), []byte(u.Username)) == 1
	passOK := verifyPassword(req.Password, u.Salt, u.PasswordHash, u.Iterations)
	if !userOK || !passOK {
		writeError(w, http.StatusUnauthorized, "invalid username or password")
		return
	}
	s.setSessionCookie(w, s.signSession(u.Username))
	writeJSON(w, http.StatusOK, map[string]string{"username": u.Username})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	s.clearSessionCookie(w)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	u := s.store.user()
	username := ""
	if u != nil {
		username = u.Username
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"username": username,
		"settings": s.store.settings(),
		"version":  version,
	})
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	u := s.store.user()
	if u == nil {
		writeError(w, http.StatusBadRequest, "account not set up")
		return
	}
	var req struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if !verifyPassword(req.CurrentPassword, u.Salt, u.PasswordHash, u.Iterations) {
		writeError(w, http.StatusUnauthorized, "current password is incorrect")
		return
	}
	if len(req.NewPassword) < 8 {
		writeError(w, http.StatusBadRequest, "new password must be at least 8 characters")
		return
	}
	salt, hash, iter := hashPassword(req.NewPassword)
	updated := &User{Username: u.Username, PasswordHash: hash, Salt: salt, Iterations: iter}
	if err := s.store.setUser(updated); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save password")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.store.settings())
}

func (s *Server) handlePutSettings(w http.ResponseWriter, r *http.Request) {
	st := s.store.settings()
	var req Settings
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.Theme != "" {
		st.Theme = req.Theme
	}
	if req.Accent != "" {
		st.Accent = req.Accent
	}
	if req.DefaultView != "" {
		st.DefaultView = req.DefaultView
	}
	if req.AutosaveDelay > 0 {
		st.AutosaveDelay = req.AutosaveDelay
	}
	if err := s.store.updateSettings(st); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save settings")
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleListNotes(w http.ResponseWriter, r *http.Request) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	tag := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("tag")))
	filter := r.URL.Query().Get("filter")

	notes := s.store.notesSorted()
	out := make([]Note, 0, len(notes))
	for _, n := range notes {
		if filter == "pinned" && !n.Pinned {
			continue
		}
		if filter == "archived" && !n.Archived {
			continue
		}
		if filter != "archived" && n.Archived {
			continue
		}
		if tag != "" && !containsFold(n.Tags, tag) {
			continue
		}
		if q != "" {
			hay := strings.ToLower(n.Title + "\n" + n.Content + "\n" + strings.Join(n.Tags, " "))
			if !strings.Contains(hay, q) {
				continue
			}
		}
		out = append(out, n)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleCreateNote(w http.ResponseWriter, r *http.Request) {
	var req Note
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	now := time.Now().UnixMilli()
	req.ID = randomToken(9)
	req.CreatedAt = now
	req.UpdatedAt = now
	if req.Tags == nil {
		req.Tags = []string{}
	}
	n, err := s.store.addNote(req)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save note")
		return
	}
	writeJSON(w, http.StatusCreated, n)
}

func (s *Server) handleGetNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	n, ok := s.store.note(id)
	if !ok {
		writeError(w, http.StatusNotFound, "note not found")
		return
	}
	writeJSON(w, http.StatusOK, n)
}

func (s *Server) handleUpdateNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req Note
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.ID = id
	if req.Tags == nil {
		req.Tags = []string{}
	}
	n, ok, err := s.store.updateNote(req)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save note")
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "note not found")
		return
	}
	writeJSON(w, http.StatusOK, n)
}

func (s *Server) handlePatchNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req struct {
		Pinned    *bool `json:"pinned"`
		Archived  *bool `json:"archived"`
		Published *bool `json:"published"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	n, ok, err := s.store.patchNote(id, func(n *Note) {
		if req.Pinned != nil {
			n.Pinned = *req.Pinned
		}
		if req.Archived != nil {
			n.Archived = *req.Archived
		}
		if req.Published != nil {
			n.Published = *req.Published
			if n.Published && n.ShareToken == "" {
				n.ShareToken = randomToken(9)
			}
		}
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update note")
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "note not found")
		return
	}
	writeJSON(w, http.StatusOK, n)
}

func (s *Server) handleDeleteNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	ok, err := s.store.deleteNote(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to delete note")
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "note not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleShare(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	for _, n := range s.store.notes() {
		if n.Published && n.ShareToken == token {
			writeJSON(w, http.StatusOK, map[string]interface{}{
				"title":     n.Title,
				"content":   n.Content,
				"tags":      n.Tags,
				"updatedAt": n.UpdatedAt,
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "note not found")
}

func (s *Server) handleExport(w http.ResponseWriter, r *http.Request) {
	format := strings.ToLower(r.URL.Query().Get("format"))
	stamp := time.Now().Format("20060102-150405")

	if format == "markdown" || format == "md" || format == "zip" {
		notes := s.store.notesSorted()
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"leafnote-notes-%s.zip\"", stamp))
		zw := zip.NewWriter(w)
		used := map[string]int{}
		for _, n := range notes {
			base := sanitizeFilename(n.Title)
			used[base]++
			name := base
			if used[base] > 1 {
				name = fmt.Sprintf("%s-%d", base, used[base])
			}
			fw, err := zw.Create("notes/" + name + ".md")
			if err != nil {
				continue
			}
			var b strings.Builder
			b.WriteString("# " + n.Title + "\n\n")
			if len(n.Tags) > 0 {
				b.WriteString("> Tags: " + strings.Join(n.Tags, ", ") + "\n\n")
			}
			b.WriteString(n.Content + "\n")
			_, _ = io.WriteString(fw, b.String())
		}
		_ = zw.Close()
		return
	}

	data, err := json.MarshalIndent(s.store.notes(), "", "  ")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to export")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"leafnote-backup-%s.json\"", stamp))
	_, _ = w.Write(data)
}

func (s *Server) handleImport(w http.ResponseWriter, r *http.Request) {
	replace := r.URL.Query().Get("mode") == "replace"
	var raw json.RawMessage
	if err := readJSON(r, &raw); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	var notes []Note
	if err := json.Unmarshal(raw, &notes); err != nil {
		var db struct {
			Notes []Note `json:"notes"`
		}
		if err := json.Unmarshal(raw, &db); err != nil {
			writeError(w, http.StatusBadRequest, "unrecognized import format (expected a notes array or a backup object)")
			return
		}
		notes = db.Notes
	}
	added, updated, err := s.store.importNotes(notes, replace)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to import notes")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"added":   added,
		"updated": updated,
		"total":   len(notes),
	})
}
