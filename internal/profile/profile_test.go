package profile

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
)

func profileBytes(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestProfileFileSizeLimit(t *testing.T) {
	path := filepath.Join(t.TempDir(), "profile with spaces", "connections.json")
	store := NewStore(path)
	saved, err := store.Save(Connection{Host: "boundary.example"})
	if err != nil {
		t.Fatal(err)
	}
	// Grow the real serialized file to the limit, including its trailing newline.
	saved.Name += strings.Repeat("x", maxConnectionsFileSize-len(profileBytes(t, path)))
	if _, err := store.Save(saved); err != nil {
		t.Fatal(err)
	}
	atLimit := profileBytes(t, path)
	if len(atLimit) != maxConnectionsFileSize || atLimit[len(atLimit)-1] != '\n' {
		t.Fatalf("unexpected boundary file size or missing newline: %d bytes", len(atLimit))
	}
	saved.Name += "x"
	if _, err := store.Save(saved); err == nil {
		t.Fatal("save exceeded the file size limit by one byte")
	}
	if !bytes.Equal(profileBytes(t, path), atLimit) {
		t.Fatal("oversized save changed the previous file")
	}
	if connections, err := NewStore(path).List(); err != nil || len(connections) != 1 || connections[0].ID != saved.ID {
		t.Fatalf("reload at size limit: %v", err)
	}
	if err := os.WriteFile(path, append(atLimit, ' '), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.List(); err == nil {
		t.Fatal("read accepted an oversized profile")
	}
}

func TestSessionLoggingFieldsAreOptionalAndPersistent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	legacy := []byte(`{"version":1,"connections":[{"id":"old","name":"Legacy","host":"legacy.example"}],"folders":[]}`)
	if err := os.WriteFile(path, legacy, 0o600); err != nil {
		t.Fatal(err)
	}
	store := NewStore(path)
	connections, err := store.List()
	if err != nil {
		t.Fatalf("read legacy profile: %v", err)
	}
	if len(connections) != 1 || connections[0].LogOutput {
		t.Fatalf("legacy connections = %+v", connections)
	}
	settings, err := store.LoggingSettings()
	if err != nil || settings != nil {
		t.Fatalf("legacy logging settings = %+v, error = %v; want nil", settings, err)
	}

	connections[0].LogOutput = true
	if _, err := store.Save(connections[0]); err != nil {
		t.Fatal(err)
	}
	wantSettings := SessionLoggingSettings{
		Directory: filepath.Join(t.TempDir(), "logs"),
	}
	if err := store.SaveLoggingSettings(wantSettings); err != nil {
		t.Fatal(err)
	}

	gotConnections, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	gotSettings, err := store.LoggingSettings()
	if err != nil {
		t.Fatal(err)
	}
	if len(gotConnections) != 1 || !gotConnections[0].LogOutput {
		t.Fatalf("saved logOutput preference = %+v", gotConnections)
	}
	if gotSettings == nil || *gotSettings != wantSettings {
		t.Fatalf("saved logging settings = %+v, want %+v", gotSettings, wantSettings)
	}
}

func TestStoreRejectsUnsupportedFileVersions(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	for _, version := range []int{0, 2} {
		data := []byte(`{"version":` + strconv.Itoa(version) + `,"connections":[],"folders":[]}`)
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := NewStore(path).List(); err == nil {
			t.Errorf("accepted profile version %d", version)
		}
	}
}

func TestProfileOperationsWaitForFileLock(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	store := NewStore(path)
	if _, err := store.Save(Connection{Name: "Kept", Host: "kept.example"}); err != nil {
		t.Fatal(err)
	}
	lockFile, err := acquireFileLock(path)
	if err != nil {
		t.Fatal(err)
	}

	// The lock uses nonblocking system calls and sleeps between attempts.
	// Wait for the writer to block on its retry timer before releasing the lock.
	synctest.Test(t, func(t *testing.T) {
		result := make(chan error, 1)
		go func() {
			_, err := store.Save(Connection{Host: "added.example"})
			result <- err
		}()
		synctest.Wait()
		releaseFileLock(lockFile)
		if len(result) != 0 {
			t.Fatalf("writer bypassed the file lock: %v", <-result)
		}
		if err := <-result; err != nil {
			t.Fatal(err)
		}
	})
	connections, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(connections) != 2 {
		t.Fatalf("connections = %+v", connections)
	}
}

func TestAnswerOnboardingPreservesSavedConnections(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	store := NewStore(path)
	saved, err := store.Save(Connection{Host: "saved.example"})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.AnswerSSHConfigImport(); err != nil {
		t.Fatal(err)
	}
	var written fileFormat
	if err := json.Unmarshal(profileBytes(t, path), &written); err != nil {
		t.Fatal(err)
	}
	if written.Version != 1 || len(written.Connections) != 1 || written.Connections[0].ID != saved.ID || written.Connections[0].Host != saved.Host {
		t.Fatalf("unexpected saved profile: %+v", written)
	}
	if state, err := store.Onboarding(); err != nil || !state.SSHConfigImportAnswered {
		t.Fatalf("state = %+v, err = %v", state, err)
	}
}

func TestCurrentFoldersNormalizeInFirstSeenOrder(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	data, err := json.Marshal(fileFormat{
		Version: currentFileVersion,
		Connections: []Connection{
			{ID: "one", Folder: "Team / Production", Name: "One", Host: "one.example"},
			{ID: "two", Folder: "Archive", Name: "Two", Host: "two.example"},
			{ID: "three", Folder: "Team / Staging", Name: "Three", Host: "three.example"},
		},
		Folders: []string{},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	store := NewStore(path)
	folders, err := store.Folders()
	if err != nil {
		t.Fatal(err)
	}
	wantFolders := []string{"Team", "Team/Production", "Archive", "Team/Staging"}
	if !slices.Equal(folders, wantFolders) {
		t.Fatalf("folders = %#v, want %#v", folders, wantFolders)
	}
	connections, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if got := []string{connections[0].Folder, connections[1].Folder, connections[2].Folder}; !slices.Equal(got, []string{"Team/Production", "Archive", "Team/Staging"}) {
		t.Fatalf("connection folders = %#v", got)
	}
}

func TestNormalizeFolderPath(t *testing.T) {
	for input, want := range map[string]string{"  ": "", " Team / Production ": "Team/Production"} {
		if got, err := NormalizeFolderPath(input); err != nil || got != want {
			t.Errorf("NormalizeFolderPath(%q) = %q, %v, want %q", input, got, err, want)
		}
	}
	for _, invalid := range []string{"Team//Production", "/Team", "Team/../Production", "Team\tProduction", strings.Repeat("x", maxFolderPathBytes+1)} {
		if _, err := NormalizeFolderPath(invalid); err == nil {
			t.Errorf("accepted folder %q", invalid)
		}
	}
}

func TestSaveMoveAndImportPersistFolderAncestors(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "connections.json"))
	saved, err := store.Save(Connection{Folder: "Team / Production", Host: "one.example"})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Move([]string{saved.ID}, "Archive / 2026"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.ImportSSHConfig([]Connection{
		{Name: "alias", Host: "alias", Folder: "Imported/Work", Provenance: &Provenance{SSHConfigAlias: "alias"}},
	}, false); err != nil {
		t.Fatal(err)
	}
	folders, err := store.Folders()
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"Team", "Team/Production", "Archive", "Archive/2026", "Imported", "Imported/Work"}
	if !slices.Equal(folders, want) {
		t.Fatalf("folders = %#v, want %#v", folders, want)
	}
}

func TestReorderConnections(t *testing.T) {
	for _, tc := range []struct {
		firstFolder, secondFolder string
		after                     bool
		want                      []string
	}{
		{"Team", "Team", false, []string{"First", "Two", "One", "Target", "Last"}},
		{"Source", "Other", true, []string{"First", "Target", "Two", "One", "Last"}},
	} {
		store := NewStore(filepath.Join(t.TempDir(), "connections.json"))
		saved := saveConnections(t, store,
			Connection{Name: "First", Host: "first.example"},
			Connection{Folder: tc.firstFolder, Name: "One", Host: "one.example"},
			Connection{Folder: "Team", Name: "Target", Host: "target.example"},
			Connection{Folder: tc.secondFolder, Name: "Two", Host: "two.example"},
			Connection{Name: "Last", Host: "last.example"},
		)
		// Sidebar selection order can differ from file order.
		if err := store.Reorder([]string{saved[3].ID, saved[1].ID}, saved[2].ID, tc.after); err != nil {
			t.Fatal(err)
		}
		got, err := store.List()
		if err != nil || len(got) != len(tc.want) {
			t.Fatalf("connections = %+v, %v", got, err)
		}
		for i, folder := range []string{"", "Team", "Team", "Team", ""} {
			if got[i].Name != tc.want[i] || got[i].Folder != folder {
				t.Fatalf("after=%t: got %+v, want %q in %q", tc.after, got[i], tc.want[i], folder)
			}
		}
	}
}

func TestReorderRejectsInvalidInputWithoutChangingConnections(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	store := NewStore(path)
	connections := saveConnections(t, store,
		Connection{Name: "First", Host: "first.example"},
		Connection{Name: "Target", Host: "target.example"},
	)
	before := profileBytes(t, path)
	tests := []struct {
		name     string
		ids      []string
		targetID string
	}{
		{name: "empty selection", targetID: connections[1].ID},
		{name: "empty selected ID", ids: []string{""}, targetID: connections[1].ID},
		{name: "duplicate selected ID", ids: []string{connections[0].ID, connections[0].ID}, targetID: connections[1].ID},
		{name: "missing selected ID", ids: []string{"missing"}, targetID: connections[1].ID},
		{name: "missing target", ids: []string{connections[0].ID}, targetID: "missing"},
		{name: "selected target", ids: []string{connections[1].ID}, targetID: connections[1].ID},
		{name: "empty target", ids: []string{connections[0].ID}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if err := store.Reorder(test.ids, test.targetID, false); err == nil {
				t.Fatal("Reorder succeeded")
			}
			after := profileBytes(t, path)
			if !bytes.Equal(after, before) {
				t.Fatal("connections file changed after invalid reorder")
			}
		})
	}
}

