package db

import (
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

var (
	// ErrNotFound is returned when a requested note does not exist or is not shared.
	ErrNotFound = errors.New("note not found")
	// ErrInvalidInput is returned when caller input fails validation.
	ErrInvalidInput = errors.New("invalid input")
)

const noteSelectColumns = `id, share_slug, title, content_md, language, tags, is_shared, created_at, updated_at`

// Note represents a multilingual Markdown note stored in SQLite.
type Note struct {
	ID        string `json:"id"`
	ShareSlug string `json:"share_slug"`
	Title     string `json:"title"`
	ContentMD string `json:"content_md"`
	Language  string `json:"language"`
	Tags      string `json:"tags"`
	IsShared  bool   `json:"is_shared"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

// CreateNoteInput holds fields for creating a new note.
type CreateNoteInput struct {
	Title     string `json:"title"`
	ContentMD string `json:"content_md"`
	Language  string `json:"language"`
	Tags      string `json:"tags"`
	IsShared  *bool  `json:"is_shared"`
}

// UpdateNoteInput holds fields for updating an existing note.
type UpdateNoteInput struct {
	Title     *string `json:"title"`
	ContentMD *string `json:"content_md"`
	Language  *string `json:"language"`
	Tags      *string `json:"tags"`
	IsShared  *bool   `json:"is_shared"`
}

// Store wraps a SQLite database connection for notes persistence.
type Store struct {
	db *sql.DB
}

// Open initializes the SQLite database at dbPath, runs pragmas and migrations,
// and seeds starter notes if the notes table is empty.
func Open(dbPath string) (*Store, error) {
	if strings.TrimSpace(dbPath) == "" {
		return nil, errors.New("dbPath cannot be empty")
	}

	if dbPath != ":memory:" && !strings.HasPrefix(dbPath, "file:") {
		dir := filepath.Dir(dbPath)
		if dir != "." && dir != "" {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, fmt.Errorf("create database directory: %w", err)
			}
		}
	}

	sqlDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// SQLite allows a single writer at a time; capping open connections avoids
	// in-process write contention and keeps :memory: databases consistent.
	sqlDB.SetMaxOpenConns(1)

	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	store := &Store{db: sqlDB}
	if err := store.initSchema(); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}

	return store, nil
}

// Close closes the underlying database connection.
func (s *Store) Close() error {
	if s.db == nil {
		return nil
	}
	return s.db.Close()
}

// Ping verifies database connectivity.
func (s *Store) Ping() error {
	return s.db.Ping()
}

func (s *Store) initSchema() error {
	pragmas := []string{
		`PRAGMA journal_mode=WAL;`,
		`PRAGMA busy_timeout=5000;`,
	}
	for _, p := range pragmas {
		if _, err := s.db.Exec(p); err != nil {
			return fmt.Errorf("apply pragma %q: %w", p, err)
		}
	}

	schema := `
	CREATE TABLE IF NOT EXISTS notes (
		id TEXT PRIMARY KEY,
		share_slug TEXT UNIQUE NOT NULL,
		title TEXT NOT NULL,
		content_md TEXT NOT NULL,
		language TEXT NOT NULL DEFAULT 'en',
		tags TEXT NOT NULL DEFAULT '',
		is_shared INTEGER NOT NULL DEFAULT 1,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS idx_notes_share_slug ON notes(share_slug);
	CREATE INDEX IF NOT EXISTS idx_notes_updated_at ON notes(updated_at DESC);
	`
	if _, err := s.db.Exec(schema); err != nil {
		return fmt.Errorf("create schema: %w", err)
	}

	return s.seedStarterNotes()
}

func (s *Store) seedStarterNotes() error {
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM notes`).Scan(&count); err != nil {
		return fmt.Errorf("count notes: %w", err)
	}
	if count > 0 {
		return nil
	}

	now := time.Now().UTC()
	earlier := now.Add(-1 * time.Minute).Format(time.RFC3339Nano)
	latest := now.Format(time.RFC3339Nano)

	starters := []Note{
		{
			ID:        "note-welcome-guide",
			ShareSlug: "welcome-markdown-guide",
			Title:     "Welcome & Markdown Formatting Guide",
			ContentMD: `# Welcome to Multilingual Notes

Write notes in **any language** with live Markdown formatting and instant shareable links.

## Formatting Quick Reference

- **Bold text** using ` + "`**bold**`" + `
- *Italic text* using ` + "`*italic*`" + `
- Inline ` + "`code`" + ` and fenced code blocks
- > Blockquotes for key takeaways

` + "```go\n" + `fmt.Println("Hello, Multilingual Notes!")
` + "```" + `

### Sharing Notes

Use the **Share** button to copy a public read-only link or toggle sharing off anytime.`,
			Language:  "en",
			Tags:      "guide,markdown,welcome",
			IsShared:  true,
			CreatedAt: latest,
			UpdatedAt: latest,
		},
		{
			ID:        "note-sample-checklist",
			ShareSlug: "sample-checklist",
			Title:     "Sample Project Checklist",
			ContentMD: `# Sample Project Checklist

Track milestones, multilingual drafts, and release tasks in one place.

## Launch Tasks

- [x] Set up local SQLite storage
- [x] Draft project overview in English
- [ ] Translate announcement into Spanish (` + "`es`" + `) and Hindi (` + "`hi`" + `)
- [ ] Review public share link before publishing

## Notes

Keep tags comma-separated (for example: ` + "`checklist,launch,team`" + `) to filter quickly.`,
			Language:  "en",
			Tags:      "checklist,sample,tasks",
			IsShared:  true,
			CreatedAt: earlier,
			UpdatedAt: earlier,
		},
	}

	const insertSQL = `
		INSERT INTO notes (id, share_slug, title, content_md, language, tags, is_shared, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`
	for _, n := range starters {
		if _, err := s.db.Exec(
			insertSQL,
			n.ID,
			n.ShareSlug,
			n.Title,
			n.ContentMD,
			n.Language,
			n.Tags,
			boolToInt(n.IsShared),
			n.CreatedAt,
			n.UpdatedAt,
		); err != nil {
			return fmt.Errorf("seed starter note %s: %w", n.ID, err)
		}
	}

	return nil
}

// ListNotes returns notes ordered by updated_at descending, optionally filtered
// by a search query q (matched against title, content_md, and tags) and language lang.
func (s *Store) ListNotes(q, lang string) ([]Note, error) {
	q = strings.TrimSpace(q)
	lang = strings.TrimSpace(lang)

	var conditions []string
	var args []any

	if q != "" {
		pattern := "%" + escapeLike(q) + "%"
		conditions = append(
			conditions,
			`(LOWER(title) LIKE LOWER(?) ESCAPE '\' OR LOWER(content_md) LIKE LOWER(?) ESCAPE '\' OR LOWER(tags) LIKE LOWER(?) ESCAPE '\')`,
		)
		args = append(args, pattern, pattern, pattern)
	}

	if lang != "" && !strings.EqualFold(lang, "all") {
		conditions = append(conditions, `LOWER(language) = LOWER(?)`)
		args = append(args, lang)
	}

	query := `SELECT ` + noteSelectColumns + ` FROM notes`
	if len(conditions) > 0 {
		query += ` WHERE ` + strings.Join(conditions, " AND ")
	}
	query += ` ORDER BY updated_at DESC, created_at DESC`

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list notes: %w", err)
	}
	defer rows.Close()

	notes := make([]Note, 0)
	for rows.Next() {
		n, err := scanNote(rows)
		if err != nil {
			return nil, fmt.Errorf("scan note: %w", err)
		}
		notes = append(notes, n)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate notes: %w", err)
	}

	return notes, nil
}

