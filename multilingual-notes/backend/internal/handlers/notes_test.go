package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dukaandost/multilingual-notes-backend/internal/db"
)

func setupTestRouter(t *testing.T) http.Handler {
	t.Helper()

	dbPath := filepath.Join(t.TempDir(), "test.db")
	store, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("db.Open(%q) failed: %v", dbPath, err)
	}
	t.Cleanup(func() {
		_ = store.Close()
	})

	h := NewNotesHandler(store)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", h.Health)
	mux.HandleFunc("GET /api/notes", h.ListNotes)
	mux.HandleFunc("POST /api/notes", h.CreateNote)
	mux.HandleFunc("GET /api/notes/{id}", h.GetNote)
	mux.HandleFunc("PUT /api/notes/{id}", h.UpdateNote)
	mux.HandleFunc("DELETE /api/notes/{id}", h.DeleteNote)
	mux.HandleFunc("POST /api/notes/{id}/share", h.ShareNote)
	mux.HandleFunc("GET /api/share/{slug}", h.GetSharedNote)

	return mux
}

func doJSONRequest(t *testing.T, router http.Handler, method, target string, body any) *httptest.ResponseRecorder {
	t.Helper()

	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode request body: %v", err)
		}
	}

	req := httptest.NewRequest(method, target, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func decodeResponse[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()

	var out T
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode response (%s): %v", rec.Body.String(), err)
	}
	return out
}

func TestHealthAndSeededStarterNotes(t *testing.T) {
	router := setupTestRouter(t)

	healthRec := doJSONRequest(t, router, http.MethodGet, "/api/health", nil)
	if healthRec.Code != http.StatusOK {
		t.Fatalf("GET /api/health status = %d, want 200", healthRec.Code)
	}
	if ct := healthRec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Fatalf("Content-Type = %q, want application/json", ct)
	}
	healthBody := decodeResponse[map[string]string](t, healthRec)
	if healthBody["status"] != "ok" || healthBody["db"] != "sqlite" {
		t.Fatalf("unexpected health payload: %+v", healthBody)
	}

	listRec := doJSONRequest(t, router, http.MethodGet, "/api/notes", nil)
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes status = %d, want 200", listRec.Code)
	}
	listBody := decodeResponse[struct {
		Notes []db.Note `json:"notes"`
	}](t, listRec)
	if len(listBody.Notes) != 2 {
		t.Fatalf("seeded notes count = %d, want 2", len(listBody.Notes))
	}
}

