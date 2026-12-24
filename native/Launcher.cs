using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;

class Launcher {
    static Task Pump(Stream src, Stream dst) {
        return Task.Factory.StartNew(() => {
            var buffer = new byte[32768];
            int count;
            while ((count = src.Read(buffer, 0, buffer.Length)) > 0) {
                dst.Write(buffer, 0, count);
                dst.Flush();
            }
        }, TaskCreationOptions.LongRunning);
    }

    static int Main(string[] args) {
        if (args.Length == 0 || args[0] != "chrome-extension://bdfbgnigmmlehkmcjblcpghgfgnidlon/") return 1;
        string root = AppDomain.CurrentDomain.BaseDirectory;
        var start = new ProcessStartInfo(Path.Combine(root, @"runtime\Scripts\python.exe"),
            "-I -u \"" + Path.Combine(root, @"npu-lab\host.py") + "\"") {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        using (var child = Process.Start(start)) {
            try {
                child.StandardError.BaseStream.CopyToAsync(Stream.Null);
                var input = Pump(Console.OpenStandardInput(), child.StandardInput.BaseStream);
                var output = Pump(child.StandardOutput.BaseStream, Console.OpenStandardOutput());
                Task.WaitAny(input, output);
            } finally {
                if (!child.HasExited) child.Kill();
            }
        }
        return 0;
    }
}