// GetNoteByID retrieves a single note by its primary ID.
func (s *Store) GetNoteByID(id string) (Note, error) {
	query := `SELECT ` + noteSelectColumns + ` FROM notes WHERE id = ?`
	n, err := scanNote(s.db.QueryRow(query, id))
	if err != nil {
		return Note{}, err
	}
	return n, nil
}

// GetNoteBySlug retrieves a shared note by its share_slug (requires is_shared = 1).
func (s *Store) GetNoteBySlug(slug string) (Note, error) {
	query := `SELECT ` + noteSelectColumns + ` FROM notes WHERE share_slug = ? AND is_shared = 1`
	n, err := scanNote(s.db.QueryRow(query, slug))
	if err != nil {
		return Note{}, err
	}
	return n, nil
}

// CreateNote inserts a new note with generated ID and URL-safe share slug.
func (s *Store) CreateNote(input CreateNoteInput) (Note, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return Note{}, fmt.Errorf("%w: title is required", ErrInvalidInput)
	}

	lang := strings.TrimSpace(input.Language)
	if lang == "" {
		lang = "en"
	}

	isShared := true
	if input.IsShared != nil {
		isShared = *input.IsShared
	}

	id, err := generateID()
	if err != nil {
		return Note{}, fmt.Errorf("generate note id: %w", err)
	}
	slug, err := generateShareSlug()
	if err != nil {
		return Note{}, fmt.Errorf("generate share slug: %w", err)
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	note := Note{
		ID:        id,
		ShareSlug: slug,
		Title:     title,
		ContentMD: input.ContentMD,
		Language:  lang,
		Tags:      strings.TrimSpace(input.Tags),
		IsShared:  isShared,
		CreatedAt: now,
		UpdatedAt: now,
	}

	const insertSQL = `
		INSERT INTO notes (id, share_slug, title, content_md, language, tags, is_shared, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`
	if _, err := s.db.Exec(
		insertSQL,
		note.ID,
		note.ShareSlug,
		note.Title,
		note.ContentMD,
		note.Language,
		note.Tags,
		boolToInt(note.IsShared),
		note.CreatedAt,
		note.UpdatedAt,
	); err != nil {
		return Note{}, fmt.Errorf("insert note: %w", err)
	}

	return note, nil
}