func TestNoteCRUDAndFiltering(t *testing.T) {
	router := setupTestRouter(t)

	// Validation: empty title must return 400.
	badRec := doJSONRequest(t, router, http.MethodPost, "/api/notes", map[string]any{
		"title":      "   ",
		"content_md": "No title",
	})
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("POST /api/notes blank title status = %d, want 400", badRec.Code)
	}

	// Create Spanish note.
	esRec := doJSONRequest(t, router, http.MethodPost, "/api/notes", map[string]any{
		"title":      "Notas de Reunión",
		"content_md": "# Agenda\nRevisar lanzamiento",
		"language":   "es",
		"tags":       "reunion,equipo",
	})
	if esRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes (es) status = %d, want 201 (%s)", esRec.Code, esRec.Body.String())
	}
	esCreated := decodeResponse[struct {
		Note db.Note `json:"note"`
	}](t, esRec).Note
	if !strings.HasPrefix(esCreated.ID, "note-") {
		t.Fatalf("generated ID = %q, want note- prefix", esCreated.ID)
	}
	if esCreated.ShareSlug == "" || !esCreated.IsShared {
		t.Fatalf("expected non-empty share_slug and is_shared=true, got %+v", esCreated)
	}

	// Create Hindi note.
	hiRec := doJSONRequest(t, router, http.MethodPost, "/api/notes", map[string]any{
		"title":      "खरीदारी सूची",
		"content_md": "चावल और दाल",
		"language":   "hi",
		"tags":       "grocery,home",
	})
	if hiRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes (hi) status = %d, want 201", hiRec.Code)
	}
	hiCreated := decodeResponse[struct {
		Note db.Note `json:"note"`
	}](t, hiRec).Note

	// Filter by lang=es.
	langRec := doJSONRequest(t, router, http.MethodGet, "/api/notes?lang=es", nil)
	if langRec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes?lang=es status = %d, want 200", langRec.Code)
	}
	langNotes := decodeResponse[struct {
		Notes []db.Note `json:"notes"`
	}](t, langRec).Notes
	if len(langNotes) != 1 || langNotes[0].ID != esCreated.ID {
		t.Fatalf("lang=es returned %+v, want only %s", langNotes, esCreated.ID)
	}

	// Filter by query q matching content_md (case-insensitive).
	qRec := doJSONRequest(t, router, http.MethodGet, "/api/notes?q=agenda", nil)
	if qRec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes?q=agenda status = %d, want 200", qRec.Code)
	}
	qNotes := decodeResponse[struct {
		Notes []db.Note `json:"notes"`
	}](t, qRec).Notes
	if len(qNotes) != 1 || qNotes[0].ID != esCreated.ID {
		t.Fatalf("q=agenda returned %+v, want %s", qNotes, esCreated.ID)
	}

	// Combined filter q + lang matching Hindi note.
	bothRec := doJSONRequest(t, router, http.MethodGet, "/api/notes?q=grocery&lang=hi", nil)
	bothNotes := decodeResponse[struct {
		Notes []db.Note `json:"notes"`
	}](t, bothRec).Notes
	if len(bothNotes) != 1 || bothNotes[0].ID != hiCreated.ID {
		t.Fatalf("q=grocery&lang=hi returned %+v, want %s", bothNotes, hiCreated.ID)
	}

	// Mismatched filter returns empty slice [].
	emptyRec := doJSONRequest(t, router, http.MethodGet, "/api/notes?q=grocery&lang=es", nil)
	if !strings.Contains(emptyRec.Body.String(), `"notes":[]`) {
		t.Fatalf("expected empty JSON array for unmatched filter, got %s", emptyRec.Body.String())
	}

	// Get by ID.
	getRec := doJSONRequest(t, router, http.MethodGet, "/api/notes/"+esCreated.ID, nil)
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes/%s status = %d, want 200", esCreated.ID, getRec.Code)
	}
	fetched := decodeResponse[struct {
		Note db.Note `json:"note"`
	}](t, getRec).Note
	if fetched.Title != "Notas de Reunión" {
		t.Fatalf("fetched title = %q, want Notas de Reunión", fetched.Title)
	}

	// Get missing ID -> 404.
	missingRec := doJSONRequest(t, router, http.MethodGet, "/api/notes/note-does-not-exist", nil)
	if missingRec.Code != http.StatusNotFound {
		t.Fatalf("GET missing note status = %d, want 404", missingRec.Code)
	}

	// Update note.
	updateRec := doJSONRequest(t, router, http.MethodPut, "/api/notes/"+esCreated.ID, map[string]any{
		"title":      "Notas Actualizadas",
		"content_md": "# Agenda Actualizada\nTodo listo",
		"tags":       "reunion,listo",
	})
	if updateRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/notes/%s status = %d, want 200", esCreated.ID, updateRec.Code)
	}
	updated := decodeResponse[struct {
		Note db.Note `json:"note"`
	}](t, updateRec).Note
	if updated.Title != "Notas Actualizadas" || updated.Language != "es" {
		t.Fatalf("unexpected updated note: %+v", updated)
	}

	// Delete note.
	delRec := doJSONRequest(t, router, http.MethodDelete, "/api/notes/"+esCreated.ID, nil)
	if delRec.Code != http.StatusOK {
		t.Fatalf("DELETE /api/notes/%s status = %d, want 200", esCreated.ID, delRec.Code)
	}
	delBody := decodeResponse[struct {
		Deleted bool   `json:"deleted"`
		ID      string `json:"id"`
	}](t, delRec)
	if !delBody.Deleted || delBody.ID != esCreated.ID {
		t.Fatalf("unexpected delete response: %+v", delBody)
	}

	// Subsequent GET and DELETE return 404.
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/notes/"+esCreated.ID, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("GET deleted note status = %d, want 404", rec.Code)
	}
	if rec := doJSONRequest(t, router, http.MethodDelete, "/api/notes/"+esCreated.ID, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("second DELETE status = %d, want 404", rec.Code)
	}
}

