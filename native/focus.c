#include <gio/gio.h>
#include <X11/Xlib.h>
#include <X11/Xatom.h>
#include <X11/Xutil.h>
#include <unistd.h>
#include <stdio.h>
#include <string.h>
#include <limits.h>
#include <fnmatch.h>
static const struct target {const char *id,*klass,*exe;} targets[]={
 {"spotify_spotify.desktop","Spotify","/snap/spotify/*/usr/share/spotify/spotify"},
 {"chatgpt.desktop","Chatgpt","/usr/lib/chatgpt/ChatGPT"},
 {"google-chrome.desktop","Google-chrome","/opt/google/chrome/chrome"},
 {"firefox_firefox.desktop","firefox","/snap/firefox/*/usr/lib/firefox/firefox"},
 {"cursor.desktop","Cursor","/usr/share/cursor/cursor"},
 {"code_code.desktop","Code","/snap/code/*/usr/share/code/code"},
 {NULL,NULL,NULL}
};
static unsigned long *property(Display*d,Window w,const char*name,Atom type,unsigned long *count){
 Atom actual;int bits;unsigned long rest;unsigned char *data=NULL;
 if(XGetWindowProperty(d,w,XInternAtom(d,name,False),0,2048,False,type,&actual,&bits,count,&rest,&data)!=Success || actual!=type || bits!=32 || !*count){
  if(data) XFree(data);
  return NULL;
 }
 return (unsigned long*)data;
}
static int ignore(Display*d,XErrorEvent*e){return 0;}
static int match(Display*d,Window w,const struct target*t){
 XClassHint c={0};
 if(!XGetClassHint(d,w,&c))return 0;
 int ok=c.res_class && !strcasecmp(c.res_class,t->klass);
 if(c.res_name) XFree(c.res_name);
 if(c.res_class) XFree(c.res_class);
 if(!ok)return 0;
 unsigned long n,*pid=property(d,w,"_NET_WM_PID",XA_CARDINAL,&n);
 if(!pid)return 0;
 char path[64],exe[PATH_MAX];
 snprintf(path,sizeof path,"/proc/%lu/exe",*pid);XFree(pid);
 ssize_t len=readlink(path,exe,sizeof exe-1);
 if(len<1)return 0;
 exe[len]=0;
 return fnmatch(t->exe,exe,FNM_PATHNAME)==0;
}
static int dock(const char*id){
 GSettings *shell=g_settings_new("org.gnome.shell");
 char **apps=g_settings_get_strv(shell,"favorite-apps");
 for(int i=0;apps[i] && i<9;i++)if(!strcmp(apps[i],id)){
  char key[64],shortcut[32];
  snprintf(key,sizeof key,"switch-to-application-%d",i+1);
  snprintf(shortcut,sizeof shortcut,"<Super>%d",i+1);
  GSettings *keys=g_settings_new("org.gnome.shell.keybindings");
  if(g_strv_contains((const char*const*)g_settings_get_strv(keys,key),shortcut)){
   printf("dock:%d\n",i+1);return 0;
  }
 }
 return 1;
}
// Use the standard desktop Activate method on an already owned bus name.
// NO_AUTO_START ensures the ordinary desktop launcher handles cold starts.
static int activate_running(const char*desktop,int probe){
 if(!g_str_has_suffix(desktop,".desktop"))return 1;
 gchar *id=g_strndup(desktop,strlen(desktop)-8);
 if(!g_application_id_is_valid(id))return 1;
 GDBusConnection *bus=g_bus_get_sync(G_BUS_TYPE_SESSION,NULL,NULL);
 if(!bus)return 1;
 gchar *object=g_strconcat("/",id,NULL);
 g_strdelimit(object,".",'/');g_strdelimit(object,"-", '_');
 GError *err=NULL;
 GVariant *result=g_dbus_connection_call_sync(bus,id,object,
  probe?"org.freedesktop.DBus.Peer":"org.freedesktop.Application",probe?"Ping":"Activate",
  probe?NULL:g_variant_new("(a{sv})",NULL),G_VARIANT_TYPE_UNIT,
  G_DBUS_CALL_FLAGS_NO_AUTO_START,250,NULL,&err);
 if(result){puts(probe?"found":"focus");return 0;}
 if(!probe && err && (g_error_matches(err,G_IO_ERROR,G_IO_ERROR_TIMED_OUT) ||
   g_error_matches(err,G_DBUS_ERROR,G_DBUS_ERROR_NO_REPLY))){
   puts("uncertain");return 0;
 }
 return 1;
}
int main(int argc,char**argv){
 if(argc!=3)return 1;
 const struct target*t=targets;
 while(t->id && strcmp(t->id,argv[1])) t++;
 if(!t->id)return activate_running(argv[1],!strcmp(argv[2],"probe"));
 Display*d=XOpenDisplay(NULL); if(!d)return 1;
 XSetErrorHandler(ignore);
 Window root=DefaultRootWindow(d);
 unsigned long n=0,*wins=property(d,root,"_NET_CLIENT_LIST_STACKING",XA_WINDOW,&n);
 while(wins && n){
  Window w=wins[--n];if(!match(d,w,t))continue;
  if(!strcmp(argv[2],"probe")){puts("found");return 0;}
  XEvent ev={0};ev.xclient.type=ClientMessage;ev.xclient.window=w;
  ev.xclient.message_type=XInternAtom(d,"_NET_ACTIVE_WINDOW",False);
  ev.xclient.format=32;ev.xclient.data.l[0]=2;ev.xclient.data.l[1]=CurrentTime;
  if(!XSendEvent(d,root,False,SubstructureRedirectMask|SubstructureNotifyMask,&ev))return 1;
  XSync(d,False);puts("focus");return 0;
 }
 if(!strcmp(argv[2],"dock") && !strcmp(argv[1],"firefox_firefox.desktop")) return dock(argv[1]);
 return 1;
}
