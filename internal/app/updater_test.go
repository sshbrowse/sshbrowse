package app

import (
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"
)

func TestUpdaterAvailability(t *testing.T) {
	const macApp = "/Applications/sshbrowse.app/Contents/MacOS/sshbrowse"
	for _, tc := range []struct {
		platform, arch, path, version, want string
	}{
		{"darwin", "arm64", macApp, "0.0.0-dev", "development"},
		{"linux", "amd64", "/usr/bin/sshbrowse", "0.0.0-dev", "development"},
		{"linux", "amd64", "/usr/bin/sshbrowse", "0.1.0", "package-manager"},
		{"linux", "amd64", "/opt/sshbrowse", "0.1.0", "package-manager"},
		{"darwin", "arm64", macApp, "0.1.0", "supported"},
		{"darwin", "386", macApp, "0.1.0", "unsupported"},
		{"darwin", "arm64", "/tmp/sshbrowse", "0.1.0", "unsupported"},
		{"windows", "amd64", `C:\Programs\sshbrowse.exe`, "0.1.0", "supported"},
		{"windows", "arm64", `C:\Programs\sshbrowse.exe`, "0.1.0", "unsupported"},
		{"freebsd", "amd64", "/opt/sshbrowse", "0.1.0", "unsupported"},
	} {
		info := updateInfoFor(tc.platform, tc.arch, tc.path, tc.version, nil)
		// ConfigureUpdater gates installation independently of the displayed status.
		enabled := supportsUpdaterFor(tc.platform, tc.arch, tc.path, tc.version)
		if enabled != (tc.want == "supported") || info.Availability != tc.want || info.Version != tc.version {
			t.Errorf("%+v: enabled=%t, info=%+v", tc, enabled, info)
		}
	}
}

func TestReleaseAssetMatcher(t *testing.T) {
	installers := []github.ReleaseAsset{
		{Name: "SHA256SUMS"}, {Name: "SSHBrowse-Windows-x64-Setup.exe"},
		{Name: "SSHBrowse-macOS-universal.dmg"}, {Name: "SSHBrowse-Linux-x86_64.tar.gz"},
		{Name: "sshbrowse_0.1.0_amd64.deb"}, {Name: "sshbrowse-0.1.0.x86_64.rpm"},
	}
	assets := append(installers,
		github.ReleaseAsset{Name: "SSHBrowse-Windows-x64-update.zip"},
		github.ReleaseAsset{Name: "SSHBrowse-macOS-universal.zip"},
		github.ReleaseAsset{Name: "SSHBrowse-Linux-x86_64"})
	for _, tc := range []struct{ platform, arch, want string }{
		{"windows", "amd64", "SSHBrowse-Windows-x64-update.zip"},
		{"windows", "arm64", ""},
		{"darwin", "amd64", "SSHBrowse-macOS-universal.zip"},
		{"darwin", "arm64", "SSHBrowse-macOS-universal.zip"},
		{"linux", "amd64", "SSHBrowse-Linux-x86_64"},
		{"linux", "arm64", ""},
	} {
		request := updater.CheckRequest{Platform: tc.platform, Arch: tc.arch}
		if got := releaseAssetMatcher(request, installers); got != -1 {
			t.Errorf("%+v selected installer %d", request, got)
		}
		want := slices.Index(assets, github.ReleaseAsset{Name: tc.want})
		if got := releaseAssetMatcher(request, assets); got != want {
			t.Errorf("%+v selected asset %d, want %d", request, got, want)
		}
	}
}

func TestChecksumRequiredProviderRejectsMissingOrMalformedDigest(t *testing.T) {
	for _, verification := range []*updater.Verification{
		nil,
		{DigestAlgo: "sha512", Digest: make([]byte, sha256.Size)},
		{DigestAlgo: "sha256", Digest: make([]byte, sha256.Size-1)},
	} {
		provider := checksumRequiredProvider{provider: &staticUpdateProvider{release: &updater.Release{
			Artifact:     updater.Artifact{Filename: "update.zip"},
			Verification: verification,
		}}}
		if release, err := provider.Check(context.Background(), updater.CheckRequest{}); err == nil || release != nil {
			t.Fatalf("Check = (%#v, %v), want checksum rejection", release, err)
		}
	}
}

func newTestUpdater(t *testing.T, provider updater.Provider) (*updater.Updater, *testUpdaterHost) {
	t.Helper()
	host := &testUpdaterHost{}
	u := updater.New(host)
	if err := u.Init(updater.Config{CurrentVersion: "1.0.0", Providers: []updater.Provider{provider}, Window: updater.WindowNone}); err != nil {
		t.Fatal(err)
	}
	return u, host
}

func updateFixture(content []byte) *staticUpdateProvider {
	digest := sha256.Sum256(content)
	return &staticUpdateProvider{
		release: &updater.Release{
			Version:      "2.0.0",
			Artifact:     updater.Artifact{Filename: "update.bin"},
			Verification: &updater.Verification{DigestAlgo: "sha256", Digest: digest[:]},
		},
		content: content,
	}
}

func TestUpdaterRejectsArtifactWhoseSHA256DoesNotMatch(t *testing.T) {
	provider := updateFixture([]byte("expected bytes"))
	provider.content = []byte("different bytes")
	wailsUpdater, host := newTestUpdater(t, checksumRequiredProvider{provider: provider})
	if err := wailsUpdater.CheckAndInstall(context.Background()); err == nil || !strings.Contains(err.Error(), "digest mismatch") {
		t.Fatalf("CheckAndInstall error = %v, want digest mismatch", err)
	}
	if wailsUpdater.State() == updater.StateReady || host.hasEvent(updater.EventUpdateReady) {
		t.Fatal("unverified update was staged")
	}
}

