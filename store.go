package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

// Note is a single note stored on disk.
type Note struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Content    string   `json:"content"`
	Tags       []string `json:"tags"`
	Pinned     bool     `json:"pinned"`
	Archived   bool     `json:"archived"`
	Published  bool     `json:"published"`
	ShareToken string   `json:"shareToken,omitempty"`
	CreatedAt  int64    `json:"createdAt"`
	UpdatedAt  int64    `json:"updatedAt"`
}

// Settings holds user preferences persisted in the database.
type Settings struct {
	Theme         string `json:"theme"`
	Accent        string `json:"accent"`
	DefaultView   string `json:"defaultView"`
	AutosaveDelay int    `json:"autosaveDelay"`
}

// User is the single account that protects the app.
type User struct {
	Username     string `json:"username"`
	PasswordHash string `json:"passwordHash"`
	Salt         string `json:"salt"`
	Iterations   int    `json:"iterations"`
}

// Database is the top-level document persisted to the data file.
type Database struct {
	Version    int      `json:"version"`
	SessionKey string   `json:"sessionKey"`
	User       *User    `json:"user,omitempty"`
	Settings   Settings `json:"settings"`
	Notes      []Note   `json:"notes"`
}

// Store holds the in-memory database and persists it to a single JSON file.
type Store struct {
	mu   sync.RWMutex
	path string
	db   Database
}

func defaultDatabase() Database {
	return Database{
		Version:    1,
		SessionKey: randomHex(32),
		Settings: Settings{
			Theme:         "dark",
			Accent:        "indigo",
			DefaultView:   "split",
			AutosaveDelay: 800,
		},
		Notes: []Note{},
	}
}

func openStore(path string) (*Store, error) {
	s := &Store{path: path}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		s.db = defaultDatabase()
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	var db Database
	if err := json.Unmarshal(data, &db); err != nil {
		return nil, err
	}
	normalizeDatabase(&db)
	s.db = db
	return s, nil
}

func normalizeDatabase(db *Database) {
	if db.Version == 0 {
		db.Version = 1
	}
	if db.SessionKey == "" {
		db.SessionKey = randomHex(32)
	}
	if db.Settings.Theme == "" {
		db.Settings.Theme = "dark"
	}
	if db.Settings.Accent == "" {
		db.Settings.Accent = "indigo"
	}
	if db.Settings.DefaultView == "" {
		db.Settings.DefaultView = "split"
	}
	if db.Settings.AutosaveDelay == 0 {
		db.Settings.AutosaveDelay = 800
	}
	if db.Notes == nil {
		db.Notes = []Note{}
	}
}

// save writes the database atomically to disk.
func (s *Store) save() error {
	data, err := json.MarshalIndent(s.db, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".leafnote-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmpName, 0o600); err != nil {
		return err
	}
	return os.Rename(tmpName, s.path)
}

// --- read access ---

func (s *Store) configured() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.db.User != nil
}

func (s *Store) sessionKey() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.db.SessionKey
}

func (s *Store) user() *User {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.db.User == nil {
		return nil
	}
	u := *s.db.User
	return &u
}

func (s *Store) settings() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.db.Settings
}

func (s *Store) notes() []Note {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Note, len(s.db.Notes))
	copy(out, s.db.Notes)
	return out
}

func (s *Store) notesSorted() []Note {
	notes := s.notes()
	sort.SliceStable(notes, func(i, j int) bool {
		if notes[i].Pinned != notes[j].Pinned {
			return notes[i].Pinned
		}
		return notes[i].UpdatedAt > notes[j].UpdatedAt
	})
	return notes
}

func (s *Store) note(id string) (Note, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, n := range s.db.Notes {
		if n.ID == id {
			return n, true
		}
	}
	return Note{}, false
}

// --- write access ---

func (s *Store) setUser(u *User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.db.User = u
	return s.save()
}

func (s *Store) updateSettings(st Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.db.Settings = st
	return s.save()
}

func (s *Store) addNote(n Note) (Note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	normalizeNote(&n)
	s.db.Notes = append(s.db.Notes, n)
	if err := s.save(); err != nil {
		return Note{}, err
	}
	return n, nil
}

func (s *Store) updateNote(n Note) (Note, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.db.Notes {
		if s.db.Notes[i].ID == n.ID {
			old := s.db.Notes[i]
			n.CreatedAt = old.CreatedAt
			n.ShareToken = old.ShareToken
			if n.Published && n.ShareToken == "" {
				n.ShareToken = randomToken(9)
			}
			n.UpdatedAt = time.Now().UnixMilli()
			normalizeNote(&n)
			s.db.Notes[i] = n
			if err := s.save(); err != nil {
				return Note{}, false, err
			}
			return n, true, nil
		}
	}
	return Note{}, false, nil
}

func (s *Store) patchNote(id string, fn func(*Note)) (Note, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.db.Notes {
		if s.db.Notes[i].ID == id {
			n := s.db.Notes[i]
			fn(&n)
			n.UpdatedAt = time.Now().UnixMilli()
			normalizeNote(&n)
			s.db.Notes[i] = n
			if err := s.save(); err != nil {
				return Note{}, false, err
			}
			return n, true, nil
		}
	}
	return Note{}, false, nil
}

func (s *Store) deleteNote(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.db.Notes {
		if s.db.Notes[i].ID == id {
			s.db.Notes = append(s.db.Notes[:i], s.db.Notes[i+1:]...)
			if err := s.save(); err != nil {
				return false, err
			}
			return true, nil
		}
	}
	return false, nil
}

func (s *Store) importNotes(in []Note, replace bool) (int, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UnixMilli()
	if replace {
		s.db.Notes = []Note{}
	}
	added, updated := 0, 0
	for _, n := range in {
		if n.ID == "" {
			n.ID = randomToken(9)
		}
		if n.CreatedAt == 0 {
			n.CreatedAt = now
		}
		n.UpdatedAt = now
		normalizeNote(&n)
		found := false
		for i := range s.db.Notes {
			if s.db.Notes[i].ID == n.ID {
				s.db.Notes[i] = n
				updated++
				found = true
				break
			}
		}
		if !found {
			s.db.Notes = append(s.db.Notes, n)
			added++
		}
	}
	if err := s.save(); err != nil {
		return 0, 0, err
	}
	return added, updated, nil
}

func normalizeNote(n *Note) {
	if n.Tags == nil {
		n.Tags = []string{}
	}
}
