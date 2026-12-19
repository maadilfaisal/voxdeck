import os, re, sys, signal, select, time
from pathlib import Path
import gi
gi.require_version('Wnck','3.0')
from gi.repository import Wnck, Gdk, Gio, GLib

targets={
    'spotify_spotify.desktop':('spotify',r'/snap/spotify/\d+/usr/share/spotify/spotify'),
    'chatgpt.desktop':('chatgpt',r'/usr/lib/chatgpt/ChatGPT'),
    'google-chrome.desktop':('google-chrome',r'/opt/google/chrome/chrome'),
    'firefox_firefox.desktop':('firefox',r'/snap/firefox/\d+/usr/lib/firefox/firefox'),
}
def valid(pid, pattern):
    try:
        p=Path('/proc')/str(pid)
        return pid>1 and p.stat().st_uid==os.getuid() and re.fullmatch(pattern,os.readlink(p/'exe'))
    except OSError: return False

def firefox_owner():
    bus=Gio.bus_get_sync(Gio.BusType.SESSION,None)
    def call(method,args=None):
        return bus.call_sync('org.freedesktop.DBus','/org/freedesktop/DBus','org.freedesktop.DBus',method,args,None,Gio.DBusCallFlags.NONE,450,None).unpack()[0]
    owners={call('GetConnectionUnixProcessID',GLib.Variant('(s)',(name,))) for name in call('ListNames') if name.startswith('org.mozilla.firefox.')}
    if len(owners)>1: raise ValueError('Multiple Firefox profiles')
    return next(iter(owners),None)

def run(app,mode):
    cls,pattern=targets[app]
    if not isinstance(Gdk.Display.get_default(),__import__('gi.repository.GdkX11',fromlist=['X11Display']).X11Display): raise ValueError()
    screen=Wnck.Screen.get_default()
    def windows():
        screen.force_update()
        return [w for w in screen.get_windows() if w.get_window_type()==Wnck.WindowType.NORMAL and (w.get_class_group_name() or '').lower()==cls and valid(w.get_pid(),pattern)]
    found=windows()
    if found:
        if mode=='probe': return 'window'
        ids={w.get_xid() for w in found}
        for w in found: w.close(0)
        Gdk.Display.get_default().flush()
        deadline=time.monotonic()+1.6
        while time.monotonic()<deadline:
            ctx=GLib.MainContext.default()
            while ctx.pending(): ctx.iteration(False)
            if not any(w.get_xid() in ids for w in windows()): return 'closed'
            time.sleep(.025)
        return 'pending'
    if cls=='firefox':
        pid=firefox_owner()
        if pid:
            with os.fdopen(os.pidfd_open(pid),'rb',buffering=0) as handle:
                if not valid(pid,pattern) or firefox_owner()!=pid: raise ValueError()
                caught=int(re.search(r'^SigCgt:\s+(\w+)',Path(f'/proc/{pid}/status').read_text(),re.M)[1],16)
                if not caught & (1<<(signal.SIGTERM-1)): raise ValueError()
                if mode=='probe': return 'firefox-quit'
                # Native Wayland Firefox handles SIGTERM as full browser quit.
                # Only available after the explicit all-tabs warning and approval.
                if mode!='approved-close': raise ValueError()
                signal.pidfd_send_signal(handle.fileno(),signal.SIGTERM)
                return 'closed' if select.select([handle],[],[],3)[0] else 'pending'
    return 'absent'
if __name__=='__main__':
    app,mode=sys.argv[1:]
    if mode not in ('probe','approved-close'): sys.exit(2)
    print(run(app,mode))
