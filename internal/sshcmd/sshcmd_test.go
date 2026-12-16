package sshcmd

import (
	"reflect"
	"slices"
	"testing"

	"sshbrowse/internal/profile"
)

func TestConnectionArguments(t *testing.T) {
	for _, tc := range []struct {
		connection profile.Connection
		ssh, sftp  []string
	}{
		{
			profile.Connection{Host: "lab"},
			[]string{SSHPath, "--", "lab"},
			[]string{SFTPPath, "--", "lab"},
		},
		{
			profile.Connection{Host: "leaf-1", Provenance: &profile.Provenance{SSHConfigAlias: "leaf-1"}},
			[]string{SSHPath, "--", "leaf-1"},
			[]string{SFTPPath, "--", "leaf-1"},
		},
		{
			profile.Connection{Host: "192.0.2.5", User: "user", Port: 2222},
			[]string{SSHPath, "-p", "2222", "--", "user@192.0.2.5"},
			[]string{SFTPPath, "-P", "2222", "--", "user@192.0.2.5"},
		},
		{
			profile.Connection{Host: "-oProxyCommand=evil"},
			[]string{SSHPath, "--", "-oProxyCommand=evil"},
			[]string{SFTPPath, "--", "-oProxyCommand=evil"},
		},
		{
			profile.Connection{
				Host: "worker1", User: "core", Port: 2222,
				IdentityFile: "~/.ssh/lab", JumpHost: "bastion",
				AgentForwarding: true, X11Forwarding: true,
				LocalForwards:   []string{"8080:localhost:80", "9090:localhost:9090"},
				RemoteForwards:  []string{"2200:localhost:22"},
				DynamicForwards: []string{"1080"},
			},
			[]string{
				SSHPath, "-p", "2222", "-i", "~/.ssh/lab", "-J", "bastion", "-A", "-X",
				"-L", "8080:localhost:80", "-L", "9090:localhost:9090",
				"-R", "2200:localhost:22", "-D", "1080", "--", "core@worker1",
			},
			[]string{SFTPPath, "-P", "2222", "-i", "~/.ssh/lab", "-J", "bastion", "-A", "--", "core@worker1"},
		},
	} {
		if got := Argv(tc.connection); !slices.Equal(got, tc.ssh) {
			t.Errorf("ssh: got %q, want %q", got, tc.ssh)
		}
		if got := SFTPArgv(tc.connection); !slices.Equal(got, tc.sftp) {
			t.Errorf("sftp: got %q, want %q", got, tc.sftp)
		}
	}
}

func TestSFTPIPv6Destination(t *testing.T) {
	for _, tc := range []struct{ host, user, want string }{
		{"2001:db8::1", "", "[2001:db8::1]"},
		{"2001:db8::1", "root", "root@[2001:db8::1]"},
		{"[2001:db8::1]", "", "[2001:db8::1]"},
	} {
		got := SFTPArgv(profile.Connection{Host: tc.host, User: tc.user})
		if !slices.Equal(got, []string{SFTPPath, "--", tc.want}) {
			t.Errorf("%+v: got %q", tc, got)
		}
	}
}

func TestParseDestination(t *testing.T) {
	cases := []struct {
		text string
		want profile.Connection
	}{
		{"lab", profile.Connection{Name: "lab", Host: "lab"}},
		{"  lab  ", profile.Connection{Name: "lab", Host: "lab"}},
		{"user@192.0.2.5", profile.Connection{Name: "user@192.0.2.5", Host: "192.0.2.5", User: "user"}},
		{"lab:2222", profile.Connection{Name: "lab:2222", Host: "lab", Port: 2222}},
		{"core@worker1:22", profile.Connection{Name: "core@worker1:22", Host: "worker1", User: "core", Port: 22}},
		{"2001:db8::1", profile.Connection{Name: "2001:db8::1", Host: "2001:db8::1"}},
		{"[2001:db8::1]:2222", profile.Connection{Name: "[2001:db8::1]:2222", Host: "2001:db8::1", Port: 2222}},
		{"root@[::1]", profile.Connection{Name: "root@[::1]", Host: "::1", User: "root"}},
	}
	for _, testCase := range cases {
		got, err := ParseDestination(testCase.text)
		if err != nil {
			t.Errorf("%q: unexpected error %v", testCase.text, err)
			continue
		}
		// DeepEqual because Connection holds slices, which == cannot compare.
		if !reflect.DeepEqual(got, testCase.want) {
			t.Errorf("%q:\n got  %+v\n want %+v", testCase.text, got, testCase.want)
		}
	}

	for _, bad := range []string{"", "   ", "lab:0", "lab:99999", "lab:abc", "[::1", "user@"} {
		if _, err := ParseDestination(bad); err == nil {
			t.Errorf("%q: expected an error", bad)
		}
	}
}