func saveConnections(t *testing.T, store *Store, connections ...Connection) []Connection {
	t.Helper()
	saved := make([]Connection, 0, len(connections))
	for _, connection := range connections {
		created, err := store.Save(connection)
		if err != nil {
			t.Fatal(err)
		}
		saved = append(saved, created)
	}
	return saved
}

func TestFolderCRUDPreservesEmptyFoldersAndRenamesSubtree(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err := store.CreateFolder("Team/Production/Empty"); err != nil {
		t.Fatal(err)
	}
	saved, err := store.Save(Connection{Folder: "Team/Production", Name: "Server", Host: "server.example"})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.RenameFolder("Team", "Customers/Acme"); err != nil {
		t.Fatal(err)
	}
	folders, err := store.Folders()
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"Customers", "Customers/Acme", "Customers/Acme/Production", "Customers/Acme/Production/Empty"}
	if !slices.Equal(folders, want) {
		t.Fatalf("folders = %#v, want %#v", folders, want)
	}
	connections, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(connections) != 1 || connections[0].ID != saved.ID || connections[0].Folder != "Customers/Acme/Production" {
		t.Fatalf("connections = %+v", connections)
	}
	if err := store.DeleteFolder("Customers/Acme/Production/Empty"); err != nil {
		t.Fatal(err)
	}
	folders, err = store.Folders()
	if err != nil {
		t.Fatal(err)
	}
	if containsFolder(folders, "Customers/Acme/Production/Empty") {
		t.Fatalf("empty folder survived deletion: %#v", folders)
	}
}

