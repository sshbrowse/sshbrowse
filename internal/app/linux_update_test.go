//go:build linux

package app

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLinuxUserInstallTargetRequiresDefaultNonSymlinkPath(t *testing.T) {
	home, target := makeLinuxInstall(t)
	if got, err := linuxUserInstallTarget(home, target, uint32(os.Geteuid())); err != nil || got != target {
		t.Fatalf("target = %q, %v; want %q", got, err, target)
	}
	if _, err := linuxUserInstallTarget(home, "/usr/bin/sshbrowse", uint32(os.Geteuid())); err == nil {
		t.Fatal("system path was eligible for replacement")
	}
	other := filepath.Join(filepath.Dir(target), "real-sshbrowse")
	writeLinuxFile(t, other, "#!/bin/sh\nexit 0\n", 0o755)
	if err := os.Remove(target); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, target); err != nil {
		t.Fatal(err)
	}
	if _, err := linuxUserInstallTarget(home, target, uint32(os.Geteuid())); err == nil {
		t.Fatal("symlink executable was eligible for replacement")
	}
}

func TestPrepareLinuxUpdateFailureKeepsDownloadAndCleansStage(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("in-app updates are disabled for root")
	}
	home, target := makeLinuxInstall(t)
	t.Setenv("HOME", home)
	download := filepath.Join(t.TempDir(), "bad-update")
	writeLinuxFile(t, download, "#!/bin/sh\nexit 1\n", 0o755)
	if _, err := prepareLinuxUpdate(context.Background(), target, download); err == nil || !strings.Contains(err.Error(), "preflight") {
		t.Fatalf("prepare error = %v, want preflight failure", err)
	}
	if _, err := os.Stat(download); err != nil {
		t.Fatalf("verified download was removed after failed preparation: %v", err)
	}
	entries, err := os.ReadDir(filepath.Dir(target))
	if err != nil || len(entries) != 1 || entries[0].Name() != "sshbrowse" {
		t.Fatalf("installation directory after failed preparation = %v, %v", entries, err)
	}
}

func TestFinishLinuxUpdateRelaunchesOldBinaryOnFailure(t *testing.T) {
	for _, failure := range []string{"replace", "launch"} {
		t.Run(failure, func(t *testing.T) {
			directory := t.TempDir()
			target := filepath.Join(directory, "sshbrowse")
			marker := filepath.Join(directory, "launched")
			writeLinuxFile(t, target, "#!/bin/sh\nprintf old > '"+marker+"'\n", 0o755)
			stage, err := os.MkdirTemp(directory, ".sshbrowse-update-*")
			if err != nil {
				t.Fatal(err)
			}
			prepared := preparedLinuxUpdate{
				target: target, directory: stage,
				candidate: filepath.Join(stage, "candidate"), recovery: filepath.Join(stage, "recovery"),
			}
			if err := os.Link(target, prepared.recovery); err != nil {
				t.Fatal(err)
			}
			// A missing candidate fails at rename. Invalid bytes fail after replacement.
			if failure == "launch" {
				writeLinuxFile(t, prepared.candidate, "not an executable format", 0o755)
			}
			if err := finishLinuxUpdate(prepared); err == nil || !strings.Contains(err.Error(), failure) {
				t.Fatalf("expected %s failure, got %v", failure, err)
			}
			data, err := os.ReadFile(target)
			if err != nil || !strings.Contains(string(data), "printf old") {
				t.Fatalf("target after failure = %q, %v", data, err)
			}
			waitForCondition(t, 2*time.Second, func() bool {
				data, err := os.ReadFile(marker)
				return err == nil && string(data) == "old"
			}, "old executable was not relaunched")
			if _, err := os.Stat(stage); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("stage directory remains: %v", err)
			}
		})
	}
}

func makeLinuxInstall(t *testing.T) (string, string) {
	t.Helper()
	home := t.TempDir()
	target := filepath.Join(home, ".local", "bin", "sshbrowse")
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		t.Fatal(err)
	}
	writeLinuxFile(t, target, "#!/bin/sh\nexit 0\n", 0o755)
	return home, target
}

func writeLinuxFile(t *testing.T, path, contents string, mode os.FileMode) {
	t.Helper()
	if err := os.WriteFile(path, []byte(contents), mode); err != nil {
		t.Fatal(err)
	}
}
