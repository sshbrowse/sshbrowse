# Using SSHBrowse

## Connections and sessions

- Create connections with **Shell > New Connection…** or import OpenSSH aliases
  with **Shell > Import from SSH Config…**. Organize them in sidebar folders.
- Double-click a saved connection, or enter `user@host:port` in the new-tab picker.
  The **Shell** menu also opens local terminals.
- Open the new-tab picker with **+**, Cmd+T on macOS or Ctrl+Shift+N on Linux
  and Windows. A single exact name or host match is selected automatically.
  After you change an imported host, its old alias stays searchable but no
  longer selects that connection. Use the arrows to choose another result.
- Enter opens a new tab. Shift+Enter or **Add tile** opens the selected result
  alongside the current session when the tab has room, even with tiling off.
- Cmd+Shift+T on macOS or Ctrl+Shift+T on Linux and Windows opens a local
  terminal in a new tab, even with tiling on.
- Enable **View > Toggle Tiling Mode** to open saved connections from the sidebar
  as tiles, up to 12 per tab. To open one in its own tab, right-click it and
  choose **Connect in New Tab**.
- Right-click a folder and choose **Connect in new tiled tab** to open its
  connections, including subfolders, in groups of up to 12 per new tab.
  This works with tiling on or off.
- Right-click a live tab or tile header and choose **Clone session** to start a
  fresh SSH, SFTP, or local session in a new tab using the same settings.
- In **General**, enter a host or paste `user@host:port` to fill the separate fields.
  Leave **Name** blank to use the host as the connection name.
- Under **Jump host**, choose **Saved host** and search by name, folder, host or
  username. Use the arrow keys and Enter to select a match. **Change…** reopens
  the list. Escape returns without changing the route. Choose **ProxyJump** for
  a manual route or **SSH config** to use OpenSSH's settings.
- Under **Session**, choose an SSH key file or enable agent forwarding.
- **Shell > Open SFTP Pane** opens SFTP for the focused SSH connection in the
  same tab, even when tiling is off. If the tab already has 12 panes, SFTP opens
  in a new tab. Use Cmd+Shift+P on macOS or Ctrl+Shift+P on Linux and Windows.

Your system's OpenSSH handles authentication, host keys, and SSH configuration.

On macOS, enable **Use a custom SFTP executable** in **Settings > Terminal > SFTP**.
Enter a path or select **Use path** for Homebrew, then **Apply**.
This affects new sessions only. Turning it off keeps the path.

For a custom Homebrew prefix, append `/bin/sftp` to the output of `brew --prefix openssh`.

## Saved layouts

Use **Shell > Saved layouts…** to save all open tabs and tiles under a name.
Opening a layout adds new tabs and starts fresh sessions using the current
saved connections. Existing tabs stay open. Save any temporary connections
first or their panes will be unavailable when you reopen the layout.

## Terminal tools

- **Find in Terminal…** searches the selected pane. Use Cmd+F on macOS or
  Ctrl+Shift+F on Linux and Windows. Adjust retained history in
  **Settings > Terminal > Scrollback lines**.
- Re-enable paste confirmations with **Settings > Terminal > Warn before pasting
  multiple lines** after choosing **Don't show these warnings again**.
- Broadcast targets every live terminal pane in the current tab. **Command**
  sends the text and presses Enter in each terminal. Make sure each shell is
  waiting for a fresh command. **Live input** requires at least two live
  terminals, including the focused pane. Switch tabs or choose **Stop live
  input** to stop mirroring. The bar remembers the last mode you chose. Choose
  **Start live input** each time you want to begin mirroring.

## Session logging

Use **Shell > Start session log** to save new output from the selected SSH, SFTP,
or local terminal session as text. **Shell > Stop session log** ends it. You can
also right-click a session tab or tile header for these actions.
Enable **Session > Log terminal output automatically** on a saved connection to record
from startup.

Recordings default to
`~/SSHBrowse/logs/YYYY-MM-DD/hostname-YYYY-MM-DD_HH-MM-SS.txt`, using the local
start time, with start and end timestamps inside the file. Choose another root
folder in **Settings > Terminal > Session logs**.

Each recording uses one file and stops at 100 MiB while the terminal keeps
running. Old logs are kept until you delete them. Logs can contain sensitive
output, and SSHBrowse does not redact or encrypt them. Full-screen programs and
characters rendered with different Unicode width rules may not produce an
accurate transcript.

## Backup and restore

Use **Settings > General > Backup & restore** to move connections, folders, and
jump-host links between computers. Export can also include app preferences.

Import previews the changes. **Add to saved connections** keeps your library;
**Replace saved connections** replaces it. Preferences stay unchanged unless
you select **Restore app preferences**. Close all tabs before replacing or
restoring preferences.

SSH keys and OpenSSH configuration must be moved separately; update key paths
on the new computer. Keep backups private. Each import saves the previous setup
to `before-import.sshbrowse.json`, overwritten by the next import. Import it
with **Replace saved connections** to recover your setup.

## Appearance

Settings > Appearance includes compact theme previews, terminal font and color
controls, and interface sizing. Classic Graphite is the default; saved theme
choices are retained. Custom lets you choose surface, accent, and terminal
background colors. Text and ANSI colors adjust for readability. Select Follow
interface to use the custom terminal background, or Neutral black to keep it
black. Custom colors are included in Backup & restore; older backups use the
default custom palette. Restoring new backups with preferences requires a
version of SSHBrowse that supports custom palettes.
