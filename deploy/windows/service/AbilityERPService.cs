using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace AbilityERPServiceHost
{
    public class AbilityERPService : ServiceBase
    {
        private readonly string _appDir;
        private readonly string _dataDir;
        private readonly string _configuredNodeExe;
        private string _resolvedLogDir;
        private int _port;
        private string _healthHost = "127.0.0.1";
        private Process _child;
        private Thread _worker;
        private volatile bool _stopping;
        private readonly object _procLock = new object();
        private StreamWriter _outWriter;
        private StreamWriter _errWriter;

        public AbilityERPService(string appDir, string dataDir, string nodeExe, int port)
        {
            ServiceName = "AbilityERP";
            CanStop = true;
            CanShutdown = true;
            // Avoid .NET 4.x EventLog.SourceExists SecurityException under least-privilege NT SERVICE\AbilityERP.
            // SCM automatically logs service state changes to the System event log, and detailed logs go to erp-service.log.
            AutoLog = false;
            _appDir = NormalizePathArg(appDir);
            _dataDir = NormalizePathArg(dataDir);
            _configuredNodeExe = CleanArg(nodeExe);
            _port = port > 0 ? port : 3000;
            _resolvedLogDir = Path.Combine(_dataDir, "logs");
            try
            {
                var dotenv = ReadDotEnv(Path.Combine(_dataDir, "config", ".env"));
                string cfgLogDir;
                if (dotenv.TryGetValue("LOG_DIR", out cfgLogDir) && !string.IsNullOrWhiteSpace(cfgLogDir))
                {
                    _resolvedLogDir = NormalizePathArg(cfgLogDir);
                }
            }
            catch { }
        }

        private string LogDir { get { return string.IsNullOrWhiteSpace(_resolvedLogDir) ? Path.Combine(_dataDir, "logs") : _resolvedLogDir; } }

        private static string CleanArg(string value)
        {
            return (value ?? string.Empty).Trim().Trim('"').Trim();
        }

        private static string NormalizePathArg(string value)
        {
            string cleaned = CleanArg(value);
            if (string.IsNullOrEmpty(cleaned)) return cleaned;
            try
            {
                string full = Path.GetFullPath(cleaned);
                if (full.Length > 3) full = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                return full;
            }
            catch
            {
                return cleaned;
            }
        }

        private static Dictionary<string, string> ReadDotEnv(string path)
        {
            var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return dict;
            try
            {
                foreach (string rawLine in File.ReadAllLines(path, Encoding.UTF8))
                {
                    string line = rawLine.Trim();
                    if (line.Length == 0 || line.StartsWith("#") || !line.Contains("=")) continue;
                    int idx = line.IndexOf('=');
                    string key = line.Substring(0, idx).Trim().TrimStart('\uFEFF');
                    string val = line.Substring(idx + 1).Trim();
                    if (val.Length >= 2 &&
                        ((val.StartsWith("\"") && val.EndsWith("\"")) ||
                         (val.StartsWith("'") && val.EndsWith("'"))))
                    {
                        val = val.Substring(1, val.Length - 2);
                    }
                    if (!string.IsNullOrEmpty(key)) dict[key] = val;
                }
            }
            catch
            {
                // Logged by caller if config cannot be read
            }
            return dict;
        }

        private static string ResolveNodeExecutable(string preferred)
        {
            string cleaned = CleanArg(preferred);
            if (!string.IsNullOrEmpty(cleaned) && Path.IsPathRooted(cleaned) && File.Exists(cleaned))
            {
                return cleaned;
            }

            var candidates = new List<string>();
            if (!string.IsNullOrEmpty(cleaned)) candidates.Add(cleaned);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            if (!string.IsNullOrEmpty(pf)) candidates.Add(Path.Combine(pf, "nodejs", "node.exe"));
            if (!string.IsNullOrEmpty(pf86)) candidates.Add(Path.Combine(pf86, "nodejs", "node.exe"));
            candidates.Add(@"C:\Program Files\nodejs\node.exe");

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            foreach (string dir in pathEnv.Split(';'))
            {
                string d = (dir ?? string.Empty).Trim().Trim('"');
                if (string.IsNullOrEmpty(d)) continue;
                try { candidates.Add(Path.Combine(d, "node.exe")); } catch { }
            }

            foreach (string c in candidates)
            {
                try
                {
                    if (Path.IsPathRooted(c) && File.Exists(c)) return c;
                }
                catch { }
            }
            return string.IsNullOrEmpty(cleaned) ? "node.exe" : cleaned;
        }

        private void WriteSvcLog(string level, string msg)
        {
            try
            {
                Directory.CreateDirectory(LogDir);
                string path = Path.Combine(LogDir, "erp-service.log");
                RotateIfNeeded(path, 10 * 1024 * 1024, 5);
                string line = string.Format("{0:yyyy-MM-dd HH:mm:ss}  {1,-5}  {2}", DateTime.Now, level, msg);
                using (var fs = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
                using (var sw = new StreamWriter(fs, new UTF8Encoding(false)))
                {
                    sw.WriteLine(line);
                }
            }
            catch { }
        }

        private static void RotateIfNeeded(string path, long maxBytes, int keep)
        {
            try
            {
                if (!File.Exists(path)) return;
                if (new FileInfo(path).Length <= maxBytes) return;
                for (int i = keep - 1; i >= 1; i--)
                {
                    string src = path + "." + i;
                    string dst = path + "." + (i + 1);
                    if (File.Exists(src))
                    {
                        if (File.Exists(dst)) File.Delete(dst);
                        File.Move(src, dst);
                    }
                }
                string first = path + ".1";
                if (File.Exists(first)) File.Delete(first);
                File.Move(path, first);
            }
            catch { }
        }

        private void CloseWriters()
        {
            try { if (_outWriter != null) { _outWriter.Flush(); _outWriter.Dispose(); _outWriter = null; } } catch { _outWriter = null; }
            try { if (_errWriter != null) { _errWriter.Flush(); _errWriter.Dispose(); _errWriter = null; } } catch { _errWriter = null; }
        }

        private static StreamWriter OpenSharedLogWriter(string filePath)
        {
            var fs = new FileStream(filePath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
            return new StreamWriter(fs, new UTF8Encoding(false)) { AutoFlush = true };
        }

        protected override void OnStart(string[] args)
        {
            _stopping = false;
            WriteSvcLog("INFO", "AbilityERP Windows Service starting (App=" + _appDir + ", Data=" + _dataDir + ", Port=" + _port + ")");
            _worker = new Thread(SuperviseLoop) { IsBackground = true };
            _worker.Start();
        }

        protected override void OnStop()
        {
            _stopping = true;
            RequestAdditionalTime(30000);
            WriteSvcLog("INFO", "AbilityERP Windows Service stopping...");
            StopChild(15000);
            try { if (_worker != null && _worker.IsAlive) _worker.Join(8000); } catch { }
            WriteSvcLog("OK", "AbilityERP Windows Service stopped.");
        }

        protected override void OnShutdown()
        {
            OnStop();
            base.OnShutdown();
        }

        private void StartChild()
        {
            lock (_procLock)
            {
                CloseWriters();
                Directory.CreateDirectory(LogDir);
                string outPath = Path.Combine(LogDir, "erp-service.out.log");
                string errPath = Path.Combine(LogDir, "erp-service.err.log");
                RotateIfNeeded(outPath, 10 * 1024 * 1024, 5);
                RotateIfNeeded(errPath, 10 * 1024 * 1024, 5);

                string serverJs = Path.Combine(_appDir, "server.js");
                if (!File.Exists(serverJs))
                {
                    throw new FileNotFoundException("Ability ERP entrypoint not found: " + serverJs);
                }

                string nodeExe = ResolveNodeExecutable(_configuredNodeExe);
                if (Path.IsPathRooted(nodeExe) && !File.Exists(nodeExe))
                {
                    throw new FileNotFoundException("Node.js executable not found: " + nodeExe);
                }

                string envFile = Path.Combine(_dataDir, "config", ".env");
                if (!File.Exists(envFile))
                {
                    WriteSvcLog("WARN", "Configuration file not found at " + envFile + " - relying on environment defaults.");
                }
                else
                {
                    // Ensure service account has Read access to config\.env before spawning Node.js
                    try { File.Open(envFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite).Dispose(); }
                    catch (Exception ex)
                    {
                        throw new IOException("Service account cannot read configuration file " + envFile + ": " + ex.Message, ex);
                    }
                }

                var dotenv = ReadDotEnv(envFile);
                string envPort;
                int parsedPort;
                if (dotenv.TryGetValue("APP_PORT", out envPort) && int.TryParse(envPort, out parsedPort) && parsedPort > 0 && parsedPort <= 65535)
                {
                    _port = parsedPort;
                }

                string hostBind;
                if (dotenv.TryGetValue("HOST", out hostBind))
                {
                    string h = (hostBind ?? string.Empty).Trim();
                    _healthHost = (string.IsNullOrEmpty(h) || h == "0.0.0.0" || h == "::" || h == "*") ? "127.0.0.1" : h;
                }
                else
                {
                    _healthHost = "127.0.0.1";
                }

                _outWriter = OpenSharedLogWriter(outPath);
                _errWriter = OpenSharedLogWriter(errPath);

                var psi = new ProcessStartInfo
                {
                    FileName = nodeExe,
                    Arguments = "\"" + serverJs + "\"",
                    WorkingDirectory = _appDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };

                psi.EnvironmentVariables["ERP_ENV_FILE"] = envFile;
                psi.EnvironmentVariables["ERP_STORAGE_ROOT"] = _dataDir;
                psi.EnvironmentVariables["STORAGE_ROOT"] = _dataDir;
                psi.EnvironmentVariables["APP_PORT"] = _port.ToString();

                string erpEnv;
                if (dotenv.TryGetValue("ERP_ENVIRONMENT", out erpEnv) && string.Equals(erpEnv, "production", StringComparison.OrdinalIgnoreCase))
                {
                    psi.EnvironmentVariables["NODE_ENV"] = "production";
                }

                var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
                p.OutputDataReceived += (s, e) => { if (e.Data != null && _outWriter != null) { try { _outWriter.WriteLine(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + e.Data); } catch { } } };
                p.ErrorDataReceived += (s, e) => { if (e.Data != null && _errWriter != null) { try { _errWriter.WriteLine(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + e.Data); } catch { } } };
                p.Start();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                _child = p;
                WriteSvcLog("OK", "Started Node.js ERP process pid=" + p.Id + " (Node=" + nodeExe + ", Port=" + _port + ", Env=" + envFile + ")");
            }
        }

        private void StopChild(int graceMs)
        {
            lock (_procLock)
            {
                if (_child != null)
                {
                    try
                    {
                        if (!_child.HasExited)
                        {
                            string systemTaskkill = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "taskkill.exe");
                            string killExe = File.Exists(systemTaskkill) ? systemTaskkill : "taskkill.exe";
                            var killer = Process.Start(new ProcessStartInfo
                            {
                                FileName = killExe,
                                Arguments = "/PID " + _child.Id + " /T",
                                UseShellExecute = false,
                                CreateNoWindow = true
                            });
                            if (killer != null) { killer.WaitForExit(Math.Min(graceMs, 8000)); killer.Dispose(); }
                            if (!_child.WaitForExit(Math.Min(graceMs, 10000)))
                            {
                                var forceKiller = Process.Start(new ProcessStartInfo
                                {
                                    FileName = killExe,
                                    Arguments = "/PID " + _child.Id + " /T /F",
                                    UseShellExecute = false,
                                    CreateNoWindow = true
                                });
                                if (forceKiller != null) { forceKiller.WaitForExit(5000); forceKiller.Dispose(); }
                            }
                        }
                        try { _child.WaitForExit(2000); } catch { }
                    }
                    catch (Exception ex)
                    {
                        WriteSvcLog("WARN", "Error stopping child process: " + ex.Message);
                    }
                    finally
                    {
                        try { _child.Dispose(); } catch { }
                        _child = null;
                    }
                }
                CloseWriters();
            }
        }

        private bool CheckHealth()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://" + _healthHost + ":" + _port + "/api/health");
                req.Method = "GET";
                req.Proxy = null;
                req.Timeout = 8000;
                req.ReadWriteTimeout = 8000;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        private void SuperviseLoop()
        {
            int crashCount = 0;
            DateTime crashWindowStart = DateTime.UtcNow;
            DateTime lastStartUtc = DateTime.MinValue;
            int failedHealthChecks = 0;

            while (!_stopping)
            {
                try
                {
                    bool needsStart = false;
                    lock (_procLock)
                    {
                        needsStart = (_child == null || _child.HasExited);
                        if (_child != null && _child.HasExited)
                        {
                            int exitCode = _child.ExitCode;
                            try { _child.WaitForExit(1000); } catch { }
                            WriteSvcLog("ERROR", "Node.js ERP process exited unexpectedly with code " + exitCode);
                            _child.Dispose();
                            _child = null;
                            CloseWriters();
                        }
                    }

                    if (needsStart && !_stopping)
                    {
                        if ((DateTime.UtcNow - crashWindowStart).TotalMinutes > 10)
                        {
                            crashWindowStart = DateTime.UtcNow;
                            crashCount = 0;
                        }
                        if (crashCount >= 5)
                        {
                            WriteSvcLog("ERROR", "Crash loop detected (5 restarts in 10m). Waiting 60s before retry.");
                            for (int s = 0; s < 60 && !_stopping; s++) Thread.Sleep(1000);
                            crashCount = 0;
                            crashWindowStart = DateTime.UtcNow;
                        }
                        StartChild();
                        lastStartUtc = DateTime.UtcNow;
                        failedHealthChecks = 0;
                        crashCount++;
                    }
                    else if (!_stopping && (DateTime.UtcNow - lastStartUtc).TotalSeconds >= 90)
                    {
                        if (CheckHealth())
                        {
                            failedHealthChecks = 0;
                        }
                        else
                        {
                            failedHealthChecks++;
                            WriteSvcLog("WARN", "Health check failed (" + failedHealthChecks + "/3) on http://" + _healthHost + ":" + _port + "/api/health");
                            if (failedHealthChecks >= 3)
                            {
                                WriteSvcLog("ERROR", "ERP failed 3 consecutive health checks. Restarting Node.js process...");
                                StopChild(10000);
                                failedHealthChecks = 0;
                                continue;
                            }
                        }
                    }
                }
                catch (Exception ex)
                {
                    WriteSvcLog("ERROR", "Supervisor exception: " + ex.Message);
                    lock (_procLock) { CloseWriters(); }
                }

                for (int i = 0; i < 30 && !_stopping; i++) Thread.Sleep(1000);
            }
        }

        public static int Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string appDir = Path.GetFullPath(Path.Combine(baseDir, ".."));
            string dataDir = Directory.Exists(@"E:\ABILITY_ERP_DATA") ? @"E:\ABILITY_ERP_DATA" : Path.Combine(appDir, "ABILITY_ERP_DATA");
            string nodeExe = @"C:\Program Files\nodejs\node.exe";
            int port = 3000;

            for (int i = 0; i < args.Length - 1; i++)
            {
                string key = (args[i] ?? string.Empty).Trim();
                string val = CleanArg(args[i + 1]);
                if (key == "--app-dir" && !string.IsNullOrEmpty(val)) { appDir = val; i++; }
                else if (key == "--data-dir" && !string.IsNullOrEmpty(val)) { dataDir = val; i++; }
                else if (key == "--node-exe" && !string.IsNullOrEmpty(val)) { nodeExe = val; i++; }
                else if (key == "--port") { int.TryParse(val, out port); i++; }
            }

            ServiceBase.Run(new AbilityERPService(appDir, dataDir, nodeExe, port));
            return 0;
        }
    }
}
