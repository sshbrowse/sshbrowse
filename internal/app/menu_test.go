package app

import (
	"runtime"
	"slices"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestPlatformMenus(t *testing.T) {
	app := application.New(application.Options{Name: "SSHBrowse"})
	menu := BuildMenu(app)
	if (menu != nil) != (runtime.GOOS == "darwin") {
		t.Fatal("only macOS should have a native application menu")
	}
	for _, name := range []string{"saved-connection", "saved-folder", "saved-folder-empty", "saved-sidebar", "terminal"} {
		if _, ok := app.ContextMenu.Get(name); !ok {
			t.Errorf("missing context menu %q", name)
		}
	}
	for _, kind := range []string{"tab", "tile"} {
		for _, action := range []string{"start", "stop", "idle", "inactive"} {
			name := "session-" + kind + "-" + action
			contextMenu, ok := app.ContextMenu.Get(name)
			if !ok {
				t.Fatalf("missing context menu %q", name)
			}
			for label, want := range map[string]bool{
				"Start session log": action == "start",
				"Stop session log":  action == "stop",
				"Clone session":     action != "inactive",
				"Move to own tab":   kind == "tile",
				"Close":             true,
			} {
				if (contextMenu.FindByLabel(label) != nil) != want {
					t.Errorf("%s: expected %q present = %t", name, label, want)
				}
			}
		}
	}
}

func TestConnectionOpeningActions(t *testing.T) {
	for _, action := range []sidebarMenuItem{
		{"Connect", EventMenuConnectionOpen},
		{"Connect in New Tab", EventMenuConnectionNewTab},
		{"Connect with SFTP", EventMenuConnectionSFTP},
	} {
		if !slices.Contains(sidebarMenuItems["saved-connection"], action) {
			t.Errorf("missing connection action %+v", action)
		}
	}
}

func TestNativeMenuActions(t *testing.T) {
	app := application.New(application.Options{Name: "SSHBrowse"})
	menu := buildNativeMenu(app, nil)
	for _, role := range []application.Role{
		application.Undo, application.Redo, application.Cut, application.Copy, application.Paste, application.SelectAll,
	} {
		if menu.FindByRole(role) == nil {
			t.Errorf("missing native Edit role %v", role)
		}
	}
	modifier := "Ctrl+"
	if runtime.GOOS == "darwin" {
		modifier = "Cmd+"
	}
	for label, key := range map[string]string{"Settings…": ",", "Find in Terminal…": "F"} {
		if item := menu.FindByLabel(label); item == nil || item.GetAccelerator() != modifier+key {
			t.Errorf("missing native shortcut %s%s for %s", modifier, key, label)
		}
	}
	start := menu.FindByLabel("Start session log")
	stop := menu.FindByLabel("Stop session log")
	if start == nil || stop == nil || start.Enabled() || stop.Enabled() {
		t.Fatal("recording actions should initially be disabled")
	}
	for _, canStart := range []bool{true, false} {
		data := map[string]any{"canStart": canStart, "canStop": !canStart}
		if !setRecordingMenuAvailability(start, stop, data) || start.Enabled() != canStart || stop.Enabled() == canStart {
			t.Fatalf("wrong recording actions for %v", data)
		}
	}
	if setRecordingMenuAvailability(start, stop, map[string]any{"canStart": true}) || start.Enabled() || !stop.Enabled() {
		t.Fatal("incomplete availability payload changed recording actions")
	}
}
