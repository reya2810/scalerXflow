package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/dukaandost/multilingual-notes-backend/internal/db"
)

// NotesHandler implements the HTTP JSON API endpoints for multilingual notes.
type NotesHandler struct {
	store *db.Store
}

// NewNotesHandler constructs a NotesHandler backed by the given SQLite store.
func NewNotesHandler(store *db.Store) *NotesHandler {
	return &NotesHandler{store: store}
}

type shareRequest struct {
	IsShared   *bool `json:"is_shared"`
	Regenerate bool  `json:"regenerate"`
}

// Health handles GET /api/health.
func (h *NotesHandler) Health(w http.ResponseWriter, _ *http.Request) {
	if err := h.store.Ping(); err != nil {
		writeError(w, http.StatusInternalServerError, "database unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"status": "ok",
		"db":     "sqlite",
	})
}

// ListNotes handles GET /api/notes with optional query parameters q and lang.
func (h *NotesHandler) ListNotes(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	lang := r.URL.Query().Get("lang")

	notes, err := h.store.ListNotes(q, lang)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list notes")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"notes": notes,
	})
}

// CreateNote handles POST /api/notes.
func (h *NotesHandler) CreateNote(w http.ResponseWriter, r *http.Request) {
	var input db.CreateNoteInput
	if err := decodeJSON(w, r, &input, false); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	note, err := h.store.CreateNote(input)
	if err != nil {
		handleStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"note": note,
	})
}

// GetNote handles GET /api/notes/{id}.
func (h *NotesHandler) GetNote(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "note id is required")
		return
	}

	note, err := h.store.GetNoteByID(id)
	if err != nil {
		handleStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"note": note,
	})
}

// UpdateNote handles PUT /api/notes/{id}.
func (h *NotesHandler) UpdateNote(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "note id is required")
		return
	}

	var input db.UpdateNoteInput
	if err := decodeJSON(w, r, &input, false); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	note, err := h.store.UpdateNote(id, input)
	if err != nil {
		handleStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"note": note,
	})
}

// DeleteNote handles DELETE /api/notes/{id}.
func (h *NotesHandler) DeleteNote(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "note id is required")
		return
	}

	if err := h.store.DeleteNote(id); err != nil {
		handleStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"deleted": true,
		"id":      id,
	})
}

// ShareNote handles POST /api/notes/{id}/share with optional JSON options.
func (h *NotesHandler) ShareNote(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "note id is required")
		return
	}

	var req shareRequest
	if err := decodeJSON(w, r, &req, true); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	note, err := h.store.UpdateShare(id, req.IsShared, req.Regenerate)
	if err != nil {
		handleStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"note":       note,
		"share_slug": note.ShareSlug,
		"share_path": "/share.html?slug=" + note.ShareSlug,
	})
}

// GetSharedNote handles GET /api/share/{slug}.
func (h *NotesHandler) GetSharedNote(w http.ResponseWriter, r *http.Request) {
	slug := strings.TrimSpace(r.PathValue("slug"))
	if slug == "" {
		writeError(w, http.StatusBadRequest, "share slug is required")
		return
	}

	note, err := h.store.GetNoteBySlug(slug)
	if err != nil {
		handleStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"note": note,
	})
}

func handleStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, db.ErrNotFound):
		writeError(w, http.StatusNotFound, "note not found")
	case errors.Is(err, db.ErrInvalidInput):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "internal server error")
	}
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any, allowEmpty bool) error {
	if r.Body == nil {
		if allowEmpty {
			return nil
		}
		return errors.New("request body is required")
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) && allowEmpty {
			return nil
		}
		return errors.New("invalid JSON request body")
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		return errors.New("request body must contain a single JSON object")
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{
		"error": message,
	})
}
