package app

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"sshbrowse/internal/profile"
	"sshbrowse/internal/session"
	"sshbrowse/internal/sshcmd"
)

func TestSFTPLocalDirectory(t *testing.T) {
	home := t.TempDir()
	downloads := filepath.Join(home, "Downloads")
	if got := sftpLocalDirectoryForHome(home, downloads); got != home {
		t.Fatalf("missing directory: got %q, want home", got)
	}
	if err := os.WriteFile(downloads, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if got := sftpLocalDirectoryForHome(home, downloads); got != home {
		t.Fatalf("regular file: got %q, want home", got)
	}
	configured := filepath.Join(home, "Transfers")
	if err := os.Mkdir(configured, 0o755); err != nil {
		t.Fatal(err)
	}
	if got := sftpLocalDirectoryForHome(home, configured); got != configured {
		t.Fatalf("got %q, want configured directory %q", got, configured)
	}
}

func TestSFTPExecutable(t *testing.T) {
	sessions := NewSessions(nil, nil)
	connection := profile.Connection{User: "test", Host: "transfer.invalid", Port: 2222}
	defaultArgs, err := sessions.sftpArgv(connection, nil)
	if requireErr := sshcmd.RequireSFTPClient(); requireErr != nil {
		if err == nil || err.Error() != requireErr.Error() {
			t.Fatalf("default client error = %v, want %v", err, requireErr)
		}
	} else if want := sshcmd.SFTPArgv(connection); err != nil || !slices.Equal(defaultArgs, want) {
		t.Fatalf("default command = %q, error = %v, want %q", defaultArgs, err, want)
	}

	if runtime.GOOS != "darwin" {
		path := "/custom/sftp"
		if _, err := sessions.sftpArgv(connection, &path); err == nil || !strings.Contains(err.Error(), "only supported on macOS") {
			t.Fatalf("custom executable outside macOS: %v", err)
		}
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "custom sftp")
	if err := os.Symlink(sshcmd.SFTPPath, path); err != nil {
		t.Fatal(err)
	}
	customArgs, err := sessions.sftpArgv(connection, &path)
	if err != nil {
		t.Fatal(err)
	}
	want := append([]string{path, "-S", sshcmd.SSHPath}, defaultArgs[1:]...)
	if !slices.Equal(customArgs, want) {
		t.Fatalf("custom command = %q, want %q", customArgs, want)
	}

	path = ""
	if _, err := sessions.sftpArgv(connection, &path); err == nil || !strings.Contains(err.Error(), "no path is set") {
		t.Fatalf("enabled override without path: %v", err)
	}
}

func TestValidateSFTPExecutablePath(t *testing.T) {
	dir := t.TempDir()
	nonExecutable := filepath.Join(dir, "plain file")
	if err := os.WriteFile(nonExecutable, []byte("not executable"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		path string
		want string
	}{
		{"", "no path is set"},
		{"   ", "no path is set"},
		{"sftp", "absolute path"},
		{"~/bin/sftp", "absolute path"},
		{dir, "regular file"},
		{filepath.Join(dir, "missing"), "cannot access"},
		{nonExecutable, "cannot execute"},
	} {
		if err := validateSFTPExecutablePath(test.path); err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("validate %q = %v, want %q", test.path, err, test.want)
		}
	}
	if runtime.GOOS != "windows" {
		prefix := filepath.Join(dir, "custom brew", "opt", "openssh", "bin")
		if err := os.MkdirAll(prefix, 0o755); err != nil {
			t.Fatal(err)
		}
		executable := filepath.Join(dir, "real sftp")
		if err := os.WriteFile(executable, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(prefix, "sftp")
		if err := os.Symlink(executable, path); err != nil {
			t.Fatal(err)
		}
		if err := validateSFTPExecutablePath(path); err != nil {
			t.Fatalf("custom prefix executable symlink: %v", err)
		}
	}
}

func TestSessionsRejectStartAfterShutdown(t *testing.T) {
	sessions := NewSessions(nil, nil)
	if err := sessions.ServiceShutdown(); err != nil {
		t.Fatalf("shutdown empty service: %v", err)
	}

	err := sessions.start(1, session.Options{}, "", "", false)
	if err == nil || err.Error() != "sessions are shutting down" {
		t.Fatalf("start after shutdown: got %v, want shutdown error", err)
	}
}

func TestSessionsResolveCurrentSavedJump(t *testing.T) {
	store := profile.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	hop, err := store.Save(profile.Connection{Host: "old.invalid", User: "hop-user"})
	if err != nil {
		t.Fatal(err)
	}
	target, err := store.Save(profile.Connection{Host: "target.invalid", JumpConnectionID: hop.ID})
	if err != nil {
		t.Fatal(err)
	}
	sessions := NewSessions(nil, store)
	hop.Host = "edited.invalid"
	hop.IdentityFile = "new-key"
	if _, err := store.Save(hop); err != nil {
		t.Fatal(err)
	}
	for _, sftp := range []bool{false, true} {
		got, err := sessions.connectionArgv(target, sftp)
		if err != nil {
			t.Fatal(err)
		}
		want, err := sshcmd.ConnectionArgv(target, []profile.Connection{hop}, sftp)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, want) {
			t.Fatalf("saved hop edits were not applied: %q", got)
		}
	}
	if err := store.Delete(hop.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := sessions.connectionArgv(target, false); err == nil {
		t.Fatal("deleted hop silently accepted")
	}
}

func TestSessionLoggingSettingsPersistResolvedValues(t *testing.T) {
	for _, test := range []struct {
		name, directoryName string
		exists              bool
	}{
		{"new directory", "session logs", false},
		{"existing directory with trailing space", "session logs ", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			if runtime.GOOS == "windows" && test.exists {
				t.Skip("Windows does not preserve trailing spaces in directory names")
			}
			directory := filepath.Join(t.TempDir(), test.directoryName)
			if test.exists {
				if err := os.Mkdir(directory, 0o700); err != nil {
					t.Fatal(err)
				}
			}
			sessions := NewSessions(nil, profile.NewStore(filepath.Join(t.TempDir(), "connections.json")))
			saved, err := sessions.SaveLoggingSettings(LoggingSettings{Directory: directory})
			if err != nil {
				t.Fatal(err)
			}
			if !filepath.IsAbs(saved.Directory) || saved.Directory != directory {
				t.Fatalf("resolved directory = %q, want exact selected path %q", saved.Directory, directory)
			}
			if !test.exists {
				if _, err := os.Stat(directory); !os.IsNotExist(err) {
					t.Fatalf("saving settings created the log directory: stat error = %v", err)
				}
			}
			loaded, err := sessions.GetLoggingSettings()
			if err != nil {
				t.Fatal(err)
			}
			if loaded != saved {
				t.Fatalf("settings after reload = %+v, want %+v", loaded, saved)
			}
		})
	}
}
