using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Forms = System.Windows.Forms;
using Map = System.Collections.Generic.Dictionary<string,object>;

[assembly: AssemblyTitle("联问 GEO 采集端")]
[assembly: AssemblyProduct("联问 GEO")]
[assembly: AssemblyVersion("2.1.1.0")]

internal partial class Client
{
    const string Title="联问 GEO 采集端";
    static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Data=Path.Combine(Root,"data");
    static readonly string Executable=Assembly.GetExecutingAssembly().Location;
    static readonly UTF8Encoding Utf8=new UTF8Encoding(false);
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer { MaxJsonLength=2097152 };
    readonly string mode;
    readonly Window window;
    readonly string[] names={"运行概览","平台管理","检测任务","连接配置","运行日志","系统设置"};
    readonly string[] ids={"qwen","doubao","yuanbao","kimi","wenxin"};
    readonly string[] labels={"千问","豆包","腾讯元宝","Kimi","百度文心"};
    readonly string[] palette={"#684CC5","#166DBF","#0C8871","#283D53","#385BC8"};
    readonly string[] initials={"千","豆","元","K","文"};
    readonly Dictionary<string,Row> rows=new Dictionary<string,Row>();
    readonly List<Button> editors=new List<Button>();
    Process agent;
    Forms.NotifyIcon tray;
    string profileRoot, connection="initializing", endpoint, pendingUpdate;
    bool initialized, exitRequested, ending, toTray, previewSite, saving, savedLogin, startupChanged;
    int exitCode;
    readonly DispatcherTimer heartbeat=new DispatcherTimer {Interval=TimeSpan.FromSeconds(1)};
    readonly DateTime opened=DateTime.UtcNow;
    readonly string report=Path.Combine(Data,"desktop-check.txt");
    bool diagnostic {get{return mode!="";}}
    T Ui<T>(string id) where T:class {return (T)window.FindName(id);}
    TextBlock Text(string id){return Ui<TextBlock>(id);}
    Button Btn(string id){return Ui<Button>(id);}
    TextBox Box(string id){return Ui<TextBox>(id);}
    CheckBox Check(string id){return Ui<CheckBox>(id);}
    static SolidColorBrush ColorOf(string text){return (SolidColorBrush)new BrushConverter().ConvertFromString(text);}
    static string Str(Map e,string key){return e.ContainsKey(key)?Convert.ToString(e[key]):"";}
    static bool Yes(Map e,string key){return e.ContainsKey(key)&&Convert.ToBoolean(e[key]);}
    static Visibility Show(bool on){return on?Visibility.Visible:Visibility.Collapsed;}
    static void Alert(string text){MessageBox.Show(text,Title,MessageBoxButton.OK,MessageBoxImage.Information);}
    static bool Confirm(string text){return MessageBox.Show(text,Title,MessageBoxButton.YesNo,MessageBoxImage.Question)==MessageBoxResult.Yes;}
    void Report(string s){if(diagnostic) File.AppendAllText(report,s+"\r\n",Utf8);}
    void Later(Action action){window.Dispatcher.BeginInvoke(action);}
    void Act(string name,Action action){Btn(name).Click+=delegate {try{action();}catch(Exception){Log("操作未完成，请检查本地文件、权限或系统设置。","注意");}};}
    void Go(int page){
        for(int i=0;i<6;i++)Ui<FrameworkElement>("Page"+i).Visibility=Show(i==page);
        Text("Headline").Text=names[page];
        Ui<RadioButton>("Nav"+page).IsChecked=true;
    }
    [STAThread]
    public static int Main(string[] args)
    {
        string mode=args.Length==0?"":args[0];
        if(args.Length>1||!new[]{"","--self-test","--preview","--verify-link"}.Contains(mode))return 2;
        try {
            string marker=Path.Combine(Root,".installing");
            if(File.Exists(marker))throw new InvalidDataException();
            bool first;
            using(var mutex=new Mutex(true,@"Local\LianwenGeo-"+(mode=="--self-test"||mode=="--preview"?Root.GetHashCode().ToString():"Desktop"),out first)){
                if(!first){
                    if(mode=="")Alert("客户端已经运行，请从系统托盘打开。");
                    return 3;
                }
                // The desktop and an SSH diagnostic can be in separate Windows sessions.
                FileStream lease;
                try{lease=new FileStream(Path.Combine(Data,"desktop.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);}
                catch(IOException){
                    if(mode=="")Alert("当前安装已有实例在运行，请稍后再试。");
                    return 3;
                }
                using(lease){
                    var app=new Application { ShutdownMode=ShutdownMode.OnExplicitShutdown };
                    var client=new Client(mode);
                    app.DispatcherUnhandledException+=delegate(object s,DispatcherUnhandledExceptionEventArgs e){
                        e.Handled=true;client.Report("error "+e.Exception.GetType().Name);
                        if(mode=="")Alert("客户端发生异常，请检查运行日志后重新启动。");
                        client.Finish(1);
                    };
                    app.Startup+=delegate{client.Open();};
                    return app.Run();
                }
            }
        } catch(Exception e) {
            if(mode!="")File.WriteAllText(Path.Combine(Data,"desktop-check.txt"),e.ToString().Split('\n')[0],Utf8);
            else Alert("无法加载客户端。请确认安装完整，且本机支持 .NET Framework 4.8。");
            return 1;
        }
    }
    Client(string mode)
    {
        this.mode=mode;
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Main.xaml"))
            window=(Window)XamlReader.Load(stream);
        if(!diagnostic){
            window.MinHeight=Math.Min(window.MinHeight,SystemParameters.WorkArea.Height);
            window.MinWidth=Math.Min(window.MinWidth,SystemParameters.WorkArea.Width);
            window.Width=Math.Min(window.Width,SystemParameters.WorkArea.Width);
            window.Height=Math.Min(window.Height,SystemParameters.WorkArea.Height);
        }
        var location=Path.Combine(Data,"profile-root.txt");
        profileRoot=File.Exists(location)?File.ReadAllText(location,Utf8).Trim():Root;
        if(!Path.IsPathRooted(profileRoot)||!File.Exists(Path.Combine(profileRoot,"data","worker.key")))throw new IOException();
        if(diagnostic)File.WriteAllText(report,"WPF 2.1.1\r\n",Utf8);
        for(int i=0;i<6;i++){
            int page=i;
            Ui<RadioButton>("Nav"+i).Checked+=delegate{Go(page);};
        }
        for(int i=0;i<ids.Length;i++)MakePlatform(i);
        Go(0);
        Act("Manage",()=>Go(1));Act("AllTasks",()=>Go(2));
        Act("Toggle",Toggle);
        Act("Refresh",()=>Send(new{op="refresh"}));
        Act("Shutdown",RequestExit);
        Act("Copy",()=>{Clipboard.SetText(Box("Digest").Text);Log("已复制设备摘要。");});
        Act("Folder",()=>OpenFolder(Root));
        Act("Profiles",()=>OpenFolder(Path.Combine(profileRoot,"data")));
        Act("SavePlatforms",Save);
        Act("SaveConnection",Save);
        Act("SaveSystem",Save);
        Act("TestConnection",()=>{Log("正在检查地址与服务器证书…");Send(new{op="test",url=Box("Endpoint").Text.Trim()});});
        Act("Reset",()=>Send(new{op="reset"}));
        Act("Restore",()=>Send(new{op="site",path=""}));
        Act("Import",Import);
        Act("Update",Update);
        Act("Export",ExportLog);
        Ui<ComboBox>("Filter").SelectionChanged+=delegate{Refresh();};
        foreach(var id in new[]{"SaveConnection","SaveSystem","SavePlatforms","Reset","Restore","Import","Update"})editors.Add(Btn(id));
        SetControls(false);
        window.Closing+=delegate(object sender,System.ComponentModel.CancelEventArgs e){
            if(ending)return;
            e.Cancel=true;
            if(toTray && tray!=null){window.Hide();tray.ShowBalloonTip(1800,Title,"采集端仍在后台运行，双击托盘图标可以恢复。",Forms.ToolTipIcon.Info);}
            else RequestExit();
        };
        heartbeat.Tick+=delegate{
            if(ending)return;
            if(HasActive())Refresh();
            var age=(DateTime.UtcNow-opened).TotalSeconds;
            if(diagnostic){
                if(mode=="--verify-link"){
                    if(!HasActive() && (File.Exists(Path.Combine(Data,"verify.stop"))||age>600))RequestExit();
                }else if(age>40)Finish(4);
            }
        };
    }
    void Open()
    {
        if(!diagnostic){
            tray=new Forms.NotifyIcon {Icon=System.Drawing.Icon.ExtractAssociatedIcon(Executable),Text=Title,Visible=true};
            var menu=new Forms.ContextMenuStrip();
            menu.Items.Add("打开联问",null,delegate{RestoreWindow();});
            menu.Items.Add("开始 / 暂停",null,delegate{if(Btn("Toggle").IsEnabled)Toggle();});
            menu.Items.Add("退出客户端",null,delegate{RequestExit();});
            tray.ContextMenuStrip=menu;
            tray.DoubleClick+=delegate{RestoreWindow();};
            window.Show();
        }
        ReadHistory();
        Refresh();
        heartbeat.Start();
        Launch();
    }
    void RestoreWindow(){window.Show();window.WindowState=WindowState.Normal;window.Activate();}
    void OpenFolder(string dir){Process.Start(new ProcessStartInfo(dir){UseShellExecute=true});}
    void Launch(){
        var info=new ProcessStartInfo(Path.Combine(Root,@"node-runtime\node.exe"),
            "windows/agent.mjs"+(mode=="--verify-link"?" --attach":"")){
            WorkingDirectory=Path.Combine(Root,"worker"),UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=Utf8,StandardErrorEncoding=Utf8};
        foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS","NODE_TLS_REJECT_UNAUTHORIZED","NODE_DEBUG"})info.EnvironmentVariables.Remove(key);
        info.EnvironmentVariables["GEO_WINDOWS_ROOT"]=profileRoot;
        info.EnvironmentVariables["TMP"]=info.EnvironmentVariables["TEMP"]=Path.Combine(Root,"temp");
        var proc=agent=new Process{StartInfo=info,EnableRaisingEvents=true};
        proc.OutputDataReceived+=delegate(object s,DataReceivedEventArgs e){
            if(e.Data==null||e.Data.Length>8192)return;
            Later(delegate{
                if(agent!=proc || ending)return;
                Map m;
                try{m=Json.Deserialize<Map>(e.Data);}catch{return;}
                if(m!=null)Receive(m);
            });
        };
        proc.ErrorDataReceived+=delegate{}; // Never surface raw provider messages or credentials.
        proc.Exited+=delegate{
            Later(delegate{
                if(ending||exitRequested){ending=true;Complete();return;}
                if(agent!=proc)return;
                agent=null;initialized=false;saving=false;
                MarkInterrupted();
                LinkState("stopped");Log("采集进程已停止。请检查配置和安装目录后点击重启。","注意");
                if(diagnostic)Finish(5);
            });
        };
        proc.Start();proc.BeginOutputReadLine();proc.BeginErrorReadLine();
    }
    void Send(object message){
        if(agent==null || agent.HasExited)return;
        var bytes=Utf8.GetBytes(Json.Serialize(message)+"\n");
        try{var pipe=agent.StandardInput.BaseStream;pipe.Write(bytes,0,bytes.Length);pipe.Flush();}
        catch(IOException){if(!ending)Log("采集进程的连接已中断。","注意");}
    }
    void Toggle(){
        if(connection=="stopped"){LinkState("initializing");Launch();return;}
        if(!initialized || saving)return;
        if(connection=="paused"&&Changed()){Log("有未保存的更改。请先保存配置或取消修改。","注意");return;}
        Send(new{op=connection=="paused"?"start":"pause"});
    }
    void RestoreIfHidden(){if(!diagnostic&&!window.IsVisible)RestoreWindow();}
    void RequestExit(){
        if(ending)return;
        if(HasActive()){RestoreIfHidden();Log("有任务正在执行，请先暂停并等待回传完成。","注意");return;}
        if(agent==null||agent.HasExited)Finish(0);
        else {exitRequested=true;Send(new{op="exit"});}
    }
    void Finish(int code){
        if(ending)return;
        ending=true;exitCode=code;
        if(agent==null||agent.HasExited){Complete();return;}
        try{agent.StandardInput.Close();}catch(IOException){}
        var timeout=new DispatcherTimer{Interval=TimeSpan.FromSeconds(7)};
        timeout.Tick+=delegate{timeout.Stop();try{if(!agent.HasExited)agent.Kill();}catch{} Complete();};
        timeout.Start();
    }
    void Complete(){
        heartbeat.Stop();
        if(tray!=null){tray.Visible=false;tray.Dispose();tray=null;}
        if(pendingUpdate!=null)Process.Start(new ProcessStartInfo(pendingUpdate){UseShellExecute=true});
        Report("exit "+exitCode);
        Application.Current.Shutdown(exitCode);
    }
}
