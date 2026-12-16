package sshcmd

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"sshbrowse/internal/profile"
)

func TestSavedJumpArgv(t *testing.T) {
	hop := profile.Connection{ID: "jump", Host: "bastion-alias", User: "jump-user", Port: 2222, IdentityFile: "jump-key", AgentForwarding: true, X11Forwarding: true, LocalForwards: []string{"8080:localhost:80"}}
	target := profile.Connection{ID: "target", Host: "target.invalid", User: "target-user", IdentityFile: "target-key", JumpConnectionID: hop.ID}
	for _, sftp := range []bool{false, true} {
		argv, err := ConnectionArgv(target, []profile.Connection{hop}, sftp)
		if err != nil {
			t.Fatal(err)
		}
		proxy := quoteProxyCommand([]string{SSHPath, "-p", "2222", "-i", "jump-key", "-W", "[%h]:%p", "--", "jump-user@bastion-alias"})
		client := SSHPath
		if sftp {
			client = SFTPPath
		}
		want := []string{client, "-i", "target-key", "-o", "ProxyUseFdpass=no", "-o", "ProxyCommand=" + proxy, "--", "target-user@target.invalid"}
		if !slices.Equal(argv, want) {
			t.Fatalf("got %q, want %q", argv, want)
		}
	}
}

func TestSavedJumpReferences(t *testing.T) {
	a := profile.Connection{ID: "a", Host: "a.invalid", JumpConnectionID: "b"}
	b := profile.Connection{ID: "b", Host: "b.invalid"}
	if _, err := ConnectionArgv(a, []profile.Connection{b}, false); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name   string
		target profile.Connection
		saved  []profile.Connection
	}{
		{"deleted", a, nil},
		{"self", profile.Connection{ID: "a", Host: "a.invalid", JumpConnectionID: "a"}, []profile.Connection{a}},
		{"cycle", a, []profile.Connection{a, {ID: "b", Host: "b.invalid", JumpConnectionID: "a"}}},
		{"both modes", profile.Connection{Host: "target.invalid", JumpHost: "raw", JumpConnectionID: "b"}, []profile.Connection{b}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ConnectionArgv(tc.target, tc.saved, false); err == nil {
				t.Fatal("expected error")
			}
		})
	}
	b.JumpConnectionID = "c"
	c := profile.Connection{ID: "c", Host: "c.invalid", JumpHost: "raw-jump"}
	if _, err := ConnectionArgv(a, []profile.Connection{b, c}, false); err != nil {
		t.Fatal(err)
	}
}

func TestRawJumpUnchanged(t *testing.T) {
	c := profile.Connection{Host: "target.invalid", JumpHost: "user@bastion.invalid:2222,alias"}
	for _, sftp := range []bool{false, true} {
		got, err := ConnectionArgv(c, nil, sftp)
		if err != nil {
			t.Fatal(err)
		}
		want := Argv(c)
		if sftp {
			want = SFTPArgv(c)
		}
		if !slices.Equal(got, want) {
			t.Fatalf("got %q want %q", got, want)
		}
	}
}

func TestSavedJumpAgentOnly(t *testing.T) {
	target := profile.Connection{Host: "target.invalid", JumpConnectionID: "agent-hop", AgentForwarding: true}
	hop := profile.Connection{ID: "agent-hop", Host: "agent-alias"}
	argv, err := ConnectionArgv(target, []profile.Connection{hop}, false)
	if err != nil {
		t.Fatal(err)
	}
	want := quoteProxyCommand([]string{SSHPath, "-W", "[%h]:%p", "--", "agent-alias"})
	if !slices.Contains(argv, "ProxyCommand="+want) {
		t.Fatalf("agent-only hop should use OpenSSH defaults: %q", argv)
	}
}

func TestSavedJumpBoundsAndUnsafeTarget(t *testing.T) {
	for _, host := range []string{"target'$(touch bad)'", "target\n.invalid", "target;bad"} {
		if _, err := ConnectionArgv(profile.Connection{Host: host, JumpConnectionID: "hop"}, []profile.Connection{{ID: "hop", Host: "hop.invalid"}}, false); err == nil {
			t.Fatalf("unsafe target accepted: %q", host)
		}
	}
	saved := make([]profile.Connection, profile.MaxJumpHops+1)
	for i := range saved {
		saved[i] = profile.Connection{ID: fmt.Sprint(i), Host: "hop.invalid"}
		if i < len(saved)-1 {
			saved[i].JumpConnectionID = fmt.Sprint(i + 1)
		}
	}
	if _, err := ConnectionArgv(profile.Connection{Host: "target.invalid", JumpConnectionID: "0"}, saved, false); err == nil {
		t.Fatal("unbounded chain accepted")
	}
	saved = []profile.Connection{{ID: "hop", Host: "hop.invalid", IdentityFile: strings.Repeat("x", maxProxyCommandBytes)}}
	if _, err := ConnectionArgv(profile.Connection{Host: "target.invalid", JumpConnectionID: "hop"}, saved, false); err == nil {
		t.Fatal("oversized proxy accepted")
	}
}

func TestNestedJumpIPv6AndFDPassing(t *testing.T) {
	hop := profile.Connection{ID: "hop", Host: "[2001:db8::2]", JumpConnectionID: "inner"}
	inner := profile.Connection{ID: "inner", Host: "inner.invalid"}
	target := profile.Connection{Host: "[2001:db8::1]", JumpConnectionID: "hop"}
	for _, sftp := range []bool{false, true} {
		got, err := ConnectionArgv(target, []profile.Connection{hop, inner}, sftp)
		if err != nil {
			t.Fatal(err)
		}
		want := "2001:db8::1"
		if sftp {
			want = "[2001:db8::1]"
		}
		if got[len(got)-1] != want {
			t.Fatalf("IPv6 destination: %q", got)
		}
		if !slices.Contains(got, "ProxyUseFdpass=no") {
			t.Fatalf("outer proxy permits FD passing: %q", got)
		}
		if !slices.ContainsFunc(got, func(arg string) bool {
			return strings.HasPrefix(arg, "ProxyCommand=") && strings.Contains(arg, "ProxyUseFdpass=no") && !strings.Contains(arg, "[2001:db8::2]")
		}) {
			t.Fatalf("nested proxy must disable FD passing and strip IPv6 brackets: %q", got)
		}
	}
}

func TestSavedJumpAllowsOpenSSHAliases(t *testing.T) {
	for _, host := range []string{"env+target", "prod/eu", "lab=leaf", "café"} {
		target := profile.Connection{Host: host, JumpConnectionID: "hop"}
		hop := profile.Connection{ID: "hop", Host: host, JumpConnectionID: "inner"}
		inner := profile.Connection{ID: "inner", Host: "inner.invalid"}
		for _, sftp := range []bool{false, true} {
			if _, err := ConnectionArgv(target, []profile.Connection{hop, inner}, sftp); err != nil {
				t.Fatalf("valid alias %q rejected (SFTP %t): %v", host, sftp, err)
			}
		}
	}
}
