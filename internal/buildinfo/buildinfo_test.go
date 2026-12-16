package buildinfo

import (
	"runtime/debug"
	"strings"
	"testing"
)

func TestDescriptionRevision(t *testing.T) {
	info := &debug.BuildInfo{Settings: []debug.BuildSetting{
		{Key: "vcs.revision", Value: "7029a7e1c9a178e5"},
		{Key: "vcs.modified", Value: "true"},
	}}
	if got := description(defaultVersion, "", info); !strings.Contains(got, "7029a7e (modified)") {
		t.Fatalf("development revision: %q", got)
	}
	got := description("0.1.0", "abc123456789", info)
	if !strings.Contains(got, "0.1.0") || !strings.HasSuffix(got, "abc1234") {
		t.Fatalf("release should use the embedded revision: %q", got)
	}
}

func TestInstanceIDUsesExecutableLocation(t *testing.T) {
	installed := InstanceID("/home/user/.local/bin/sshbrowse")
	development := InstanceID("/work/sshbrowse/bin/sshbrowse")
	if installed == development {
		t.Fatal("installed and development paths share a single-instance ID")
	}
	// D-Bus requires the final name segment to begin with a letter.
	if !strings.HasPrefix(installed, "local.sshbrowse.path.h") {
		t.Fatalf("instance ID = %q", installed)
	}
	if installed != InstanceID("/home/user/.local/bin/sshbrowse") {
		t.Fatal("instance ID is not stable")
	}
}