func TestFolderSurvivesDeletingItsLastConnection(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	store := NewStore(path)
	saved, err := store.Save(Connection{Folder: "Team/Empty Later", Host: "server.example"})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Delete(saved.ID); err != nil {
		t.Fatal(err)
	}
	folders, err := NewStore(path).Folders()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(folders, []string{"Team", "Team/Empty Later"}) {
		t.Fatalf("folders = %#v", folders)
	}
}

func TestFolderCRUDRejectsInvalidAndNonEmptyChanges(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err := store.CreateFolder("Team/Child"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Save(Connection{Folder: "Team", Host: "server.example"}); err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name string
		run  func() error
	}{
		{name: "invalid save path", run: func() error {
			_, err := store.Save(Connection{Folder: "Team//Other", Host: "other.example"})
			return err
		}},
		{name: "invalid move path", run: func() error { return store.Move([]string{"missing"}, "Team//Other") }},
		{name: "duplicate", run: func() error { return store.CreateFolder("Team") }},
		{name: "invalid path", run: func() error { return store.CreateFolder("Team//Other") }},
		{name: "rename into subtree", run: func() error { return store.RenameFolder("Team", "Team/Child/New") }},
		{name: "rename collision", run: func() error { return store.RenameFolder("Team/Child", "Team") }},
		{name: "delete with child", run: func() error { return store.DeleteFolder("Team") }},
		{name: "delete root", run: func() error { return store.DeleteFolder("") }},
		{name: "missing", run: func() error { return store.DeleteFolder("Missing") }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if err := test.run(); err == nil {
				t.Fatal("operation succeeded")
			}
		})
	}
}

