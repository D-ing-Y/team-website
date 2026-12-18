using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Security.Cryptography;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using Map = System.Collections.Generic.Dictionary<string,object>;

internal partial class Client
{
    class Row{
        public TextBlock Quick, State, Flag;
        public CheckBox Check;
        public Button Open,Control;
        public bool Enabled,Held;
        public string Value="idle";
    }
    readonly Dictionary<string,string> stateNames=new Dictionary<string,string>{
        {"idle","待启动"},{"offline","未连接"},{"ready","已登录"},{"loading","检查中"},{"login","需要登录"},
        {"verification","需要验证"},{"manual","接管中"},{"capacity","额度受限"},{"busy","采集中"},{"interrupted","需检查原窗口"}
    };
    readonly Dictionary<string,string> links=new Dictionary<string,string>{
        {"initializing","初始化中"},{"paused","已暂停"},{"connecting","正在连接"},{"connected","云端已连接"},
        {"offline","断线重连中"},{"unauthorized","设备未获授权"},{"busy","已有设备在线"},{"draining","等待回传"},{"stopped","进程已退出"}
    };
    string Label(string id){int i=Array.IndexOf(ids,id);return i<0?"其他":labels[i];}
    void MakePlatform(int i){
        string id=ids[i];
        var row=rows[id]=new Row();
        foreach(bool compact in new[]{true,false}){
            var grid=new Grid {Height=compact?39:74};
            var line=new Border {Child=grid,BorderBrush=ColorOf("#EDF1F2"),BorderThickness=new Thickness(0,0,0,1)};
            Ui<StackPanel>(compact?"OverviewRows":"PlatformRows").Children.Add(line);
            foreach(var size in compact?new int[]{40,0,148,105}:new int[]{44,0,115,86,108,86})
                grid.ColumnDefinitions.Add(new ColumnDefinition{Width=size==0?new GridLength(1,GridUnitType.Star):new GridLength(size)});
            var logo=new Border{Background=ColorOf(palette[i]),CornerRadius=new CornerRadius(7),Height=compact?26:32,Width=compact?26:32,HorizontalAlignment=HorizontalAlignment.Left,
                Child=new TextBlock{Text=initials[i],FontSize=15,FontWeight=FontWeights.Bold,Foreground=Brushes.White,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center}};
            grid.Children.Add(logo);
            var title=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
            title.Children.Add(new TextBlock{Text=labels[i],FontWeight=FontWeights.SemiBold});
            if(!compact)title.Children.Add(new TextBlock{Text=i==0?"夸克 · 专用页面":"Chrome · 独立资料",Foreground=ColorOf("#6A7D84"),FontSize=12,Margin=new Thickness(0,3,0,0)});
            Grid.SetColumn(title,1);grid.Children.Add(title);
            var status=new TextBlock{VerticalAlignment=VerticalAlignment.Center,FontSize=13};
            Grid.SetColumn(status,2);grid.Children.Add(status);
            if(compact){
                row.Quick=status;row.Flag=new TextBlock{VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Right,FontSize=12,Foreground=ColorOf("#627780")};
                Grid.SetColumn(row.Flag,3);grid.Children.Add(row.Flag);
            }else{
                row.State=status;row.Check=new CheckBox{Content="启用"};
                Grid.SetColumn(row.Check,3);grid.Children.Add(row.Check);
                row.Open=new Button{Content="打开登录",Padding=new Thickness(8,7,8,7),VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,8,0)};
                Grid.SetColumn(row.Open,4);grid.Children.Add(row.Open);
                row.Open.Click+=delegate{Send(new{op="open",platform=id});Log("请在"+labels[i]+"专用窗口操作，登录或验证后刷新状态。");};
                row.Control=new Button{Content="接管",Padding=new Thickness(6,7,6,7),VerticalAlignment=VerticalAlignment.Center};
                Grid.SetColumn(row.Control,5);grid.Children.Add(row.Control);
                row.Control.Click+=delegate{Send(new{op="takeover",platform=id,action=row.Held?"close":"open"});};
            }
        }
        RenderPlatform(id);
    }
    void RenderPlatform(string id){
        var r=rows[id];
        string key=records.Any(item=>item.Active&&item.Platform==Label(id))?"busy":r.Value;
        string title=stateNames.ContainsKey(key)?stateNames[key]:"待检查";
        var ink=ColorOf(key=="ready"?"#05786B":key=="idle"?"#788B94":key=="loading"||key=="busy"?"#25629D":"#B65A1D");
        r.Quick.Text=r.State.Text="●  "+title;r.Quick.Foreground=r.State.Foreground=ink;
        r.Flag.Text=r.Enabled?"已启用":"未启用";
        r.Open.Content=key=="idle"||key=="login"?"打开登录":key=="offline"?"重新打开":"打开浏览器";
        r.Control.Content=r.Held?"交还":"接管";
        r.Control.IsEnabled=initialized&&key!="idle"&&key!="offline"&&key!="busy"&&key!="loading";
    }
    void SetControls(bool idle){
        foreach(var b in editors)b.IsEnabled=idle;
        foreach(var row in rows.Values){row.Check.IsEnabled=idle;row.Open.IsEnabled=initialized;}
        foreach(var id in new[]{"DeviceName","Endpoint","AtLogin","Tray","Auto","Interval"})Ui<Control>(id).IsEnabled=idle;
        Btn("Toggle").IsEnabled=(initialized&&!saving&&connection!="draining")||connection=="stopped";
        Btn("TestConnection").IsEnabled=Btn("Refresh").IsEnabled=Btn("Copy").IsEnabled=initialized;
    }
    void LinkState(string s){
        connection=s;Text("Link").Text="●  "+links[s];
        Text("Link").Foreground=ColorOf(s=="unauthorized"||s=="offline"||s=="busy"||s=="stopped"?"#A14313":"#11695C");
        Btn("Toggle").Content=s=="stopped"?"重启进程":s=="paused"||s=="initializing"?"开始接收任务":s=="draining"?"正在暂停":"暂停接收";
        SetControls(s=="paused"&&initialized&&!saving);
        Report("connection "+s);
        if(s=="unauthorized")Log("设备未获授权。请在连接配置中复制摘要，联系管理员核对登记与出口。","注意");
        else if(s=="busy")Log("已有采集机在线。请先核实原设备上的任务。","注意");
        else Log("连接状态 · "+links[s],s=="offline"?"注意":"信息");
    }
    string[] Platforms(Map m){return ((System.Collections.IEnumerable)m["platforms"]).Cast<object>().Select(x=>x.ToString()).ToArray();}
    Map original;
    bool registeredStartup;
    void Config(Map m){
        original=m;
        endpoint=Box("Endpoint").Text=Str(m,"url");
        Text("Device").Text=Box("DeviceName").Text=Str(m,"name");
        Box("Digest").Text=Str(m,"digest");
        Box("Interval").Text=Str(m,"interval");
        Check("Tray").IsChecked=toTray=Yes(m,"tray");Check("Auto").IsChecked=Yes(m,"auto");
        if(!saving)Check("AtLogin").IsChecked=registeredStartup=AtLogin();
        previewSite=false;
        Text("Trust").Text=Str(m,"cert")==""?"使用系统信任的证书。":"已使用站点证书。SHA-256 指纹  "+Str(m,"cert");
        Text("Location").Text="程序目录  "+Root+"\n资料目录  "+Path.Combine(profileRoot,"data");
        initialized=true;
        foreach(var id in ids){
            rows[id].Check.IsChecked=rows[id].Enabled=Platforms(m).Contains(id);
            RenderPlatform(id);
        }
        SetControls(connection=="paused"&&!saving);
        Refresh();
    }
    bool Changed(){
        return original==null||previewSite||Box("Endpoint").Text.Trim()!=endpoint||Box("DeviceName").Text.Trim()!=Str(original,"name")||
            Box("Interval").Text!=Str(original,"interval")||Check("AtLogin").IsChecked!=registeredStartup||
            Check("Tray").IsChecked!=toTray||Check("Auto").IsChecked!=Yes(original,"auto")||
            ids.Any(id=>rows[id].Enabled!=rows[id].Check.IsChecked);
    }
    void Save(){
        int seconds;
        if(!Int32.TryParse(Box("Interval").Text,out seconds)||seconds<0||seconds>60){Log("采集间隔请输入 0 至 60 的整数。","注意");return;}
        var platforms=ids.Where(id=>rows[id].Check.IsChecked==true).ToArray();
        if(platforms.Length==0){Log("请至少启用一个平台。","注意");return;}
        string url=Box("Endpoint").Text.Trim(),name=Box("DeviceName").Text.Trim();
        if(name.Length==0){Log("请填写设备名称。","注意");return;}
        if((previewSite||url!=endpoint)&&!Confirm("将保存当前各页的配置。更换服务器或证书会切换设备身份，需重新向维护人员登记。继续吗？"))return;
        savedLogin=Check("AtLogin").IsChecked==true;
        startupChanged=savedLogin!=registeredStartup;
        saving=true;SetControls(false);
        Send(new{op="save",options=new{name,url,platforms,interval=seconds,tray=Check("Tray").IsChecked==true,auto=Check("Auto").IsChecked==true}});
    }
    const string StartupKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
    const string StartupName="LianwenGEO";
    bool AtLogin(){
        using(var key=Registry.CurrentUser.OpenSubKey(StartupKey))
            return key!=null&&(key.GetValue(StartupName) as string)=="\""+Executable+"\"";
    }
    void Import(){
        var picker=new OpenFileDialog{Filter="公开站点配置|*.json",Title="选择维护团队提供的站点文件"};
        if(picker.ShowDialog(window)==true)Send(new{op="site",path=picker.FileName});
    }
    void Update(){
        var file=new OpenFileDialog{Filter="联问安装包|Lianwen-GEO-Setup*.exe",Title="选择维护团队发布的新版本"};
        if(file.ShowDialog(window)!=true)return;
        string hash;
        using(var stream=File.OpenRead(file.FileName))using(var sha=SHA256.Create())
            hash=BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","");
        if(!Confirm("请与发布方提供的 SHA-256 核对，一致后才继续。\n\n"+hash+"\n\n将退出并打开安装程序。选择新目录，保留已有资料。"))return;
        pendingUpdate=file.FileName;RequestExit();
    }
    void Receive(Map m){
        string id=Str(m,"platform");
        switch(Str(m,"type")){
        case "config":
            bool initial=!initialized;
            Config(m);
            if(initial)Later(Ready);
            break;
        case "connection": LinkState(Str(m,"value"));break;
        case "task": TaskEvent(m);break;
        case "platform":
            rows[id].Value=Str(m,"value");rows[id].Held=Yes(m,"held");
            RenderPlatform(id);Refresh();
            Report(id+" "+rows[id].Value);
            Log(Label(id)+" · "+rows[id].State.Text);break;
        case "hostExit": Log(Label(id)+"采集进程已退出。请检查浏览器安装、资料目录和端口。","注意");break;
        case "focus":FocusBrowser(Convert.ToInt32(m["pid"]));break;
        case "log":
            Log(Str(m,"message"),Str(m,"level"));break;
        case "rejected":saving=false;SetControls(connection=="paused");break;
        case "saved":
            saving=false;SetControls(connection=="paused");
            Log("配置已保存。点击开始接收任务后生效。");
            if(startupChanged && !diagnostic){
                try{
                    using(var key=Registry.CurrentUser.CreateSubKey(StartupKey)){
                        if(savedLogin)key.SetValue(StartupName,"\""+Executable+"\"");
                        else key.DeleteValue(StartupName,false);
                    }
                    registeredStartup=savedLogin;
                }catch{Check("AtLogin").IsChecked=registeredStartup;Log("其余配置已保存，系统未允许修改登录启动项。","注意");}
            }
            if(mode=="--self-test"){Report("settings saved");RequestExit();}
            break;
        case "tested":
            Log(Yes(m,"ok")?"服务器 TLS 连接正常。开始接收后核对设备授权。":"服务器未响应或证书校验失败。请核对地址、网络和站点证书。",Yes(m,"ok")?"信息":"注意");
            Report("tls "+Yes(m,"ok"));break;
        case "preview":
            previewSite=true;Box("Endpoint").Text=Str(m,"url");
            Text("Trust").Text=Yes(m,"custom")?"待保存 · 将使用站点文件中的证书":"待保存 · 将使用系统证书";
            foreach(var item in ids)rows[item].Check.IsChecked=Platforms(m).Contains(item);
            Log("站点信息已载入，请核对地址和平台选择后保存。");break;
        case "busy":exitRequested=false;pendingUpdate=null;RestoreIfHidden();Log("请等待在途任务完成再退出。","注意");break;
        case "exiting":Finish(0);break;
        }
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr handle);
    [System.Runtime.InteropServices.DllImport("user32.dll")]static extern bool ShowWindowAsync(IntPtr handle,int state);
    void FocusBrowser(int pid){
        try{
            using(var proc=Process.GetProcessById(pid)){
                if(proc.ProcessName.ToLowerInvariant()!="quark")return;
                ShowWindowAsync(proc.MainWindowHandle,9);SetForegroundWindow(proc.MainWindowHandle);
            }
        }catch{Log("请切换至夸克专用窗口。");}
    }
    void Ready(){
        if(!diagnostic){if(Yes(original,"auto"))Send(new{op="start"});return;}
        if(mode=="--verify-link"){Send(new{op="test",url=endpoint});Send(new{op="start"});return;}
        RenderPage(0);
    }
    void RenderPage(int i){
        var view=(FrameworkElement)window.Content;
        Go(i);
        view.Measure(new Size(1100,730));
        view.Arrange(new Rect(0,0,1100,730));
        view.UpdateLayout();
        window.Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.ContextIdle,new Action(delegate{
            view.Measure(new Size(1100,730));view.Arrange(new Rect(0,0,1100,730));view.UpdateLayout();
            if(Text("Headline").Text!=names[i])throw new InvalidDataException();
            if(mode=="--preview"){
                var image=new RenderTargetBitmap(1100,730,96,96,PixelFormats.Pbgra32);image.Render(view);
                var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));
                using(var output=File.Create(Path.Combine(Data,"preview-"+i+".png")))encoder.Save(output);
            }
            if(i<5){RenderPage(i+1);return;}
            Report("six views OK");
            if(mode=="--self-test")Save();else RequestExit();
        }));
    }
}
