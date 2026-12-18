using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Win32;
using Map=System.Collections.Generic.Dictionary<string,object>;

internal partial class Client
{
    public class Entry {
        public string Time {get;set;}
        public string Message {get;set;}
        public string Level {get;set;}
    }
    public class Job {
        public string Id {get;set;}
        public string Platform {get;set;}
        public string Status {get;set;}
        public long Started {get;set;}
        public long Ended {get;set;}
        public string Number {get{return Id.Substring(0,8);}}
        public bool Active {get{return Ended==0;}}
        public DateTime Local {get{return new DateTime(Started,DateTimeKind.Utc).ToLocalTime();}}
        public string Time {get{return Local.ToString("MM-dd HH:mm:ss");}}
        public double Seconds {get{return Math.Max(0,((Active?DateTime.UtcNow.Ticks:Ended)-Started)/10000000.0);}}
        public string Duration {get{return Seconds.ToString("0.0")+" 秒";}}
    }
    List<Entry> log=new List<Entry>();
    List<Job> records=new List<Job>();
    readonly string logPath=Path.Combine(Data,"events.json"),taskPath=Path.Combine(Data,"history.json");
    readonly Dictionary<string,string> phases=new Dictionary<string,string>{
        {"waiting","等待间隔"},{"running","正在采集"},{"verified","已回传 · 有效"},{"unverified","联网未核实"},
        {"partial","回答不完整"},{"needs_login","等待登录或验证"},{"failed","平台采集失败"},
        {"native_unbound","未能绑定原会话"},{"native_mismatch","原会话不匹配"},{"native_draft","有未发草稿"},
        {"native_conflict","任务冲突"},{"native_interrupted","本轮采集中断"},{"send_uncertain","发送未确认"},
        {"continuation_lost","原会话已变化"},{"answer_interrupted","回答读取中断"},{"worker_busy","等待空闲"},
        {"input_failed","输入未完成"},{"new_chat_failed","新建会话失败"},{"unreachable","本机服务不可用"},{"disconnected","回传未确认"}
    };
    bool HasActive(){return records.Any(x=>x.Active);}
    void MarkInterrupted(){
        foreach(var job in records.Where(x=>x.Active)){job.Ended=DateTime.UtcNow.Ticks;job.Status="进程中断";}
        Persist(taskPath,records);
        Refresh();
    }
    void ReadHistory(){
        try{
            if(File.Exists(logPath))log=Json.Deserialize<List<Entry>>(File.ReadAllText(logPath,Utf8)).Take(500).ToList();
            if(File.Exists(taskPath))records=Json.Deserialize<List<Job>>(File.ReadAllText(taskPath,Utf8)).Where(x=>x!=null&&x.Id!=null&&x.Id.Length==36&&x.Started>0&&x.Started<DateTime.MaxValue.Ticks).Take(500).ToList();
            if(HasActive())MarkInterrupted();
        }catch{Log("部分历史文件无法读取。","注意");}
    }
    void Persist(string path,object value){
        try{
            var temp=path+"."+Guid.NewGuid().ToString("N");
            File.WriteAllText(temp,Json.Serialize(value),Utf8);
            if(File.Exists(path))File.Replace(temp,path,null);
            else File.Move(temp,path);
        }catch{Text("Notice").Text="无法写入本机记录，请检查可用空间。";}
    }
    void Log(string message,string level="信息"){
        log.Insert(0,new Entry{Time=DateTime.Now.ToString("MM-dd HH:mm:ss"),Level=level,Message=message});
        if(log.Count>500)log.RemoveRange(500,log.Count-500);
        Text("Notice").Text=message;
        Text("Notice").Foreground=ColorOf(level=="信息"?"#42636E":"#A34F16");
        Ui<DataGrid>("Log").ItemsSource=log.ToArray();
        Persist(logPath,log);
    }
    void ExportLog(){
        var dialog=new SaveFileDialog{FileName="GEO-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+".txt",Filter="文本文件|*.txt"};
        if(dialog.ShowDialog(window)==true){
            File.WriteAllLines(dialog.FileName,log.Select(e=>e.Time+"  "+e.Level+"  "+e.Message),EncodingWithBom());
            Log("日志已导出。");
        }
    }
    static System.Text.Encoding EncodingWithBom(){return new System.Text.UTF8Encoding(true);}
    void TaskEvent(Map m){
        string id=Str(m,"id"),platform=Str(m,"platform"),phase=Str(m,"phase");
        var job=records.FirstOrDefault(x=>x.Id==id);
        if(job==null){
            job=new Job{Id=id,Platform=Label(platform),Started=DateTime.UtcNow.Ticks};
            records.Insert(0,job);
        }
        string reason=Str(m,"reason");
        job.Status=phase=="failed"&&phases.ContainsKey(reason)?phases[reason]:phases[phase];
        if(phase!="running"&&phase!="waiting")job.Ended=DateTime.UtcNow.Ticks;
        if(records.Count>500){int last=records.FindLastIndex(x=>!x.Active);if(last>=0)records.RemoveAt(last);}
        RenderPlatform(platform);
        Persist(taskPath,records);
        Report("task "+platform+" "+phase);
        Log(job.Platform+"  "+job.Number+"  "+job.Status);
        Refresh();
    }
    void Refresh(){
        var done=records.Where(x=>x.Local.Date==DateTime.Today&&!x.Active).ToList();
        Text("Stat0").Text=done.Count.ToString();
        Text("Stat1").Text=done.Count==0?"—":(100.0*done.Count(x=>x.Status==phases["verified"])/done.Count).ToString("0.#")+"%";
        Text("Stat2").Text=done.Count==0?"—":done.Average(x=>x.Seconds).ToString("0.0")+" 秒";
        Text("Stat3").Text=rows.Values.Count(x=>x.Value=="ready"&&x.Enabled)+" / "+rows.Values.Count(x=>x.Enabled);
        int f=Ui<ComboBox>("Filter").SelectedIndex;
        var visible=records.Where(x=>f==0||(f==1)==x.Active).ToList();
        Ui<DataGrid>("Tasks").ItemsSource=visible;
        Ui<DataGrid>("Recent").ItemsSource=records.Take(3).ToList();
        Ui<DataGrid>("Recent").Visibility=Show(records.Count!=0);
        Text("Empty").Visibility=Show(records.Count==0);
        Text("EmptyTasks").Visibility=Show(visible.Count==0);
    }
}