func TestRenameFolderRejectsOversizedDescendantWithoutChangingFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	store := NewStore(path)
	if err := store.CreateFolder("Parent/Child"); err != nil {
		t.Fatal(err)
	}
	before := profileBytes(t, path)

	err := store.RenameFolder("Parent", strings.Repeat("x", maxFolderPathBytes))
	if err == nil || !strings.Contains(err.Error(), "folder path exceeds") {
		t.Fatalf("rename error = %v", err)
	}
	after := profileBytes(t, path)
	if !bytes.Equal(after, before) {
		t.Fatal("connections file changed after invalid subtree rename")
	}
	if _, err := store.Folders(); err != nil {
		t.Fatalf("folders became unreadable: %v", err)
	}
}

func TestDeleteFolderRejectsConnectionAndRenameFailureIsAtomic(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "connections.json")
	store := NewStore(path)
	if _, err := store.Save(Connection{Folder: "Team/Production", Host: "server.example"}); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteFolder("Team/Production"); err == nil || !strings.Contains(err.Error(), "contains connections") {
		t.Fatalf("delete error = %v", err)
	}
	before := profileBytes(t, path)
	restore := blockProfileReplacement(t, directory, path)
	renameErr := store.RenameFolder("Team", "Customers")
	restore()
	if renameErr == nil {
		t.Fatal("RenameFolder succeeded with a blocked profile replacement")
	}
	after := profileBytes(t, path)
	if !bytes.Equal(after, before) {
		t.Fatal("connections file changed after failed subtree rename")
	}
}

func TestImportSSHConfigIsOneBatchAndDeduplicatesAliases(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "connections.json"))
	existing, err := store.Save(Connection{Name: "Kept", Host: "kept.example"})
	if err != nil {
		t.Fatal(err)
	}
	first := importedConnection("alpha", "alpha.example")
	duplicate := importedConnection("ALPHA", "duplicate.example")
	second := importedConnection("beta", "beta.example")
	imported, duplicates, err := store.ImportSSHConfig([]Connection{first, duplicate, second}, true)
	if err != nil {
		t.Fatal(err)
	}
	if len(imported) != 2 || duplicates != 1 || imported[0].ID == "" || imported[1].ID == "" {
		t.Fatalf("imported = %+v, duplicates = %d", imported, duplicates)
	}
	connections, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if got := []string{connections[0].ID, connections[1].Name, connections[2].Name}; !slices.Equal(got, []string{existing.ID, "alpha", "beta"}) {
		t.Fatalf("stored = %+v", connections)
	}
}

