using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class PortableLauncher : Form
{
    const string Title = "Delivery Robot Demo";
    static readonly string[] Texts = LocalizedText();
    readonly string folder = Path.Combine(Path.GetTempPath(), "rr-" + Guid.NewGuid().ToString("N").Substring(0, 12));
    readonly Label status = new Label { Dock = DockStyle.Top, Height = 48, TextAlign = ContentAlignment.MiddleLeft };
    readonly TextBox details = new TextBox { Dock = DockStyle.Fill, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical };
    Task<Process> starting;
    bool closing;
    bool stopped;

    PortableLauncher()
    {
        Text = Title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(480, 300);
        ClientSize = new Size(600, 360);
        Font = new Font("Segoe UI", 10);
        Padding = new Padding(12);
        status.Text = Texts[0];
        details.AccessibleName = Texts[4];
        details.Font = new Font("Consolas", 9);
        var close = new Button { Dock = DockStyle.Bottom, Height = 36, Text = Texts[3] };
        close.Click += delegate { Close(); };
        Controls.Add(details);
        Controls.Add(status);
        Controls.Add(close);
        Shown += delegate { starting = Task.Run(() => StartDemo()); };
        FormClosing += StopDemo;
    }

    static string[] LocalizedText()
    {
        switch (CultureInfo.CurrentUICulture.TwoLetterISOLanguageName)
        {
            case "nl": return new[] { "Demo starten…", "De demo draait. Log in als docent@howest.be met een willekeurig wachtwoord.", "De demo is gestopt. Bekijk het logboek.", "Demo afsluiten", "Logboek", "De demo draait al." };
            case "fr": return new[] { "Démarrage…", "Connectez-vous avec docent@howest.be et un mot de passe au choix.", "La démo s’est arrêtée. Consultez le journal.", "Fermer la démo", "Journal", "La démo est déjà en cours." };
            case "de": return new[] { "Demo startet…", "Mit docent@howest.be und einem beliebigen Passwort anmelden.", "Die Demo wurde beendet. Siehe Protokoll.", "Demo beenden", "Protokoll", "Die Demo läuft bereits." };
            default: return new[] { "Starting the demo…", "Sign in as docent@howest.be with any password.", "The demo stopped. See the log.", "Close demo", "Log", "The demo is already running." };
        }
    }

    void Report(string line, bool ended = false)
    {
        if (IsDisposed) return;
        try
        {
            BeginInvoke((Action)delegate
            {
                if (line != null)
                {
                    if (details.TextLength > 50000) details.Clear();
                    details.AppendText(line + Environment.NewLine);
                    if (line.StartsWith("DEMO_READY ", StringComparison.Ordinal)) status.Text = Texts[1];
                }
                if (ended && !closing) status.Text = Texts[2];
            });
        }
        catch (InvalidOperationException) { }
    }

    Process StartDemo()
    {
        try
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("demo.zip"))
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
                archive.ExtractToDirectory(folder);

            var info = new ProcessStartInfo(Path.Combine(folder, "runtime", "node.exe"), @"demo-launcher\portable-demo.mjs --launcher")
            {
                WorkingDirectory = folder,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            var process = new Process { StartInfo = info, EnableRaisingEvents = true };
            process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) Report(e.Data); };
            process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) Report(e.Data); };
            process.Exited += delegate { Report(null, true); };
            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            return process;
        }
        catch (Exception error)
        {
            Report(error.Message, true);
            return null;
        }
    }

    async void StopDemo(object sender, FormClosingEventArgs e)
    {
        if (stopped) return;
        e.Cancel = true;
        if (closing) return;
        closing = true;
        Enabled = false;
        await Task.Run(delegate
        {
            try
            {
                using (var process = starting == null ? null : starting.GetAwaiter().GetResult())
                {
                    if (process == null || process.HasExited) return;
                    try { process.StandardInput.Close(); } catch (IOException) { }
                    if (process.WaitForExit(20000)) return;
                    var kill = new ProcessStartInfo("taskkill.exe", "/T /F /PID " + process.Id)
                    {
                        CreateNoWindow = true,
                        UseShellExecute = false,
                    };
                    using (var taskkill = Process.Start(kill)) taskkill.WaitForExit(5000);
                }
            }
            catch (InvalidOperationException) { }
            catch (Win32Exception error) { Report(error.Message, true); }
            finally
            {
                try { if (Directory.Exists(folder)) Directory.Delete(folder, true); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        });
        stopped = true;
        Close();
    }

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        bool created;
        using (var mutex = new Mutex(true, "Local\\RattyRaccoonPortableDemo", out created))
        {
            if (created) Application.Run(new PortableLauncher());
            else MessageBox.Show(Texts[5], Title);
        }
    }
}