func TestShareUnshareAndRegenerateSlug(t *testing.T) {
	router := setupTestRouter(t)

	createRec := doJSONRequest(t, router, http.MethodPost, "/api/notes", map[string]any{
		"title":      "Shareable Note",
		"content_md": "Public content",
		"language":   "en",
	})
	if createRec.Code != http.StatusCreated {
		t.Fatalf("create status = %d, want 201", createRec.Code)
	}
	created := decodeResponse[struct {
		Note db.Note `json:"note"`
	}](t, createRec).Note
	initialSlug := created.ShareSlug

	// Public share lookup succeeds while is_shared=true.
	shareGet := doJSONRequest(t, router, http.MethodGet, "/api/share/"+initialSlug, nil)
	if shareGet.Code != http.StatusOK {
		t.Fatalf("GET /api/share/%s status = %d, want 200", initialSlug, shareGet.Code)
	}

	// Unshare the note.
	unshareRec := doJSONRequest(t, router, http.MethodPost, "/api/notes/"+created.ID+"/share", map[string]any{
		"is_shared": false,
	})
	if unshareRec.Code != http.StatusOK {
		t.Fatalf("POST share(false) status = %d, want 200", unshareRec.Code)
	}
	unshareBody := decodeResponse[struct {
		Note      db.Note `json:"note"`
		ShareSlug string  `json:"share_slug"`
		SharePath string  `json:"share_path"`
	}](t, unshareRec)
	if unshareBody.Note.IsShared {
		t.Fatalf("expected is_shared=false after unshare")
	}
	if unshareBody.SharePath != "/share.html?slug="+initialSlug {
		t.Fatalf("share_path = %q, want /share.html?slug=%s", unshareBody.SharePath, initialSlug)
	}

	// Lookup via share slug must return 404 when unshared.
	unsharedLookup := doJSONRequest(t, router, http.MethodGet, "/api/share/"+initialSlug, nil)
	if unsharedLookup.Code != http.StatusNotFound {
		t.Fatalf("GET /api/share/%s when unshared status = %d, want 404", initialSlug, unsharedLookup.Code)
	}

	// Empty body re-enables sharing.
	reshareRec := doJSONRequest(t, router, http.MethodPost, "/api/notes/"+created.ID+"/share", nil)
	if reshareRec.Code != http.StatusOK {
		t.Fatalf("POST share (empty body) status = %d, want 200", reshareRec.Code)
	}
	reshareBody := decodeResponse[struct {
		Note db.Note `json:"note"`
	}](t, reshareRec)
	if !reshareBody.Note.IsShared {
		t.Fatalf("expected is_shared=true on empty share POST")
	}

	// Regenerate slug.
	regenRec := doJSONRequest(t, router, http.MethodPost, "/api/notes/"+created.ID+"/share", map[string]any{
		"regenerate": true,
	})
	if regenRec.Code != http.StatusOK {
		t.Fatalf("POST share(regenerate=true) status = %d, want 200", regenRec.Code)
	}
	regenBody := decodeResponse[struct {
		Note      db.Note `json:"note"`
		ShareSlug string  `json:"share_slug"`
		SharePath string  `json:"share_path"`
	}](t, regenRec)
	if regenBody.ShareSlug == "" || regenBody.ShareSlug == initialSlug {
		t.Fatalf("expected regenerated slug distinct from %q, got %q", initialSlug, regenBody.ShareSlug)
	}
	if regenBody.SharePath != "/share.html?slug="+regenBody.ShareSlug {
		t.Fatalf("share_path = %q, want /share.html?slug=%s", regenBody.SharePath, regenBody.ShareSlug)
	}

	// Old slug returns 404; new slug returns 200.
	if oldRec := doJSONRequest(t, router, http.MethodGet, "/api/share/"+initialSlug, nil); oldRec.Code != http.StatusNotFound {
		t.Fatalf("old slug status = %d, want 404", oldRec.Code)
	}
	if newRec := doJSONRequest(t, router, http.MethodGet, "/api/share/"+regenBody.ShareSlug, nil); newRec.Code != http.StatusOK {
		t.Fatalf("new slug status = %d, want 200", newRec.Code)
	}
}