func TestWindowlessCheckWaitsForExplicitDownload(t *testing.T) {
	provider := updateFixture([]byte("verified update"))
	wailsUpdater, host := newTestUpdater(t, checksumRequiredProvider{provider: provider})
	wailsApp := &application.App{Updater: wailsUpdater}
	coordinator := &updateCoordinator{}
	release, started, err := checkUpdateRelease(wailsUpdater, coordinator, func(ctx context.Context) (*updater.Release, error) {
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) > startupUpdateTimeout {
			t.Fatal("startup check has no bounded deadline")
		}
		return wailsUpdater.Check(ctx)
	}, startupUpdateTimeout)
	if err != nil || !started || release == nil || release.Version != "2.0.0" {
		t.Fatalf("startup check = (%v, %v, %v)", release, started, err)
	}
	if provider.checks != 1 || provider.downloads != 0 || wailsUpdater.State() != updater.StateAvailable || !host.hasEvent(updater.EventUpdateAvailable) {
		t.Fatalf("check state = %s, checks = %d, downloads = %d, events = %v; want available without download", wailsUpdater.State(), provider.checks, provider.downloads, host.events)
	}
	runUpdateDownload(wailsApp, coordinator)
	staged := wailsUpdater.DownloadedPath()
	if staged == "" || wailsUpdater.State() != updater.StateReady {
		t.Fatalf("staged path = %q, state = %s; want ready update", staged, wailsUpdater.State())
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(filepath.Dir(staged)); err != nil {
			t.Errorf("remove staged update: %v", err)
		}
	})
	got, err := os.ReadFile(staged)
	if err != nil || string(got) != string(provider.content) {
		t.Fatalf("staged contents = %q, error = %v", got, err)
	}
	if host.openCalls != 0 || !host.hasEvent(updater.EventUpdateReady) {
		t.Fatalf("open window calls = %d, events = %v; want inline available and ready events", host.openCalls, host.events)
	}
	checkUpdateRelease(wailsUpdater, coordinator, wailsUpdater.Check, 10*time.Minute)
	runUpdateDownload(wailsApp, coordinator)
	if release, checked, err := checkUpdateRelease(wailsUpdater, coordinator, wailsUpdater.Check, startupUpdateTimeout); release != nil || checked || err != nil {
		t.Fatalf("startup check after ready = (%v, %v, %v), want no check", release, checked, err)
	}
	if provider.checks != 1 || provider.downloads != 1 || wailsUpdater.DownloadedPath() != staged {
		t.Fatalf("repeat check after ready changed staging: checks = %d, downloads = %d, path = %q", provider.checks, provider.downloads, wailsUpdater.DownloadedPath())
	}
}

func TestFailedCheckCanRetryWithoutDownloading(t *testing.T) {
	provider := &staticUpdateProvider{release: &updater.Release{Version: "2.0.0"}, checkError: errors.New("network unavailable")}
	wailsUpdater, host := newTestUpdater(t, provider)
	wailsApp := &application.App{Updater: wailsUpdater}
	coordinator := &updateCoordinator{}
	checkUpdateRelease(wailsUpdater, coordinator, wailsUpdater.Check, 10*time.Minute)
	if provider.checks != 1 || provider.downloads != 0 || !host.hasEvent(updater.EventError) {
		t.Fatalf("failed check: checks = %d, downloads = %d, events = %v", provider.checks, provider.downloads, host.events)
	}
	runUpdateDownload(wailsApp, coordinator)
	if provider.downloads != 0 {
		t.Fatal("failed check allowed a download")
	}
	provider.checkError = nil
	checkUpdateRelease(wailsUpdater, coordinator, wailsUpdater.Check, 10*time.Minute)
	if provider.checks != 2 || provider.downloads != 0 || wailsUpdater.State() != updater.StateAvailable {
		t.Fatalf("retry: state = %s, checks = %d, downloads = %d; want available without download", wailsUpdater.State(), provider.checks, provider.downloads)
	}
}

type staticUpdateProvider struct {
	release    *updater.Release
	content    []byte
	checkError error
	checks     int
	downloads  int
}

func (p *staticUpdateProvider) Name() string { return "test" }

func (p *staticUpdateProvider) Check(context.Context, updater.CheckRequest) (*updater.Release, error) {
	p.checks++
	if p.checkError != nil {
		return nil, p.checkError
	}
	return p.release, nil
}

func (p *staticUpdateProvider) Download(_ context.Context, _ *updater.Release, destination io.Writer, _ func(int64, int64)) error {
	p.downloads++
	_, err := destination.Write(p.content)
	return err
}

type testUpdaterHost struct {
	events    []string
	openCalls int
}

func (h *testUpdaterHost) Emit(name string, _ ...any) bool {
	h.events = append(h.events, name)
	return true
}
func (*testUpdaterHost) OnEvent(string, func(any)) func() { return func() {} }
func (h *testUpdaterHost) OpenWindow(updater.WindowOptions) updater.WindowHandle {
	h.openCalls++
	return nil
}
func (*testUpdaterHost) Quit() {}

func (h *testUpdaterHost) hasEvent(name string) bool {
	return slices.Contains(h.events, name)
}