// UpdateNote updates an existing note's mutable fields and refreshes updated_at.
func (s *Store) UpdateNote(id string, input UpdateNoteInput) (Note, error) {
	note, err := s.GetNoteByID(id)
	if err != nil {
		return Note{}, err
	}

	if input.Title != nil {
		trimmed := strings.TrimSpace(*input.Title)
		if trimmed == "" {
			return Note{}, fmt.Errorf("%w: title cannot be empty", ErrInvalidInput)
		}
		note.Title = trimmed
	}
	if input.ContentMD != nil {
		note.ContentMD = *input.ContentMD
	}
	if input.Language != nil {
		trimmed := strings.TrimSpace(*input.Language)
		if trimmed == "" {
			trimmed = "en"
		}
		note.Language = trimmed
	}
	if input.Tags != nil {
		note.Tags = strings.TrimSpace(*input.Tags)
	}
	if input.IsShared != nil {
		note.IsShared = *input.IsShared
	}

	note.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)

	const updateSQL = `
		UPDATE notes
		SET title = ?, content_md = ?, language = ?, tags = ?, is_shared = ?, updated_at = ?
		WHERE id = ?
	`
	if _, err := s.db.Exec(
		updateSQL,
		note.Title,
		note.ContentMD,
		note.Language,
		note.Tags,
		boolToInt(note.IsShared),
		note.UpdatedAt,
		note.ID,
	); err != nil {
		return Note{}, fmt.Errorf("update note: %w", err)
	}

	return note, nil
}

// DeleteNote removes a note by ID, returning ErrNotFound if no row existed.
func (s *Store) DeleteNote(id string) error {
	res, err := s.db.Exec(`DELETE FROM notes WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete note: %w", err)
	}
	rows, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("check deleted rows: %w", err)
	}
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdateShare updates sharing visibility and optionally rotates the share_slug.
// When isShared is nil and regenerateSlug is false, sharing is enabled (true).
func (s *Store) UpdateShare(id string, isShared *bool, regenerateSlug bool) (Note, error) {
	note, err := s.GetNoteByID(id)
	if err != nil {
		return Note{}, err
	}

	if isShared != nil {
		note.IsShared = *isShared
	} else if !regenerateSlug {
		note.IsShared = true
	}

	if regenerateSlug {
		slug, err := generateShareSlug()
		if err != nil {
			return Note{}, fmt.Errorf("regenerate share slug: %w", err)
		}
		note.ShareSlug = slug
	}

	note.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)

	const updateSQL = `
		UPDATE notes
		SET share_slug = ?, is_shared = ?, updated_at = ?
		WHERE id = ?
	`
	if _, err := s.db.Exec(
		updateSQL,
		note.ShareSlug,
		boolToInt(note.IsShared),
		note.UpdatedAt,
		note.ID,
	); err != nil {
		return Note{}, fmt.Errorf("update share settings: %w", err)
	}

	return note, nil
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanNote(s rowScanner) (Note, error) {
	var n Note
	var isShared int
	err := s.Scan(
		&n.ID,
		&n.ShareSlug,
		&n.Title,
		&n.ContentMD,
		&n.Language,
		&n.Tags,
		&isShared,
		&n.CreatedAt,
		&n.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Note{}, ErrNotFound
		}
		return Note{}, err
	}
	n.IsShared = isShared != 0
	return n, nil
}

func generateID() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "note-" + hex.EncodeToString(b), nil
}

func generateShareSlug() (string, error) {
	b := make([]byte, 9)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func escapeLike(s string) string {
	return likeEscaper.Replace(s)
}
