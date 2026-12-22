using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("联问 GEO 采集端安装程序")]
[assembly: AssemblyProduct("联问 GEO")]
[assembly: AssemblyVersion("2.1.1.0")]

internal static class Setup
{
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16384, RecursionLimit = 5 };
    private static readonly string[] Platforms = { "qwen", "doubao", "yuanbao", "kimi", "wenxin" };
    private class Site
    {
        public string Url;
        public string[] Models;
        public string Ca;
    }

    private static void Require(bool ok, string reason)
    {
        if (!ok) throw new InvalidDataException(reason);
    }

    private static Site ParseSite(string text)
    {
        var obj = Json.Deserialize<Dictionary<string,object>>(text);
        Require(obj != null && obj.ContainsKey("url") && obj.ContainsKey("platforms") &&
            obj.Keys.All(k => k == "url" || k == "platforms" || k == "ca"), "站点文件必须仅包含公开连接信息。");
        var url = obj["url"] as string;
        Uri target;
        Require(url != null && Regex.IsMatch(url, @"\Awss://[A-Za-z0-9.-]+(:[1-9][0-9]{0,4})?/device/v1\z") &&
            Uri.TryCreate(url, UriKind.Absolute, out target) && target.Port != 0 &&
            (target.HostNameType == UriHostNameType.Dns || target.HostNameType == UriHostNameType.IPv4), "站点地址无效。");
        var list = obj["platforms"] as System.Collections.IList;
        Require(list != null && list.Count > 0 && list.Count <= Platforms.Length, "请选择采集平台。");
        var models = list.Cast<object>().Select(item => item as string).ToArray();
        Require(models.All(m => Platforms.Contains(m)) && models.Distinct().Count() == models.Length, "平台配置无效。");
        var ca = obj.ContainsKey("ca") ? obj["ca"] as string : "";
        Require(ca != null, "证书格式无效。");
        if (ca.Length > 0)
        {
            var match = Regex.Match(ca, @"\A-----BEGIN CERTIFICATE-----([a-zA-Z0-9+/=\r\n]+)-----END CERTIFICATE-----\s*\z");
            Require(match.Success, "只允许单个公开证书。");
            var raw = Convert.FromBase64String(match.Groups[1].Value);
            var cert = new X509Certificate2(raw);
            Require(!cert.HasPrivateKey && cert.RawData.SequenceEqual(raw), "证书无效。");
            Require(cert.NotAfter > DateTime.Now && cert.NotBefore <= DateTime.Now, "证书已过期或尚未生效，请联系维护团队。");
        }
        return new Site { Url=url, Models=models, Ca=ca };
    }

    // Extract only build products. No paths outside an empty, access-controlled staging directory.
    private static Site Payload(string folder)
    {
        var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string[] required = { "LianwenGEO.exe", "node-runtime/node.exe",
            "node-runtime/LICENSE", "worker/package.json", "worker/package-lock.json", "worker/windows/agent.mjs", "worker/windows/host.mjs", "worker/windows/preferences.mjs",
            "worker/connection/link.mjs", "worker/browser/chrome.mjs",
            "worker/dist/apps/geo-worker/platforms/server.js", "worker/quark/start.mjs", "worker/node_modules/ws/package.json" };
        Site site = null;
        long size = 0;
        using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var zip = new ZipArchive(input, ZipArchiveMode.Read))
        {
            foreach (var item in zip.Entries)
            {
                var key = item.FullName;
                Require(found.Add(key) && (key == "site.json" || required.Contains(key) || key.StartsWith("worker/",StringComparison.Ordinal))
                    && key.Split('/').All(part => part.Length > 0 && part != "." && part != ".." &&
                        !part.EndsWith(".") && !part.EndsWith(" ") && part.IndexOfAny(Path.GetInvalidFileNameChars()) == -1 &&
                        !Regex.IsMatch(part, @"^(CON|PRN|NUL|AUX|COM[1-9]|LPT[1-9])(\.|$)",RegexOptions.IgnoreCase)),
                    "安装包文件路径无效。");
                size += item.Length;
                Require(size <= 512L*1024*1024 && found.Count <= 25000, "安装包内容异常。");
                using (var stream = item.Open())
                {
                    if (key == "site.json")
                    {
                        Require(item.Length <= 16384, "站点信息过长。");
                        using (var reader = new StreamReader(stream, Utf8)) site = ParseSite(reader.ReadToEnd());
                    }
                    else if (folder != null)
                    {
                        var dest = Path.GetFullPath(Path.Combine(folder, key));
                        Require(dest.StartsWith(folder + "\\",StringComparison.OrdinalIgnoreCase), "路径不在安装目录内。");
                        Directory.CreateDirectory(Path.GetDirectoryName(dest));
                        using (var file = new FileStream(dest, FileMode.CreateNew, FileAccess.Write))
                        {
                            stream.CopyTo(file);
                            Require(file.Length == item.Length, "安装包不完整。");
                        }
                    }
                    else stream.CopyTo(Stream.Null);
                }
            }
        }
        Require(required.All(found.Contains), "缺少采集程序文件。");
        return site;
    }

    private static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant(); }
    private static string Secret()
    {
        var bytes = new byte[32];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
        return Hex(bytes);
    }

    private static DirectorySecurity PrivateDirectory()
    {
        var acl = new DirectorySecurity();
        acl.SetAccessRuleProtection(true,false);
        var self = WindowsIdentity.GetCurrent().User;
        acl.SetOwner(self);
        foreach (var sid in new [] { self, new SecurityIdentifier("S-1-5-18"), new SecurityIdentifier("S-1-5-32-544") })
            acl.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        return acl;
    }

    private static string Install(string root, Site custom, string previous=null)
    {
        Require(Regex.IsMatch(root, @"^[A-Za-z]:\\") && root.Substring(2).IndexOf(':') < 0, "请选择本地绝对路径。");
        root = Path.GetFullPath(root).TrimEnd('\\');
        var disk = new DriveInfo(root.Substring(0,3));
        Require(disk.DriveType == DriveType.Fixed && disk.DriveFormat == "NTFS" && root.Length <= 96, "请选择本机 NTFS 固定盘中的较短路径。");
        Require(!Directory.Exists(root) && !File.Exists(root), "目录已存在。请运行该目录中的 LianwenGEO.exe，或选择全新的目录。");
        var parent = Directory.GetParent(root);
        Require(parent != null && parent.Exists, "请先选择已有的父目录。");
        for (var part = parent; part != null; part = part.Parent)
            Require((part.Attributes & FileAttributes.ReparsePoint) == 0, "请勿选择重定向目录。");
        var stage = Path.Combine(parent.FullName, ".lianwen-" + Guid.NewGuid().ToString("N"));
        // Reserve the target atomically while empty. On Windows an open image file
        // can block renaming an entire populated tree, even with full folder ACLs.
        Directory.CreateDirectory(stage, PrivateDirectory());
        try { Directory.Move(stage,root); }
        catch
        {
            try { Directory.Delete(stage); } catch (IOException) { }
            throw;
        }
        stage = root;
        var marker = Path.Combine(root, ".installing");
        try
        {
            File.WriteAllText(marker,"Installation incomplete",Utf8);
            var site = Payload(stage) ?? custom;
            Require(site != null, "此版本需要团队提供站点文件。");
            string data = Path.Combine(stage,"data");
            Directory.CreateDirectory(data);
            Directory.CreateDirectory(Path.Combine(stage, "temp"));
            // Same-machine upgrades keep the protected identity and browser profiles in place.
            // A new machine receives an independent token and an empty profile directory.
            if (previous != null)
            {
                previous=Path.GetFullPath(previous).TrimEnd('\\');
                var settings=Path.Combine(previous,"data","device.json");
                Require(Regex.IsMatch(previous,@"^[a-zA-Z]:\\") && new DriveInfo(previous.Substring(0,3)).DriveType==DriveType.Fixed,
                    "旧资料必须位于本机固定磁盘。");
                for(var part=new DirectoryInfo(Path.GetDirectoryName(settings));part!=null;part=part.Parent)
                    Require((part.Attributes & FileAttributes.ReparsePoint)==0,"资料目录不允许重定向。");
                var info=new FileInfo(settings);
                Require(info.Exists && info.Length<8192 && (info.Attributes & FileAttributes.ReparsePoint)==0 &&
                    File.Exists(Path.Combine(previous,"data","worker.key")), "未找到原机设备配置。");
                var saved=Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(settings,Utf8));
                Require(saved["url"] as string==site.Url && Regex.IsMatch(saved["token"] as string,"^[0-9a-f]{64}$"),
                    "旧设备的站点与安装包不一致。");
                File.WriteAllText(Path.Combine(data,"profile-root.txt"),previous,Utf8);
                string oldId;
                using(var sha=SHA256.Create())oldId=Hex(sha.ComputeHash(Utf8.GetBytes((string)saved["token"])));
                File.WriteAllText(Path.Combine(stage,"device-id.txt"),oldId+"\r\n",Utf8);
                File.Delete(marker);
                return oldId;
            }
            string token = Secret();
            File.WriteAllText(Path.Combine(data,"worker.key"), Secret(), Utf8);
            File.WriteAllText(Path.Combine(data,"device.json"), Json.Serialize(new {
                url=site.Url, platforms=site.Models, token=token
            }), Utf8);
            if (site.Ca.Length > 0) File.WriteAllText(Path.Combine(data,"geo-public.crt"),site.Ca+"\n",Utf8);
            string id;
            using (var sha = SHA256.Create()) id = Hex(sha.ComputeHash(Utf8.GetBytes(token)));
            File.WriteAllText(Path.Combine(stage,"device-id.txt"),id+"\r\n",Utf8);
            File.Delete(marker);
            return id;
        }
        catch
        {
            // Only remove our new empty-at-start directory. Preserve the initial
            // error and keep a private incomplete marker if a file is still in use.
            try { Directory.Delete(stage,true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            throw;
        }
    }

    private static void Shortcut(string root)
    {
        var file=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"联问 GEO 采集端.lnk");
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic target=shell.CreateShortcut(file);
        if(File.Exists(file) && !String.Equals(Path.GetFileName((string)target.TargetPath),"LianwenGEO.exe",StringComparison.OrdinalIgnoreCase))
            throw new IOException("同名快捷方式已存在。请从安装目录打开 LianwenGEO.exe。");
        target.TargetPath=Path.Combine(root,"LianwenGEO.exe");
        target.Arguments="";
        target.WorkingDirectory=root;
        target.IconLocation=target.TargetPath+",0";
        target.Save();
    }

    private static string DefaultFolder()
    {
        var disk = DriveInfo.GetDrives().FirstOrDefault(d => d.Name.Equals(@"F:\",StringComparison.OrdinalIgnoreCase));
        if (disk != null && disk.DriveType == DriveType.Fixed && disk.IsReady && disk.DriveFormat == "NTFS")
            return @"F:\LianwenGEO";
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LianwenGEO");
    }

    private static void Show()
    {
        Application.EnableVisualStyles();
        var site = Payload(null);
        if (site == null)
        {
            using (var dialog = new OpenFileDialog { Title="选择团队提供的公开站点文件", Filter="GEO 站点|*.json" })
            {
                if (dialog.ShowDialog() != DialogResult.OK) return;
                Require(new FileInfo(dialog.FileName).Length <= 16384, "文件过大。");
                site = ParseSite(File.ReadAllText(dialog.FileName,Utf8));
            }
        }
        var form = new Form { Text="联问 · Windows 采集端", Font=new Font("Microsoft YaHei UI",10F),
            ClientSize=new Size(570,355), StartPosition=FormStartPosition.CenterScreen, FormBorderStyle=FormBorderStyle.FixedDialog,
            MaximizeBox=false, AutoScaleMode=AutoScaleMode.Dpi };
        var title = new Label { Text="安装 GEO 采集端", Font=new Font(form.Font.FontFamily,16,FontStyle.Bold), Bounds=new Rectangle(24,20,500,42) };
        var info = new Label { Text="已包含 Node.js 和采集程序。请在本机准备所需浏览器。\r\n千问使用夸克，其他网页平台使用 Chrome。", Bounds=new Rectangle(26,75,516,60) };
        var label = new Label { Text="安装到新的专用目录", Bounds=new Rectangle(26,146,510,25) };
        var path = new TextBox { Text=DefaultFolder(),Bounds=new Rectangle(26,176,510,32) };
        var note = new Label { Text="只为当前账户安装。新设备首次使用需登记摘要。",Bounds=new Rectangle(26,221,521,62) };
        var start = new Button { Text="安装并启动", Bounds=new Rectangle(369,289,169,43), BackColor=Color.Teal, ForeColor=Color.White, FlatStyle=FlatStyle.Flat };
        var copy = new Button { Text="复制设备摘要", Bounds=new Rectangle(26,289,168,43), Visible=false };
        string digest = null;
        var reuse = new CheckBox {Text="沿用这台电脑上的旧设备配置与浏览器资料",Bounds=new Rectangle(26,254,520,25)};

        copy.Click += delegate { try { Clipboard.SetText(digest); } catch { MessageBox.Show("请从安装目录的 device-id.txt 复制。"); } };
        start.Click += delegate {
            if (digest != null) { form.Close(); return; }
            try
            {
                start.Enabled = false;
                form.UseWaitCursor = true;
                start.Text = "正在安装…";
                form.Refresh();
                string previous=null;
                if(reuse.Checked)
                {
                    using(var pick=new FolderBrowserDialog{Description="选择原设备的安装目录（含 data 文件夹）",ShowNewFolderButton=false})
                    {
                        if(pick.ShowDialog(form)!=DialogResult.OK)return;
                        previous=pick.SelectedPath;
                    }
                }
                digest = Install(path.Text.Trim(), site,previous);
                reuse.Visible=false;
                path.ReadOnly = true;
                title.Text = "采集端已安装";
                info.Text = "请将设备摘要交给 GEO 维护人员授权。\r\n平台登录和验证请在专用浏览器窗口中完成。";
                label.Text = "下次启动请双击桌面上的联问 GEO 采集端";
                copy.Visible = true;
                note.Text = "设备摘要已保存到 device-id.txt。请勿复制或分享 data 目录。\r\n关闭主窗口时默认最小化到系统托盘。";
                var root = path.Text.Trim();
                Shortcut(root);
                Process.Start(new ProcessStartInfo(Path.Combine(root,"LianwenGEO.exe")){WorkingDirectory=root,UseShellExecute=false});
            }
            catch(Exception e) { MessageBox.Show(form,e.Message,"无法完成操作",MessageBoxButtons.OK,MessageBoxIcon.Warning); }
            finally { form.UseWaitCursor = false; start.Text = digest == null ? "安装并启动" : "完成"; start.Enabled = true; }
        };
        form.Controls.AddRange(new Control[]{title,info,label,path,note,start,copy,reuse});
        reuse.BringToFront();
        Application.Run(form);
    }

    [STAThread]
    public static int Main(string[] args)
    {
        try
        {
            if (args.Length == 1 && args[0] == "--verify-only") { Payload(null); return 0; }
            if (args.Length == 2 && args[0] == "--install-only") { Install(args[1],null); return 0; }
            if (args.Length == 3 && args[0] == "--install-existing")
            {
                Install(args[1],null,args[2]);
                Shortcut(args[1]);
                return 0;
            }
            if (args.Length != 0) return 2;
            Show();
            return 0;
        }
        catch (Exception e)
        {
            if (args.Length == 0) MessageBox.Show(e.Message,"联问 GEO 安装失败",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