func TestImportWriteFailurePreservesExistingProfiles(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "connections.json")
	store := NewStore(path)
	existing, err := store.Save(Connection{Name: "Kept", Host: "kept.example"})
	if err != nil {
		t.Fatal(err)
	}
	before := profileBytes(t, path)
	restore := blockProfileReplacement(t, directory, path)
	_, _, importErr := store.ImportSSHConfig([]Connection{importedConnection("alpha", "alpha.example")}, false)
	restore()
	if importErr == nil {
		t.Fatal("ImportSSHConfig succeeded with a blocked profile replacement")
	}
	after := profileBytes(t, path)
	if !bytes.Equal(after, before) {
		t.Fatal("connections file changed after failed batch write")
	}
	connections, err := store.List()
	if err != nil || len(connections) != 1 || connections[0].ID != existing.ID {
		t.Fatalf("connections = %+v, err = %v", connections, err)
	}
}

func blockProfileReplacement(t *testing.T, directory, path string) func() {
	t.Helper()
	target, blockedMode, restoredMode := directory, os.FileMode(0o500), os.FileMode(0o700)
	if runtime.GOOS == "windows" {
		// Windows ignores the read-only attribute on directories, but a
		// read-only destination file prevents MoveFileEx from replacing it.
		target, blockedMode, restoredMode = path, 0o400, 0o600
	}
	if err := os.Chmod(target, blockedMode); err != nil {
		t.Fatal(err)
	}
	restore := func() {
		t.Helper()
		if err := os.Chmod(target, restoredMode); err != nil {
			t.Errorf("restore profile write permissions: %v", err)
		}
	}
	t.Cleanup(restore)
	return restore
}

func TestSavePreservesExistingProvenanceAndClearsNewProvenance(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "connections.json"))
	imported, _, err := store.ImportSSHConfig([]Connection{importedConnection("alpha", "alpha.example")}, false)
	if err != nil {
		t.Fatal(err)
	}
	updated := imported[0]
	updated.Name = "Edited"
	updated.Provenance = nil
	saved, err := store.Save(updated)
	if err != nil || saved.Provenance == nil || saved.Provenance.SSHConfigAlias != "alpha" {
		t.Fatalf("saved = %+v, err = %v", saved, err)
	}
	created, err := store.Save(importedConnection("fake", "manual.example"))
	if err != nil || created.Provenance != nil {
		t.Fatalf("created = %+v, err = %v", created, err)
	}
}

func TestDeleteManyIsAllOrNothing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connections.json")
	store := NewStore(path)
	saved := saveConnections(t, store, Connection{Host: "first.example"}, Connection{Host: "kept.example"}, Connection{Host: "last.example"})
	before := profileBytes(t, path)
	if err := store.DeleteMany([]string{saved[0].ID, "missing"}); err == nil || !bytes.Equal(before, profileBytes(t, path)) {
		t.Fatal("missing ID should abort the entire deletion")
	}
	if err := store.DeleteMany([]string{saved[0].ID, saved[2].ID}); err != nil {
		t.Fatal(err)
	}
	connections, err := store.List()
	if err != nil || len(connections) != 1 || connections[0].ID != saved[1].ID {
		t.Fatalf("connections = %+v, err = %v", connections, err)
	}
}

func importedConnection(alias, host string) Connection {
	return Connection{
		Name:       alias,
		Host:       host,
		Folder:     "Imported",
		Provenance: &Provenance{SSHConfigAlias: alias},
	}
}

func TestJumpConnectionPersistenceAndRawCompatibility(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "connections.json"))
	hop, err := store.Save(Connection{Host: "hop.invalid"})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := store.Save(Connection{Host: "raw-target.invalid", JumpHost: "user@jump.invalid:2222"})
	if err != nil {
		t.Fatal(err)
	}
	saved, err := store.Save(Connection{Host: "saved-target.invalid", JumpConnectionID: " " + hop.ID + " "})
	if err != nil {
		t.Fatal(err)
	}
	listed, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != 3 || listed[1].JumpHost != raw.JumpHost || listed[1].JumpConnectionID != "" || listed[2].JumpConnectionID != hop.ID || saved.JumpConnectionID != hop.ID {
		t.Fatalf("jump settings did not round trip: %+v", listed)
	}
	if _, err := store.Save(Connection{Host: "target.invalid", JumpHost: "raw", JumpConnectionID: "saved"}); err == nil {
		t.Fatal("ambiguous jump settings accepted")
	}
}
